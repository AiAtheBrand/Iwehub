import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FileStatus, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { configureNestApp } from '../src/main';
import { StorageService } from '../src/modules/files/storage.service';
import { InMemoryPrismaService } from './in-memory-prisma';

function setupTestEnv() {
  process.env.NODE_ENV = 'test';
  process.env.CORS_ORIGINS = 'http://localhost:3000';
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
  process.env.REDIS_HOST = 'localhost';
  process.env.JWT_ACCESS_SECRET = 'test-jwt-secret-key-with-at-least-32-characters!!';
  process.env.S3_ENDPOINT = 'http://localhost:9000';
  process.env.S3_PUBLIC_ENDPOINT = 'http://localhost:9000';
  process.env.S3_ACCESS_KEY = 'minioadmin';
  process.env.S3_SECRET_KEY = 'minioadmin123';
  process.env.COVERS_PUBLIC_BASE_URL = 'http://localhost:9000/covers';
  process.env.LENDING_ENABLED = 'true';
}

describe('Auth, RBAC & Admin Security (e2e)', () => {
  let app: INestApplication;
  let db: InMemoryPrismaService;

  beforeAll(async () => {
    setupTestEnv();
    db = new InMemoryPrismaService();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register({ enableBackgroundWorkers: false })],
    })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(StorageService)
      .useValue({
        createPresignedBookUpload: jest.fn().mockResolvedValue({
          uploadUrl: 'http://localhost:9000/presigned-put',
          objectKey: 'books/mock/file.epub',
          expiresInSeconds: 300,
        }),
        buildCoverUrls: (key: string | null) =>
          key ? { sm: `http://cdn/${key}/200.webp`, md: `http://cdn/${key}/400.webp`, lg: `http://cdn/${key}/800.webp` } : null,
        deletePrivateBookFile: jest.fn().mockResolvedValue(undefined),
        deleteCoverVariants: jest.fn().mockResolvedValue(undefined),
      })
      .compile();

    app = moduleRef.createNestApplication();
    configureNestApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects unauthenticated requests to protected endpoints with 401', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('rejects invalid signup payloads (weak/common passwords or unknown role field) with 400', async () => {
    // Common password rejected
    const weakRes = await request(app.getHttpServer()).post('/api/v1/auth/signup').send({
      email: 'weak@example.com',
      password: 'password123',
      displayName: 'Weak User',
    });
    expect(weakRes.status).toBe(400);

    // Role in request body is strictly rejected (never escalates to admin)
    const roleBodyRes = await request(app.getHttpServer()).post('/api/v1/auth/signup').send({
      email: 'attacker@example.com',
      password: 'Str0ng!Passphrase#2026',
      displayName: 'Attacker',
      role: 'admin',
    });
    expect(roleBodyRes.status).toBe(400);
    expect(db.users.find((u) => u.email === 'attacker@example.com')).toBeUndefined();
  });

  it('rotates refresh tokens on use and revokes the entire family on token reuse', async () => {
    const signupRes = await request(app.getHttpServer()).post('/api/v1/auth/signup').send({
      email: 'alice@example.com',
      password: 'UniqueStr0ng!Password99',
      displayName: 'Alice Reader',
    });

    expect(signupRes.status).toBe(201);
    expect(signupRes.body.user.role).toBe('member');
    expect(signupRes.body.user.passwordHash).toBeUndefined();

    const firstCookies = signupRes.headers['set-cookie'] as unknown as string[];
    expect(firstCookies[0]).toContain('iwehub_rt=');
    expect(firstCookies[0]).toContain('HttpOnly');

    // Missing CSRF header must be blocked with 403
    const noCsrfRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookies);
    expect(noCsrfRes.status).toBe(403);
    expect(noCsrfRes.body.error.code).toBe('CSRF_HEADER_REQUIRED');

    // Legitimate refresh rotates token
    const refresh1 = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookies)
      .set('x-csrf-protection', '1');
    expect(refresh1.status).toBe(200);
    const secondCookies = refresh1.headers['set-cookie'] as unknown as string[];

    // Replaying the already-used first refresh cookie must revoke the whole family!
    const replayRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', firstCookies)
      .set('x-csrf-protection', '1');
    expect(replayRes.status).toBe(401);
    expect(replayRes.body.error.code).toBe('TOKEN_REUSE_DETECTED');

    // Now even the second (rotated) token in that family is revoked!
    const afterReplayRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', secondCookies)
      .set('x-csrf-protection', '1');
    expect(afterReplayRes.status).toBe(401);
  });

  it('returns 403 when a member calls any /api/v1/admin/* endpoint', async () => {
    const loginRes = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      email: 'alice@example.com',
      password: 'UniqueStr0ng!Password99',
    });
    const memberToken = loginRes.body.accessToken as string;

    const endpoints = [
      request(app.getHttpServer())
        .get('/api/v1/admin/stats')
        .set('Authorization', `Bearer ${memberToken}`),
      request(app.getHttpServer())
        .post('/api/v1/admin/books')
        .set('Authorization', `Bearer ${memberToken}`)
        .send({ title: 'Unauthorized Book' }),
      request(app.getHttpServer())
        .get('/api/v1/admin/users')
        .set('Authorization', `Bearer ${memberToken}`),
    ];

    const responses = await Promise.all(endpoints);
    for (const res of responses) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('enforces admin book publishing rules, soft delete/restore, category protection, self-lockout prevention, and audit logging', async () => {
    // Seed an admin directly (mirroring prisma/seed.ts)
    const adminHash = await argon2.hash('AdminSuperSecret!2026', { type: argon2.argon2id });
    const adminUser = await db.user.create({
      data: {
        email: 'admin@iwehub.local',
        passwordHash: adminHash,
        displayName: 'Chief Librarian',
        role: UserRole.admin,
        isActive: true,
        emailVerifiedAt: new Date(),
      },
    });

    const adminLogin = await request(app.getHttpServer()).post('/api/v1/auth/login').send({
      email: 'admin@iwehub.local',
      password: 'AdminSuperSecret!2026',
    });
    expect(adminLogin.status).toBe(200);
    const adminToken = adminLogin.body.accessToken as string;

    // 1. Create a category (audit-logged)
    const catRes = await request(app.getHttpServer())
      .post('/api/v1/admin/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Classic Literature' });
    expect(catRes.status).toBe(201);
    const categoryId = catRes.body.id as string;

    // 2. Create a draft book with on-the-fly author (audit-logged)
    const bookRes = await request(app.getHttpServer())
      .post('/api/v1/admin/books')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Pride and Prejudice',
        isbn: '978-0-14-143951-8',
        authorNames: ['Jane Austen'],
        categoryIds: [categoryId],
      });
    expect(bookRes.status).toBe(201);
    expect(bookRes.body.isbn).toBe('9780141439518'); // normalized without hyphens
    expect(bookRes.body.status).toBe('draft');
    const bookId = bookRes.body.id as string;

    // 3. Attempting to publish before file is ready -> 422
    const prematurePub = await request(app.getHttpServer())
      .post(`/api/v1/admin/books/${bookId}/publish`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(prematurePub.status).toBe(422);
    expect(prematurePub.body.error.code).toBe('BOOK_NOT_READY_FOR_PUBLISH');

    // Mark file ready (simulating worker completion) and publish -> 200
    await db.book.update({
      where: { id: bookId },
      data: { fileStatus: FileStatus.ready, fileKey: `books/${bookId}/verified.epub` },
    });

    const pubRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/books/${bookId}/publish`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.status).toBe('published');
    expect(pubRes.body.fileKey).toBeUndefined(); // storage key never leaked

    // 4. Block deleting category that still has books -> 409
    const delCatBlocked = await request(app.getHttpServer())
      .delete(`/api/v1/admin/categories/${categoryId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delCatBlocked.status).toBe(409);
    expect(delCatBlocked.body.error.code).toBe('CATEGORY_HAS_BOOKS');

    // 5. Soft delete moves book to Trash; restore brings it back
    const softDelRes = await request(app.getHttpServer())
      .delete(`/api/v1/admin/books/${bookId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(softDelRes.status).toBe(200);
    expect(softDelRes.body.deletedAt).toBeTruthy();

    const restoreRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/books/${bookId}/restore`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.deletedAt).toBeNull();

    // 6. Prevent admin from demoting or disabling themselves
    const selfDemote = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${adminUser.id}/role`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'member' });
    expect(selfDemote.status).toBe(400);
    expect(selfDemote.body.error.code).toBe('SELF_DEMOTE_FORBIDDEN');

    const selfDisable = await request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${adminUser.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    expect(selfDisable.status).toBe(400);
    expect(selfDisable.body.error.code).toBe('SELF_DISABLE_FORBIDDEN');

    // 7. Verify every admin write produced an audit log entry
    const auditRes = await request(app.getHttpServer())
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    const loggedActions = (auditRes.body.data as Array<{ action: string }>).map((a) => a.action);
    expect(loggedActions).toEqual(
      expect.arrayContaining([
        'category.create',
        'book.create',
        'book.publish',
        'book.soft_delete',
        'book.restore',
      ]),
    );
  });
});
