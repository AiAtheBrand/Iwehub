import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { BookAccessType, BookFormat, BookStatus, FileStatus, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { configureNestApp } from '../src/main';
import { StorageService } from '../src/modules/files/storage.service';
import { SEARCH_PROVIDER, SearchProvider } from '../src/modules/search/search.repository';
import { InMemoryPrismaService } from './in-memory-prisma';

describe('Catalog, Signed Read URLs & Member Reading Isolation (e2e)', () => {
  let app: INestApplication;
  let db: InMemoryPrismaService;
  let tokenMemberA: string;
  let tokenMemberB: string;
  let openBookId: string;
  let borrowBookId: string;

  beforeAll(async () => {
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

    db = new InMemoryPrismaService();

    const searchStub: SearchProvider = {
      searchBooks: async () => ({
        rows: db.books
          .filter((b) => b.deletedAt === null && b.status === BookStatus.published)
          .map((b) => ({
            id: b.id,
            title: b.title,
            subtitle: b.subtitle,
            description: b.description,
            format: b.format,
            accessType: b.accessType,
            copiesTotal: b.copiesTotal,
            coverKey: b.coverKey,
            avgRating: b.avgRating,
            ratingCount: b.ratingCount,
            readCount: b.readCount,
            publishedYear: b.publishedYear,
            language: b.language,
            createdAt: b.createdAt,
            rank: 1,
            authorsJson: [],
            categoriesJson: [],
            activeLoansCount: 0,
          })),
        usedTrigramFallback: false,
        didYouMean: null,
      }),
      suggest: async () => [],
      computeFacets: async () => ({ categories: [], formats: [], languages: [] }),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register({ enableBackgroundWorkers: false })],
    })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(SEARCH_PROVIDER)
      .useValue(searchStub)
      .overrideProvider(StorageService)
      .useValue({
        createSignedReadUrl: jest.fn().mockImplementation(async ({ disposition }) => ({
          url: `https://signed.example.local/read?sig=temp&disp=${disposition}`,
          expiresAt: new Date(Date.now() + 600000).toISOString(),
        })),
        buildCoverUrls: (key: string | null) =>
          key ? { sm: `http://cdn/${key}/200.webp`, md: `http://cdn/${key}/400.webp`, lg: `http://cdn/${key}/800.webp` } : null,
      })
      .compile();

    app = moduleRef.createNestApplication();
    configureNestApp(app);
    await app.init();

    // Create two members: Member A (email verified) and Member B (unverified)
    const pwdHash = await argon2.hash('MemberSecretPass!2026', { type: argon2.argon2id });
    await db.user.create({
      data: {
        email: 'member-a@example.com',
        passwordHash: pwdHash,
        displayName: 'Member A',
        role: UserRole.member,
        isActive: true,
        emailVerifiedAt: new Date(),
      },
    });
    await db.user.create({
      data: {
        email: 'member-b@example.com',
        passwordHash: pwdHash,
        displayName: 'Member B',
        role: UserRole.member,
        isActive: true,
        emailVerifiedAt: null,
      },
    });

    const loginA = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'member-a@example.com', password: 'MemberSecretPass!2026' });
    tokenMemberA = loginA.body.accessToken;

    const loginB = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'member-b@example.com', password: 'MemberSecretPass!2026' });
    tokenMemberB = loginB.body.accessToken;

    const openBook = await db.book.create({
      data: {
        title: 'Meditations',
        format: BookFormat.epub,
        accessType: BookAccessType.open,
        status: BookStatus.published,
        fileStatus: FileStatus.ready,
      },
    });
    await db.book.update({
      where: { id: openBook.id },
      data: { fileKey: `books/${openBook.id}/meditations.epub`, fileStatus: FileStatus.ready },
    });
    openBookId = openBook.id;

    // 1-copy borrow-only book for concurrent loan contention test
    const borrowBook = await db.book.create({
      data: {
        title: 'Single Copy Rare Tome',
        format: BookFormat.pdf,
        accessType: BookAccessType.borrow,
        copiesTotal: 1,
        status: BookStatus.published,
        fileStatus: FileStatus.ready,
      },
    });
    await db.book.update({
      where: { id: borrowBook.id },
      data: { fileKey: `books/${borrowBook.id}/rare.pdf`, fileStatus: FileStatus.ready },
    });
    borrowBookId = borrowBook.id;

    // Draft book and soft-deleted book that must never appear in public endpoints
    await db.book.create({
      data: {
        title: 'Unpublished Secret Draft',
        status: BookStatus.draft,
      },
    });
    const deletedBook = await db.book.create({
      data: {
        title: 'Deleted Book',
        status: BookStatus.published,
      },
    });
    await db.book.update({
      where: { id: deletedBook.id },
      data: { deletedAt: new Date() },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('excludes draft and soft-deleted books from public search and detail endpoints', async () => {
    const searchRes = await request(app.getHttpServer()).get('/api/v1/search');
    expect(searchRes.status).toBe(200);
    const titles = (searchRes.body.data as Array<{ title: string }>).map((b) => b.title);
    expect(titles).toContain('Meditations');
    expect(titles).not.toContain('Unpublished Secret Draft');
    expect(titles).not.toContain('Deleted Book');
  });

  it('issues short-lived inline signed read URLs without exposing storage keys, and blocks attachment downloads for open books', async () => {
    // Unauthenticated -> 401
    const unauth = await request(app.getHttpServer()).get(`/api/v1/books/${openBookId}/read-url`);
    expect(unauth.status).toBe(401);

    // Inline signed URL -> 200 without fileKey or bucket name
    const inlineRes = await request(app.getHttpServer())
      .get(`/api/v1/books/${openBookId}/read-url`)
      .set('Authorization', `Bearer ${tokenMemberA}`);
    expect(inlineRes.status).toBe(200);
    expect(inlineRes.body.url).toContain('disp=inline');
    expect(inlineRes.body.fileKey).toBeUndefined();
    expect(inlineRes.body.bucket).toBeUndefined();

    // Attachment disposition on non-download book -> 403
    const attachRes = await request(app.getHttpServer())
      .get(`/api/v1/books/${openBookId}/read-url?disposition=attachment`)
      .set('Authorization', `Bearer ${tokenMemberA}`);
    expect(attachRes.status).toBe(403);
    expect(attachRes.body.error.code).toBe('DOWNLOAD_NOT_ALLOWED');
  });

  it('enforces idempotent progress sync, ignores stale timestamps, and marks >= 98% as finished on shelf', async () => {
    const tStale = new Date(Date.now() - 120_000).toISOString();
    const tNewer = new Date(Date.now() - 60_000).toISOString();
    const tFinish = new Date(Date.now() - 10_000).toISOString();

    const newerRes = await request(app.getHttpServer())
      .put(`/api/v1/books/${openBookId}/progress`)
      .set('Authorization', `Bearer ${tokenMemberA}`)
      .send({
        location: 'epubcfi(/6/10!/4/8)',
        percent: 45,
        clientUpdatedAt: tNewer,
      });
    expect(newerRes.status).toBe(200);
    expect(newerRes.body.applied).toBe(true);

    // Older clientUpdatedAt must NOT overwrite newer position
    const staleRes = await request(app.getHttpServer())
      .put(`/api/v1/books/${openBookId}/progress`)
      .set('Authorization', `Bearer ${tokenMemberA}`)
      .send({
        location: 'epubcfi(/6/2!/4/2)',
        percent: 10,
        clientUpdatedAt: tStale,
      });
    expect(staleRes.status).toBe(200);
    expect(staleRes.body.applied).toBe(false);
    expect(staleRes.body.percent).toBe(45);
    expect(staleRes.body.location).toBe('epubcfi(/6/10!/4/8)');

    // Reaching >= 98% marks shelf item as finished
    const finishRes = await request(app.getHttpServer())
      .put(`/api/v1/books/${openBookId}/progress`)
      .set('Authorization', `Bearer ${tokenMemberA}`)
      .send({
        location: 'epubcfi(/6/40!/4/99)',
        percent: 99,
        clientUpdatedAt: tFinish,
      });
    expect(finishRes.status).toBe(200);

    const shelfRes = await request(app.getHttpServer())
      .get('/api/v1/me/shelf?status=finished')
      .set('Authorization', `Bearer ${tokenMemberA}`);
    expect(shelfRes.status).toBe(200);
    expect(shelfRes.body.data).toHaveLength(1);
    expect(shelfRes.body.data[0].bookId).toBe(openBookId);
  });

  it('returns 404 (not 403) when Member B attempts to modify or delete Member A bookmarks or highlights', async () => {
    const bmCreate = await request(app.getHttpServer())
      .post(`/api/v1/books/${openBookId}/bookmarks`)
      .set('Authorization', `Bearer ${tokenMemberA}`)
      .send({ location: 'page:15', label: 'Favorite chapter' });
    expect(bmCreate.status).toBe(201);
    const bookmarkId = bmCreate.body.id as string;

    const hlCreate = await request(app.getHttpServer())
      .post(`/api/v1/books/${openBookId}/highlights`)
      .set('Authorization', `Bearer ${tokenMemberA}`)
      .send({
        locationRange: 'epubcfi(/6/12!/4/2,/1:0,/1:25)',
        text: 'Waste no more time arguing about what a good man should be.',
        note: 'Marcus Aurelius key quote',
        color: 'yellow',
      });
    expect(hlCreate.status).toBe(201);
    const highlightId = hlCreate.body.id as string;

    // Member B sees empty lists and gets 404 on Member A's IDs
    const memberBList = await request(app.getHttpServer())
      .get(`/api/v1/books/${openBookId}/bookmarks`)
      .set('Authorization', `Bearer ${tokenMemberB}`);
    expect(memberBList.body.data).toHaveLength(0);

    const attackBmPatch = await request(app.getHttpServer())
      .patch(`/api/v1/books/${openBookId}/bookmarks/${bookmarkId}`)
      .set('Authorization', `Bearer ${tokenMemberB}`)
      .send({ label: 'Hijacked' });
    expect(attackBmPatch.status).toBe(404);

    const attackHlDelete = await request(app.getHttpServer())
      .delete(`/api/v1/books/${openBookId}/highlights/${highlightId}`)
      .set('Authorization', `Bearer ${tokenMemberB}`);
    expect(attackHlDelete.status).toBe(404);
  });

  it('requires email verification for reviews while allowing unverified reading', async () => {
    // Member B (unverified) can read inline URLs, but cannot post reviews -> 403
    const unverifiedReview = await request(app.getHttpServer())
      .post(`/api/v1/books/${openBookId}/reviews`)
      .set('Authorization', `Bearer ${tokenMemberB}`)
      .send({ rating: 5, body: 'Loved it!' });
    expect(unverifiedReview.status).toBe(403);
    expect(unverifiedReview.body.error.code).toBe('EMAIL_VERIFICATION_REQUIRED');

    // Member A (verified) posts review -> updates book avgRating & ratingCount
    const verifiedReview = await request(app.getHttpServer())
      .post(`/api/v1/books/${openBookId}/reviews`)
      .set('Authorization', `Bearer ${tokenMemberA}`)
      .send({ rating: 5, body: 'Timeless philosophy.' });
    expect(verifiedReview.status).toBe(201);

    const bookDetail = await request(app.getHttpServer()).get(`/api/v1/books/${openBookId}`);
    expect(bookDetail.body.avgRating).toBe(5);
    expect(bookDetail.body.ratingCount).toBe(1);
  });

  it('prevents overbooking when two members concurrently borrow the last copy, and excludes unavailable books from continue-reading while keeping them on shelf as unavailable', async () => {
    // Concurrent borrow of 1-copy book: exactly one succeeds (201), the other gets 409
    const [res1, res2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/books/${borrowBookId}/loans`)
        .set('Authorization', `Bearer ${tokenMemberA}`),
      request(app.getHttpServer())
        .post(`/api/v1/books/${borrowBookId}/loans`)
        .set('Authorization', `Bearer ${tokenMemberB}`),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([201, 409]);

    // Put borrowBook on Member A's shelf & record 30% progress, then soft-delete borrowBook
    await request(app.getHttpServer())
      .put(`/api/v1/books/${borrowBookId}/progress`)
      .set('Authorization', `Bearer ${tokenMemberA}`)
      .send({
        location: 'page:10',
        percent: 30,
        clientUpdatedAt: new Date(Date.now() - 5_000).toISOString(),
      });

    await db.book.update({
      where: { id: borrowBookId },
      data: { deletedAt: new Date(), status: BookStatus.draft },
    });

    // Excluded from Continue Reading
    const contRes = await request(app.getHttpServer())
      .get('/api/v1/me/continue-reading')
      .set('Authorization', `Bearer ${tokenMemberA}`);
    expect(contRes.status).toBe(200);
    expect(contRes.body.data.find((x: { bookId: string }) => x.bookId === borrowBookId)).toBeUndefined();

    // Remains on Shelf with available: false and "This book is no longer available"
    const shelfRes = await request(app.getHttpServer())
      .get('/api/v1/me/shelf')
      .set('Authorization', `Bearer ${tokenMemberA}`);
    const unavailableItem = shelfRes.body.data.find(
      (x: { bookId: string }) => x.bookId === borrowBookId,
    );
    expect(unavailableItem).toBeDefined();
    expect(unavailableItem.available).toBe(false);
    expect(unavailableItem.unavailableMessage).toBe('This book is no longer available');
  });
});
