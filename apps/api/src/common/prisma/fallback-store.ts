import {
  Author,
  AuditLog,
  Book,
  BookAccessType,
  BookAuthor,
  BookCategory,
  BookFormat,
  Bookmark,
  BookStatus,
  Category,
  FileStatus,
  Highlight,
  Loan,
  ReadingProgress,
  RefreshToken,
  Review,
  ShelfItem,
  ShelfStatus,
  User,
  UserRole,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';

/**
 * Stateful Prisma-compatible store used ONLY when `ALLOW_MEMORY_DB_FALLBACK=true`
 * and PostgreSQL is unreachable (e.g. local dev with Docker stopped or cloud preview).
 */
export class FallbackPrismaStore {
  users: User[] = [];
  refreshTokens: RefreshToken[] = [];
  books: Book[] = [];
  authors: Author[] = [];
  bookAuthors: BookAuthor[] = [];
  categories: Category[] = [];
  bookCategories: BookCategory[] = [];
  shelfItems: ShelfItem[] = [];
  readingProgresses: ReadingProgress[] = [];
  bookmarks: Bookmark[] = [];
  highlights: Highlight[] = [];
  reviews: Review[] = [];
  loans: Loan[] = [];
  readAccessLogs: Array<{ id: string; userId: string; bookId: string; createdAt: Date }> = [];
  auditLogs: AuditLog[] = [];

  private txMutex: Promise<void> = Promise.resolve();
  private seeded = false;

  async seedDefaults(options: {
    adminEmail?: string;
    adminPassword?: string;
    writeSampleBookPdf?: (bookId: string, title: string, author: string, text: string) => Promise<string>;
  }): Promise<void> {
    if (this.seeded) return;
    this.seeded = true;

    let adminId: string | null = null;
    if (options.adminEmail && options.adminPassword && options.adminPassword.length >= 10) {
      const passwordHash = await argon2.hash(options.adminPassword, { type: argon2.argon2id });
      const admin = await this.user.create({
        data: {
          email: options.adminEmail.toLowerCase().trim(),
          passwordHash,
          displayName: 'Library Administrator',
          role: UserRole.admin,
          isActive: true,
          emailVerifiedAt: new Date(),
        },
      });
      adminId = admin.id;
    }

    const rootCategories = [
      { name: 'Classic Literature', slug: 'classic-literature', sortOrder: 1 },
      { name: 'Fiction', slug: 'fiction', sortOrder: 2 },
      { name: 'Science & Philosophy', slug: 'science-philosophy', sortOrder: 3 },
      { name: 'History & Biography', slug: 'history-biography', sortOrder: 4 },
      { name: 'Poetry & Drama', slug: 'poetry-drama', sortOrder: 5 },
    ];

    const catIds = new Map<string, string>();
    for (const c of rootCategories) {
      const created = await this.category.create({ data: c });
      catIds.set(c.slug, created.id);
    }

    const samples = [
      {
        title: 'Pride and Prejudice',
        subtitle: 'A Novel of Manners',
        isbn: '9780141439518',
        author: 'Jane Austen',
        categorySlug: 'classic-literature',
        year: 1813,
        pages: 432,
        description:
          'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife. Jane Austen’s beloved classic follows Elizabeth Bennet and Fitzwilliam Darcy.',
      },
      {
        title: 'Frankenstein',
        subtitle: 'Or, The Modern Prometheus',
        isbn: '9780141439471',
        author: 'Mary Shelley',
        categorySlug: 'fiction',
        year: 1818,
        pages: 280,
        description:
          'Victor Frankenstein’s ambitious experiment brings a sentient creature to life, sparking a timeless exploration of science, ambition, and responsibility.',
      },
      {
        title: 'Meditations',
        subtitle: 'Personal Writings on Stoic Philosophy',
        isbn: '9780140449334',
        author: 'Marcus Aurelius',
        categorySlug: 'science-philosophy',
        year: 180,
        pages: 254,
        description:
          'Private reflections by Roman Emperor Marcus Aurelius offering practical wisdom on virtue, clarity of mind, and equanimity.',
      },
    ];

    for (const s of samples) {
      const author = await this.author.create({ data: { name: s.author } });
      const catId = catIds.get(s.categorySlug)!;
      const created = await this.book.create({
        data: {
          title: s.title,
          subtitle: s.subtitle,
          description: s.description,
          isbn: s.isbn,
          publishedYear: s.year,
          language: 'en',
          pageCount: s.pages,
          format: BookFormat.pdf,
          accessType: BookAccessType.open,
          copiesTotal: 1,
          status: BookStatus.published,
          fileStatus: FileStatus.ready,
          createdById: adminId,
          authors: { create: [{ authorId: author.id, position: 0 }] },
          categories: { create: [{ categoryId: catId }] },
        },
      });

      if (options.writeSampleBookPdf) {
        const fileKey = await options.writeSampleBookPdf(
          created.id,
          s.title,
          s.author,
          s.description,
        );
        await this.book.update({
          where: { id: created.id },
          data: { fileKey, fileStatus: FileStatus.ready, status: BookStatus.published },
        });
      }
    }
  }

  private hydrateBookInclude(
    b: Book,
    include?: Record<string, unknown>,
  ): Book & Record<string, unknown> {
    if (!include) return { ...b };
    const out: Book & Record<string, unknown> = { ...b };
    if (include.authors) {
      out.authors = this.bookAuthors
        .filter((ba) => ba.bookId === b.id)
        .sort((x, y) => x.position - y.position)
        .map((ba) => ({
          ...ba,
          author: this.authors.find((a) => a.id === ba.authorId)!,
        }));
    }
    if (include.categories) {
      out.categories = this.bookCategories
        .filter((bc) => bc.bookId === b.id)
        .map((bc) => ({
          ...bc,
          category: this.categories.find((c) => c.id === bc.categoryId)!,
        }));
    }
    if (include._count) {
      const now = new Date();
      out._count = {
        loans: this.loans.filter(
          (l) => l.bookId === b.id && l.returnedAt === null && l.dueAt > now,
        ).length,
      };
    }
    return out;
  }

  user = {
    findUnique: async ({ where }: { where: { id?: string; email?: string } }) =>
      this.users.find(
        (u) => (where.id && u.id === where.id) || (where.email && u.email === where.email),
      ) ?? null,
    create: async ({ data }: { data: Partial<User> }) => {
      const now = new Date();
      const row: User = {
        id: data.id ?? randomUUID(),
        email: data.email!,
        passwordHash: data.passwordHash!,
        displayName: data.displayName!,
        role: data.role ?? UserRole.member,
        isActive: data.isActive ?? true,
        emailVerifiedAt: data.emailVerifiedAt ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.users.push(row);
      return { ...row };
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<User> }) => {
      const u = this.users.find((x) => x.id === where.id);
      if (!u) throw new Error('User not found');
      Object.assign(u, data, { updatedAt: new Date() });
      return { ...u };
    },
    count: async (args?: { where?: Record<string, unknown> }) => {
      if (!args?.where) return this.users.length;
      return this.users.filter((u) => {
        if (args.where?.role && u.role !== args.where.role) return false;
        if (args.where?.isActive !== undefined && u.isActive !== args.where.isActive) return false;
        const createdFilter = args.where?.createdAt as { gte?: Date } | undefined;
        if (createdFilter?.gte && u.createdAt < createdFilter.gte) return false;
        return true;
      }).length;
    },
    findMany: async ({
      where,
      take,
    }: {
      where?: Record<string, unknown>;
      take?: number;
    } = {}) => {
      let list = [...this.users];
      if (where?.AND && Array.isArray(where.AND)) {
        for (const cond of where.AND as Array<Record<string, unknown>>) {
          if (cond.role) list = list.filter((u) => u.role === cond.role);
          if (cond.isActive !== undefined) list = list.filter((u) => u.isActive === cond.isActive);
          if (Array.isArray(cond.OR)) {
            const q = (
              (cond.OR[0] as { email?: { contains?: string } })?.email?.contains ?? ''
            ).toLowerCase();
            if (q) {
              list = list.filter(
                (u) =>
                  u.email.toLowerCase().includes(q) || u.displayName.toLowerCase().includes(q),
              );
            }
          }
        }
      }
      list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return take ? list.slice(0, take) : list;
    },
  };

  refreshToken = {
    create: async ({ data }: { data: Partial<RefreshToken> }) => {
      const row: RefreshToken = {
        id: randomUUID(),
        userId: data.userId!,
        tokenHash: data.tokenHash!,
        familyId: data.familyId!,
        expiresAt: data.expiresAt!,
        revokedAt: null,
        createdAt: new Date(),
      };
      this.refreshTokens.push(row);
      return { ...row };
    },
    findUnique: async ({ where }: { where: { tokenHash?: string; id?: string } }) =>
      this.refreshTokens.find(
        (t) =>
          (where.tokenHash && t.tokenHash === where.tokenHash) ||
          (where.id && t.id === where.id),
      ) ?? null,
    update: async ({ where, data }: { where: { id: string }; data: Partial<RefreshToken> }) => {
      const t = this.refreshTokens.find((x) => x.id === where.id)!;
      Object.assign(t, data);
      return { ...t };
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { familyId?: string; userId?: string; revokedAt?: null };
      data: Partial<RefreshToken>;
    }) => {
      let count = 0;
      for (const t of this.refreshTokens) {
        if (where.familyId && t.familyId !== where.familyId) continue;
        if (where.userId && t.userId !== where.userId) continue;
        if (where.revokedAt === null && t.revokedAt !== null) continue;
        Object.assign(t, data);
        count++;
      }
      return { count };
    },
  };

  author = {
    findUnique: async ({ where }: { where: { id: string } }) =>
      this.authors.find((a) => a.id === where.id) ?? null,
    findFirst: async ({ where }: { where: { name?: { equals?: string } } }) => {
      const eq = where.name?.equals?.toLowerCase();
      return this.authors.find((a) => a.name.toLowerCase() === eq) ?? null;
    },
    create: async ({ data }: { data: { name: string; bio?: string | null } }) => {
      const now = new Date();
      const row: Author = {
        id: randomUUID(),
        name: data.name,
        bio: data.bio ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.authors.push(row);
      return { ...row };
    },
    findMany: async ({
      where,
      take,
    }: {
      where?: { name?: { contains?: string } };
      take?: number;
    } = {}) => {
      const q = where?.name?.contains?.toLowerCase();
      const filtered = q
        ? this.authors.filter((a) => a.name.toLowerCase().includes(q))
        : [...this.authors];
      filtered.sort((a, b) => a.name.localeCompare(b.name));
      return filtered.slice(0, take ?? filtered.length);
    },
  };

  category = {
    findUnique: async ({ where }: { where: { id?: string; slug?: string } }) =>
      this.categories.find(
        (c) => (where.id && c.id === where.id) || (where.slug && c.slug === where.slug),
      ) ?? null,
    findMany: async () => {
      return [...this.categories]
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
        .map((c) => ({
          ...c,
          _count: {
            books: this.bookCategories.filter((bc) => {
              if (bc.categoryId !== c.id) return false;
              const b = this.books.find((bk) => bk.id === bc.bookId);
              return Boolean(b && b.deletedAt === null);
            }).length,
          },
        }));
    },
    create: async ({ data }: { data: Partial<Category> }) => {
      const now = new Date();
      const row: Category = {
        id: randomUUID(),
        name: data.name!,
        slug: data.slug!,
        parentId: data.parentId ?? null,
        sortOrder: data.sortOrder ?? 0,
        createdAt: now,
        updatedAt: now,
      };
      this.categories.push(row);
      return { ...row };
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Category> }) => {
      const c = this.categories.find((x) => x.id === where.id)!;
      Object.assign(c, data, { updatedAt: new Date() });
      return { ...c };
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { parentId?: string };
      data: Partial<Category>;
    }) => {
      for (const c of this.categories) {
        if (c.parentId === where.parentId) Object.assign(c, data);
      }
      return { count: 1 };
    },
    delete: async ({ where }: { where: { id: string } }) => {
      const idx = this.categories.findIndex((c) => c.id === where.id);
      const [removed] = this.categories.splice(idx, 1);
      return removed;
    },
  };

  bookAuthor = {
    deleteMany: async ({ where }: { where: { bookId: string } }) => {
      this.bookAuthors = this.bookAuthors.filter((ba) => ba.bookId !== where.bookId);
      return { count: 1 };
    },
    createMany: async ({
      data,
    }: {
      data: Array<{ bookId: string; authorId: string; position: number }>;
    }) => {
      for (const item of data) {
        this.bookAuthors.push({ ...item, createdAt: new Date() });
      }
      return { count: data.length };
    },
  };

  bookCategory = {
    count: async ({ where }: { where: { categoryId: string } }) =>
      this.bookCategories.filter((bc) => {
        if (bc.categoryId !== where.categoryId) return false;
        const b = this.books.find((bk) => bk.id === bc.bookId);
        return Boolean(b && b.deletedAt === null);
      }).length,
    findMany: async ({ where }: { where: { categoryId?: string; bookId?: string } }) =>
      this.bookCategories.filter(
        (bc) =>
          (!where.categoryId || bc.categoryId === where.categoryId) &&
          (!where.bookId || bc.bookId === where.bookId),
      ),
    upsert: async ({
      where,
      create,
    }: {
      where: { bookId_categoryId: { bookId: string; categoryId: string } };
      create: { bookId: string; categoryId: string };
      update: Record<string, unknown>;
    }) => {
      const found = this.bookCategories.find(
        (bc) =>
          bc.bookId === where.bookId_categoryId.bookId &&
          bc.categoryId === where.bookId_categoryId.categoryId,
      );
      if (found) return found;
      const row: BookCategory = { ...create, createdAt: new Date() };
      this.bookCategories.push(row);
      return row;
    },
    deleteMany: async ({ where }: { where: { bookId?: string; categoryId?: string } }) => {
      this.bookCategories = this.bookCategories.filter(
        (bc) =>
          !(
            (where.bookId && bc.bookId === where.bookId) ||
            (where.categoryId && bc.categoryId === where.categoryId)
          ),
      );
      return { count: 1 };
    },
    createMany: async ({ data }: { data: Array<{ bookId: string; categoryId: string }> }) => {
      for (const item of data) {
        this.bookCategories.push({ ...item, createdAt: new Date() });
      }
      return { count: data.length };
    },
  };

  book = {
    findUnique: async ({ where }: { where: { id: string } }) =>
      this.books.find((b) => b.id === where.id) ?? null,
    findFirst: async ({
      where,
      include,
    }: {
      where: Record<string, unknown>;
      include?: Record<string, unknown>;
    }) => {
      const found = this.books.find((b) => {
        if (where.id && typeof where.id === 'string' && b.id !== where.id) return false;
        if (
          where.id &&
          typeof where.id === 'object' &&
          (where.id as { not?: string }).not === b.id
        ) {
          return false;
        }
        if (where.isbn && b.isbn !== where.isbn) return false;
        if (where.title && typeof where.title === 'object') {
          const eq = (where.title as { equals?: string }).equals?.toLowerCase();
          if (eq && b.title.toLowerCase() !== eq) return false;
        }
        if (where.fileChecksum && b.fileChecksum !== where.fileChecksum) return false;
        if (where.deletedAt === null && b.deletedAt !== null) return false;
        if (where.status && b.status !== where.status) return false;
        return true;
      });
      return found ? this.hydrateBookInclude(found, include) : null;
    },
    findMany: async ({
      where,
      include,
      take,
    }: {
      where?: Record<string, unknown>;
      include?: Record<string, unknown>;
      take?: number;
    } = {}) => {
      let list = [...this.books];
      if (where?.deletedAt && (where.deletedAt as { not?: null }).not === null) {
        list = list.filter((b) => b.deletedAt !== null);
      } else if (where?.AND && Array.isArray(where.AND)) {
        for (const cond of where.AND as Array<Record<string, unknown>>) {
          if (cond.deletedAt === null) list = list.filter((b) => b.deletedAt === null);
          if (cond.status) list = list.filter((b) => b.status === cond.status);
          if (cond.format) list = list.filter((b) => b.format === cond.format);
          if (cond.categories) {
            const catId = (cond.categories as { some?: { categoryId?: string } }).some?.categoryId;
            if (catId) {
              list = list.filter((b) =>
                this.bookCategories.some((bc) => bc.bookId === b.id && bc.categoryId === catId),
              );
            }
          }
          if (Array.isArray(cond.OR)) {
            const q = (
              (cond.OR[0] as { title?: { contains?: string } })?.title?.contains ?? ''
            ).toLowerCase();
            if (q) {
              list = list.filter(
                (b) =>
                  b.title.toLowerCase().includes(q) ||
                  (b.isbn ?? '').toLowerCase().includes(q),
              );
            }
          }
        }
      }
      list.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const sliced = take ? list.slice(0, take) : list;
      return sliced.map((b) => this.hydrateBookInclude(b, include));
    },
    create: async ({
      data,
      include,
    }: {
      data: Record<string, unknown>;
      include?: Record<string, unknown>;
    }) => {
      const now = new Date();
      const id = randomUUID();
      const row: Book = {
        id,
        title: data.title as string,
        subtitle: (data.subtitle as string) ?? null,
        description: (data.description as string) ?? null,
        isbn: (data.isbn as string) ?? null,
        publisher: (data.publisher as string) ?? null,
        publishedYear: (data.publishedYear as number) ?? null,
        language: (data.language as string) ?? 'en',
        pageCount: (data.pageCount as number) ?? null,
        format: (data.format as BookFormat) ?? BookFormat.epub,
        accessType: (data.accessType as BookAccessType) ?? BookAccessType.open,
        copiesTotal: (data.copiesTotal as number) ?? 1,
        status: (data.status as BookStatus) ?? BookStatus.draft,
        fileStatus: (data.fileStatus as FileStatus) ?? FileStatus.pending,
        fileError: null,
        coverKey: null,
        fileKey: (data.fileKey as string) ?? null,
        fileSize: null,
        fileChecksum: null,
        avgRating: 0,
        ratingCount: 0,
        readCount: 0,
        createdById: (data.createdById as string) ?? null,
        deletedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      this.books.push(row);

      const authorsRel = data.authors as
        | { create?: Array<{ authorId: string; position: number }> }
        | undefined;
      for (const a of authorsRel?.create ?? []) {
        this.bookAuthors.push({
          bookId: id,
          authorId: a.authorId,
          position: a.position,
          createdAt: now,
        });
      }
      const catsRel = data.categories as { create?: Array<{ categoryId: string }> } | undefined;
      for (const c of catsRel?.create ?? []) {
        this.bookCategories.push({ bookId: id, categoryId: c.categoryId, createdAt: now });
      }
      return this.hydrateBookInclude(row, include);
    },
    update: async ({
      where,
      data,
      include,
    }: {
      where: { id: string };
      data: Record<string, unknown>;
      include?: Record<string, unknown>;
    }) => {
      const b = this.books.find((x) => x.id === where.id)!;
      const { readCount, ...rest } = data;
      Object.assign(b, rest, { updatedAt: new Date() });
      if (readCount && typeof readCount === 'object' && 'increment' in readCount) {
        b.readCount += (readCount as { increment: number }).increment;
      }
      return this.hydrateBookInclude(b, include);
    },
    delete: async ({ where }: { where: { id: string } }) => {
      const idx = this.books.findIndex((b) => b.id === where.id);
      if (idx >= 0) {
        const [removed] = this.books.splice(idx, 1);
        return removed;
      }
      return null;
    },
    count: async ({ where }: { where?: Record<string, unknown> } = {}) =>
      this.books.filter((b) => {
        if (where?.deletedAt === null && b.deletedAt !== null) return false;
        if (
          where?.deletedAt &&
          (where.deletedAt as { not?: null }).not === null &&
          b.deletedAt === null
        ) {
          return false;
        }
        if (where?.status && b.status !== where.status) return false;
        return true;
      }).length,
  };

  shelfItem = {
    count: async ({ where }: { where: { bookId?: string } }) =>
      this.shelfItems.filter((s) => !where.bookId || s.bookId === where.bookId).length,
    findUnique: async ({
      where,
    }: {
      where: { userId_bookId?: { userId: string; bookId: string }; id?: string };
    }) =>
      this.shelfItems.find(
        (s) =>
          (where.id && s.id === where.id) ||
          (where.userId_bookId &&
            s.userId === where.userId_bookId.userId &&
            s.bookId === where.userId_bookId.bookId),
      ) ?? null,
    upsert: async ({
      where,
      update,
      create,
    }: {
      where: { userId_bookId: { userId: string; bookId: string } };
      update: { status: ShelfStatus };
      create: { userId: string; bookId: string; status: ShelfStatus };
    }) => {
      let item = this.shelfItems.find(
        (s) =>
          s.userId === where.userId_bookId.userId && s.bookId === where.userId_bookId.bookId,
      );
      const now = new Date();
      if (item) {
        item.status = update.status;
        item.updatedAt = now;
      } else {
        item = {
          id: randomUUID(),
          userId: create.userId,
          bookId: create.bookId,
          status: create.status,
          addedAt: now,
          createdAt: now,
          updatedAt: now,
        };
        this.shelfItems.push(item);
      }
      const bk = this.books.find((b) => b.id === item!.bookId)!;
      return {
        ...item,
        book: this.hydrateBookInclude(bk, { authors: true }),
      };
    },
    delete: async ({ where }: { where: { id: string } }) => {
      this.shelfItems = this.shelfItems.filter((s) => s.id !== where.id);
    },
    findMany: async ({
      where,
      take,
    }: {
      where: { userId: string; status?: ShelfStatus };
      take?: number;
    }) => {
      const filtered = this.shelfItems
        .filter((s) => s.userId === where.userId && (!where.status || s.status === where.status))
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      return filtered.slice(0, take ?? 20).map((s) => ({
        ...s,
        book: this.hydrateBookInclude(this.books.find((b) => b.id === s.bookId)!, {
          authors: true,
        }),
      }));
    },
  };

  readingProgress = {
    findUnique: async ({
      where,
    }: {
      where: { userId_bookId: { userId: string; bookId: string } };
    }) =>
      this.readingProgresses.find(
        (p) =>
          p.userId === where.userId_bookId.userId && p.bookId === where.userId_bookId.bookId,
      ) ?? null,
    upsert: async ({
      where,
      update,
      create,
    }: {
      where: { userId_bookId: { userId: string; bookId: string } };
      update: Partial<ReadingProgress>;
      create: Partial<ReadingProgress>;
    }) => {
      let item = this.readingProgresses.find(
        (p) =>
          p.userId === where.userId_bookId.userId && p.bookId === where.userId_bookId.bookId,
      );
      const now = new Date();
      if (item) {
        Object.assign(item, update, { updatedAt: now });
      } else {
        item = {
          id: randomUUID(),
          userId: create.userId!,
          bookId: create.bookId!,
          location: create.location!,
          percent: create.percent ?? 0,
          clientUpdatedAt: create.clientUpdatedAt!,
          createdAt: now,
          updatedAt: now,
        };
        this.readingProgresses.push(item);
      }
      return { ...item };
    },
    findMany: async ({ where, take }: { where: { userId: string }; take?: number }) =>
      this.readingProgresses
        .filter((p) => {
          if (p.userId !== where.userId) return false;
          if (!(p.percent > 0 && p.percent < 98)) return false;
          const b = this.books.find((bk) => bk.id === p.bookId);
          return Boolean(b && b.deletedAt === null && b.status === BookStatus.published);
        })
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .slice(0, take ?? 10)
        .map((p) => ({
          ...p,
          book: this.hydrateBookInclude(this.books.find((b) => b.id === p.bookId)!, {
            authors: true,
          }),
        })),
    deleteMany: async ({ where }: { where: { bookId: string } }) => {
      this.readingProgresses = this.readingProgresses.filter((p) => p.bookId !== where.bookId);
    },
  };

  bookmark = {
    count: async ({ where }: { where: { userId: string; bookId: string } }) =>
      this.bookmarks.filter((b) => b.userId === where.userId && b.bookId === where.bookId).length,
    findMany: async ({ where }: { where: { userId: string; bookId: string } }) =>
      this.bookmarks.filter((b) => b.userId === where.userId && b.bookId === where.bookId),
    findFirst: async ({ where }: { where: { id: string; userId: string; bookId: string } }) =>
      this.bookmarks.find(
        (b) => b.id === where.id && b.userId === where.userId && b.bookId === where.bookId,
      ) ?? null,
    create: async ({ data }: { data: Partial<Bookmark> }) => {
      const now = new Date();
      const row: Bookmark = {
        id: randomUUID(),
        userId: data.userId!,
        bookId: data.bookId!,
        location: data.location!,
        label: data.label ?? null,
        createdAt: now,
        updatedAt: now,
      };
      this.bookmarks.push(row);
      return { ...row };
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Bookmark> }) => {
      const b = this.bookmarks.find((x) => x.id === where.id)!;
      Object.assign(b, data, { updatedAt: new Date() });
      return { ...b };
    },
    delete: async ({ where }: { where: { id: string } }) => {
      this.bookmarks = this.bookmarks.filter((b) => b.id !== where.id);
    },
    deleteMany: async ({ where }: { where: { bookId: string } }) => {
      this.bookmarks = this.bookmarks.filter((b) => b.bookId !== where.bookId);
    },
  };

  highlight = {
    count: async ({ where }: { where: { userId: string; bookId: string } }) =>
      this.highlights.filter((h) => h.userId === where.userId && h.bookId === where.bookId).length,
    findMany: async ({ where }: { where: { userId: string; bookId: string } }) =>
      this.highlights.filter((h) => h.userId === where.userId && h.bookId === where.bookId),
    findFirst: async ({ where }: { where: { id: string; userId: string; bookId: string } }) =>
      this.highlights.find(
        (h) => h.id === where.id && h.userId === where.userId && h.bookId === where.bookId,
      ) ?? null,
    create: async ({ data }: { data: Partial<Highlight> }) => {
      const now = new Date();
      const row: Highlight = {
        id: randomUUID(),
        userId: data.userId!,
        bookId: data.bookId!,
        locationRange: data.locationRange!,
        text: data.text!,
        note: data.note ?? null,
        color: data.color ?? 'yellow',
        createdAt: now,
        updatedAt: now,
      };
      this.highlights.push(row);
      return { ...row };
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Highlight> }) => {
      const h = this.highlights.find((x) => x.id === where.id)!;
      Object.assign(h, data, { updatedAt: new Date() });
      return { ...h };
    },
    delete: async ({ where }: { where: { id: string } }) => {
      this.highlights = this.highlights.filter((h) => h.id !== where.id);
    },
    deleteMany: async ({ where }: { where: { bookId: string } }) => {
      this.highlights = this.highlights.filter((h) => h.bookId !== where.bookId);
    },
  };

  review = {
    findUnique: async ({
      where,
    }: {
      where: { id?: string; userId_bookId?: { userId: string; bookId: string } };
    }) =>
      this.reviews.find(
        (r) =>
          (where.id && r.id === where.id) ||
          (where.userId_bookId &&
            r.userId === where.userId_bookId.userId &&
            r.bookId === where.userId_bookId.bookId),
      ) ?? null,
    findFirst: async ({ where }: { where: { id: string; userId: string; bookId: string } }) =>
      this.reviews.find(
        (r) => r.id === where.id && r.userId === where.userId && r.bookId === where.bookId,
      ) ?? null,
    findMany: async ({
      where,
      take,
    }: {
      where: { bookId: string; isHidden: boolean };
      take?: number;
    }) =>
      this.reviews
        .filter((r) => r.bookId === where.bookId && r.isHidden === where.isHidden)
        .slice(0, take ?? 20)
        .map((r) => {
          const u = this.users.find((usr) => usr.id === r.userId)!;
          return { ...r, user: { id: u.id, displayName: u.displayName } };
        }),
    create: async ({ data }: { data: Partial<Review> }) => {
      const now = new Date();
      const row: Review = {
        id: randomUUID(),
        userId: data.userId!,
        bookId: data.bookId!,
        rating: data.rating!,
        body: data.body ?? null,
        isHidden: false,
        createdAt: now,
        updatedAt: now,
      };
      this.reviews.push(row);
      const u = this.users.find((usr) => usr.id === row.userId)!;
      return { ...row, user: { id: u.id, displayName: u.displayName } };
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Review> }) => {
      const r = this.reviews.find((x) => x.id === where.id)!;
      Object.assign(r, data, { updatedAt: new Date() });
      const u = this.users.find((usr) => usr.id === r.userId)!;
      return { ...r, user: { id: u.id, displayName: u.displayName } };
    },
    delete: async ({ where }: { where: { id: string } }) => {
      this.reviews = this.reviews.filter((r) => r.id !== where.id);
    },
    deleteMany: async ({ where }: { where: { bookId: string } }) => {
      this.reviews = this.reviews.filter((r) => r.bookId !== where.bookId);
    },
    aggregate: async ({ where }: { where: { bookId: string; isHidden: boolean } }) => {
      const matching = this.reviews.filter(
        (r) => r.bookId === where.bookId && r.isHidden === where.isHidden,
      );
      const sum = matching.reduce((acc, r) => acc + r.rating, 0);
      return {
        _avg: { rating: matching.length ? sum / matching.length : null },
        _count: { rating: matching.length },
      };
    },
  };

  loan = {
    findFirst: async ({
      where,
    }: {
      where: { userId: string; bookId: string; returnedAt: null; dueAt: { gt: Date } };
    }) =>
      this.loans.find(
        (l) =>
          l.userId === where.userId &&
          l.bookId === where.bookId &&
          l.returnedAt === null &&
          l.dueAt > where.dueAt.gt,
      ) ?? null,
    findUnique: async ({ where }: { where: { id: string } }) =>
      this.loans.find((l) => l.id === where.id) ?? null,
    findMany: async ({ where }: { where: { userId: string } }) => {
      const now = new Date();
      return this.loans
        .filter((l) => l.userId === where.userId && l.returnedAt === null && l.dueAt > now)
        .map((l) => ({
          ...l,
          book: this.hydrateBookInclude(this.books.find((b) => b.id === l.bookId)!, {
            authors: true,
          }),
        }));
    },
    count: async ({
      where,
    }: {
      where: { bookId: string; returnedAt: null; dueAt: { gt: Date } };
    }) =>
      this.loans.filter(
        (l) =>
          l.bookId === where.bookId &&
          l.returnedAt === null &&
          l.dueAt > where.dueAt.gt,
      ).length,
    create: async ({ data }: { data: { userId: string; bookId: string; dueAt: Date } }) => {
      const now = new Date();
      const row: Loan = {
        id: randomUUID(),
        userId: data.userId,
        bookId: data.bookId,
        borrowedAt: now,
        dueAt: data.dueAt,
        returnedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      this.loans.push(row);
      return { ...row };
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Loan> }) => {
      const l = this.loans.find((x) => x.id === where.id)!;
      Object.assign(l, data, { updatedAt: new Date() });
      return { ...l };
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { dueAt: { lte: Date } };
      data: Partial<Loan>;
    }) => {
      let count = 0;
      for (const l of this.loans) {
        if (l.returnedAt === null && l.dueAt <= where.dueAt.lte) {
          Object.assign(l, data);
          count++;
        }
      }
      return { count };
    },
    deleteMany: async ({ where }: { where: { bookId: string } }) => {
      this.loans = this.loans.filter((l) => l.bookId !== where.bookId);
    },
  };

  readAccessLog = {
    create: async ({ data }: { data: { userId: string; bookId: string } }) => {
      const row = {
        id: randomUUID(),
        userId: data.userId,
        bookId: data.bookId,
        createdAt: new Date(),
      };
      this.readAccessLogs.push(row);
      return row;
    },
    deleteMany: async ({ where }: { where: { bookId: string } }) => {
      this.readAccessLogs = this.readAccessLogs.filter((r) => r.bookId !== where.bookId);
    },
  };

  auditLog = {
    create: async ({ data }: { data: Partial<AuditLog> }) => {
      const row: AuditLog = {
        id: randomUUID(),
        actorId: data.actorId ?? null,
        action: data.action!,
        entityType: data.entityType!,
        entityId: data.entityId!,
        before: (data.before as AuditLog['before']) ?? null,
        after: (data.after as AuditLog['after']) ?? null,
        ip: data.ip ?? null,
        createdAt: new Date(),
      };
      this.auditLogs.push(row);
      return { ...row };
    },
    findMany: async ({
      where,
      take,
    }: {
      where?: { actorId?: string; action?: string; entityType?: string };
      take?: number;
    } = {}) => {
      const sorted = this.auditLogs
        .filter((l) => {
          if (where?.actorId && l.actorId !== where.actorId) return false;
          if (where?.action && !l.action.includes(where.action)) return false;
          if (where?.entityType && l.entityType !== where.entityType) return false;
          return true;
        })
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return sorted.slice(0, take ?? 20).map((row) => {
        const actor = row.actorId ? this.users.find((u) => u.id === row.actorId) ?? null : null;
        return {
          ...row,
          actor: actor
            ? { id: actor.id, email: actor.email, displayName: actor.displayName }
            : null,
        };
      });
    },
  };

  async $transaction<T>(arg: ((tx: this) => Promise<T>) | Array<Promise<unknown>>): Promise<T> {
    if (Array.isArray(arg)) {
      return (await Promise.all(arg)) as unknown as T;
    }
    const prev = this.txMutex;
    let release!: () => void;
    this.txMutex = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    try {
      return await arg(this);
    } finally {
      release();
    }
  }

  async $queryRaw(queryOrStrings: unknown, ...values: unknown[]) {
    let sqlText = '';
    let params: unknown[] = values;
    if (Array.isArray(queryOrStrings)) {
      sqlText = queryOrStrings.join(' ');
    } else if (queryOrStrings && typeof queryOrStrings === 'object') {
      const obj = queryOrStrings as { strings?: string[]; values?: unknown[] };
      sqlText = (obj.strings ?? []).join(' ');
      params = obj.values ?? [];
    }

    if (sqlText.includes('SELECT 1')) {
      return [{ '?column?': 1 }];
    }

    if (sqlText.includes('FOR UPDATE')) {
      const bookId = params[0] as string;
      const b = this.books.find((x) => x.id === bookId);
      if (!b) return [];
      return [
        {
          id: b.id,
          access_type: b.accessType,
          copies_total: b.copiesTotal,
          status: b.status,
          deleted_at: b.deletedAt,
        },
      ];
    }

    if (sqlText.includes('readsThisWeek')) {
      return this.books
        .filter((b) => b.deletedAt === null && b.status === BookStatus.published)
        .slice(0, 5)
        .map((b) => ({
          id: b.id,
          title: b.title,
          coverKey: b.coverKey,
          readsThisWeek: this.readAccessLogs.filter((r) => r.bookId === b.id).length,
        }));
    }

    return [];
  }
}
