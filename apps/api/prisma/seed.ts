import { PrismaClient, UserRole, BookStatus, FileStatus, BookFormat, BookAccessType } from '@prisma/client';
import * as argon2 from 'argon2';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

for (const envPath of [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')]) {
  if (existsSync(envPath)) {
    try {
      process.loadEnvFile?.(envPath);
    } catch {
      // Fall back to process.env
    }
  }
}

const prisma = new PrismaClient();

async function main() {
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;

  if (!adminEmail || !adminPassword) {
    throw new Error(
      'Missing ADMIN_EMAIL or ADMIN_PASSWORD environment variables. Seed refuses to use hardcoded credentials.',
    );
  }

  if (adminPassword.length < 10) {
    throw new Error('ADMIN_PASSWORD must be at least 10 characters long.');
  }

  const passwordHash = await argon2.hash(adminPassword, {
    type: argon2.argon2id,
  });

  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {
      role: UserRole.admin,
      isActive: true,
      emailVerifiedAt: new Date(),
    },
    create: {
      email: adminEmail,
      passwordHash,
      displayName: 'Library Administrator',
      role: UserRole.admin,
      isActive: true,
      emailVerifiedAt: new Date(),
    },
  });

  const rootCategories = [
    { name: 'Fiction', slug: 'fiction', sortOrder: 1 },
    { name: 'Classic Literature', slug: 'classic-literature', sortOrder: 2 },
    { name: 'Science & Philosophy', slug: 'science-philosophy', sortOrder: 3 },
    { name: 'History & Biography', slug: 'history-biography', sortOrder: 4 },
    { name: 'Poetry & Drama', slug: 'poetry-drama', sortOrder: 5 },
  ];

  const categoryMap = new Map<string, string>();
  for (const cat of rootCategories) {
    const saved = await prisma.category.upsert({
      where: { slug: cat.slug },
      update: { name: cat.name, sortOrder: cat.sortOrder },
      create: cat,
    });
    categoryMap.set(cat.slug, saved.id);
  }

  const sampleBooks = [
    {
      title: 'Pride and Prejudice',
      subtitle: 'A Novel of Manners',
      isbn: '9780141439518',
      authorName: 'Jane Austen',
      categorySlug: 'classic-literature',
      publishedYear: 1813,
      language: 'en',
      pageCount: 432,
      description:
        'A classic romantic novel charting the emotional development of Elizabeth Bennet and Mr. Darcy in Regency-era England.',
    },
    {
      title: 'Frankenstein',
      subtitle: 'Or, The Modern Prometheus',
      isbn: '9780141439471',
      authorName: 'Mary Shelley',
      categorySlug: 'fiction',
      publishedYear: 1818,
      language: 'en',
      pageCount: 280,
      description:
        'Victor Frankenstein creates a sapient creature in an unorthodox scientific experiment with haunting consequences.',
    },
    {
      title: 'Meditations',
      subtitle: 'Personal Writings on Stoic Philosophy',
      isbn: '9780140449334',
      authorName: 'Marcus Aurelius',
      categorySlug: 'science-philosophy',
      publishedYear: 180,
      language: 'en',
      pageCount: 254,
      description:
        'Private philosophical reflections written by the Roman Emperor Marcus Aurelius as guidance for resilience and virtue.',
    },
  ];

  for (const sample of sampleBooks) {
    let author = await prisma.author.findFirst({
      where: { name: sample.authorName },
    });
    if (!author) {
      author = await prisma.author.create({
        data: { name: sample.authorName },
      });
    }

    // Seeded sample books start as draft until an admin uploads and verifies a file,
    // honoring the rule that a book can move to published only after file verification succeeds.
    const book = await prisma.book.upsert({
      where: { isbn: sample.isbn },
      update: {
        title: sample.title,
        subtitle: sample.subtitle,
        description: sample.description,
        publishedYear: sample.publishedYear,
        pageCount: sample.pageCount,
      },
      create: {
        title: sample.title,
        subtitle: sample.subtitle,
        description: sample.description,
        isbn: sample.isbn,
        publishedYear: sample.publishedYear,
        language: sample.language,
        pageCount: sample.pageCount,
        format: BookFormat.epub,
        accessType: BookAccessType.open,
        status: BookStatus.draft,
        fileStatus: FileStatus.pending,
        createdById: admin.id,
      },
    });

    await prisma.bookAuthor.upsert({
      where: {
        bookId_authorId: { bookId: book.id, authorId: author.id },
      },
      update: { position: 0 },
      create: { bookId: book.id, authorId: author.id, position: 0 },
    });

    const catId = categoryMap.get(sample.categorySlug);
    if (catId) {
      await prisma.bookCategory.upsert({
        where: {
          bookId_categoryId: { bookId: book.id, categoryId: catId },
        },
        update: {},
        create: { bookId: book.id, categoryId: catId },
      });
    }
  }

  console.log(`Seed complete. Admin account ready: ${admin.email}`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
