import { Injectable } from '@nestjs/common';
import { BookAccessType, BookFormat, BookStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

const ADMIN_BOOK_INCLUDE = {
  authors: {
    include: { author: true },
    orderBy: { position: 'asc' as const },
  },
  categories: {
    include: { category: true },
  },
};

export type AdminBookRow = Prisma.BookGetPayload<{ include: typeof ADMIN_BOOK_INCLUDE }>;

@Injectable()
export class AdminRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findBookById(id: string, includeDeleted = false): Promise<AdminBookRow | null> {
    return this.prisma.book.findFirst({
      where: {
        id,
        ...(includeDeleted ? {} : { deletedAt: null }),
      },
      include: ADMIN_BOOK_INCLUDE,
    });
  }

  async findBookByIsbn(isbn: string, excludeId?: string) {
    return this.prisma.book.findFirst({
      where: {
        isbn,
        deletedAt: null,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
      select: { id: true, title: true, isbn: true },
    });
  }

  async findDuplicateTitleAuthor(title: string, authorName?: string, excludeId?: string) {
    return this.prisma.book.findFirst({
      where: {
        title: { equals: title.trim(), mode: 'insensitive' },
        deletedAt: null,
        ...(excludeId ? { id: { not: excludeId } } : {}),
        ...(authorName
          ? {
              authors: {
                some: {
                  author: { name: { equals: authorName.trim(), mode: 'insensitive' } },
                },
              },
            }
          : {}),
      },
      select: { id: true, title: true, isbn: true },
    });
  }

  async listBooks(params: {
    q?: string;
    status?: BookStatus;
    categoryId?: string;
    format?: BookFormat;
    sort: 'newest' | 'updated' | 'title';
    limit: number;
    cursorId?: string;
    cursorValue?: string;
  }): Promise<AdminBookRow[]> {
    const andConditions: Prisma.BookWhereInput[] = [{ deletedAt: null }];

    if (params.q?.trim()) {
      const q = params.q.trim();
      andConditions.push({
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { isbn: { contains: q.replace(/[-\s]/g, ''), mode: 'insensitive' } },
          { authors: { some: { author: { name: { contains: q, mode: 'insensitive' } } } } },
        ],
      });
    }

    if (params.status) andConditions.push({ status: params.status });
    if (params.format) andConditions.push({ format: params.format });
    if (params.categoryId) {
      andConditions.push({ categories: { some: { categoryId: params.categoryId } } });
    }

    if (params.cursorId && params.cursorValue) {
      if (params.sort === 'title') {
        andConditions.push({
          OR: [
            { title: { gt: params.cursorValue } },
            { title: params.cursorValue, id: { gt: params.cursorId } },
          ],
        });
      } else if (params.sort === 'updated') {
        const dt = new Date(params.cursorValue);
        andConditions.push({
          OR: [{ updatedAt: { lt: dt } }, { updatedAt: dt, id: { lt: params.cursorId } }],
        });
      } else {
        const dt = new Date(params.cursorValue);
        andConditions.push({
          OR: [{ createdAt: { lt: dt } }, { createdAt: dt, id: { lt: params.cursorId } }],
        });
      }
    }

    const orderBy: Prisma.BookOrderByWithRelationInput[] =
      params.sort === 'title'
        ? [{ title: 'asc' }, { id: 'asc' }]
        : params.sort === 'updated'
          ? [{ updatedAt: 'desc' }, { id: 'desc' }]
          : [{ createdAt: 'desc' }, { id: 'desc' }];

    return this.prisma.book.findMany({
      where: { AND: andConditions },
      orderBy,
      take: params.limit + 1,
      include: ADMIN_BOOK_INCLUDE,
    });
  }

  async listTrash(params: { limit: number; cursorDeletedAt?: Date; cursorId?: string }) {
    const where: Prisma.BookWhereInput = {
      deletedAt: { not: null },
      // Exclude already hard-purged tombstones that only remain for shelf history
      OR: [
        { fileKey: { not: null } },
        { coverKey: { not: null } },
        { deletedAt: { gt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) } },
      ],
    };

    if (params.cursorDeletedAt && params.cursorId) {
      where.AND = [
        {
          OR: [
            { deletedAt: { lt: params.cursorDeletedAt } },
            { deletedAt: params.cursorDeletedAt, id: { lt: params.cursorId } },
          ],
        },
      ];
    }

    return this.prisma.book.findMany({
      where,
      orderBy: [{ deletedAt: 'desc' }, { id: 'desc' }],
      take: params.limit + 1,
      include: ADMIN_BOOK_INCLUDE,
    });
  }

  async createBook(data: {
    title: string;
    subtitle?: string | null;
    description?: string | null;
    isbn?: string | null;
    publisher?: string | null;
    publishedYear?: number | null;
    language: string;
    pageCount?: number | null;
    format: BookFormat;
    accessType: BookAccessType;
    copiesTotal: number;
    createdById: string;
    authorIds: string[];
    categoryIds: string[];
  }): Promise<AdminBookRow> {
    return this.prisma.book.create({
      data: {
        title: data.title.trim(),
        subtitle: data.subtitle?.trim() || null,
        description: data.description?.trim() || null,
        isbn: data.isbn,
        publisher: data.publisher?.trim() || null,
        publishedYear: data.publishedYear ?? null,
        language: data.language,
        pageCount: data.pageCount ?? null,
        format: data.format,
        accessType: data.accessType,
        copiesTotal: data.copiesTotal,
        status: BookStatus.draft,
        createdById: data.createdById,
        authors: {
          create: data.authorIds.map((authorId, index) => ({
            authorId,
            position: index,
          })),
        },
        categories: {
          create: data.categoryIds.map((categoryId) => ({ categoryId })),
        },
      },
      include: ADMIN_BOOK_INCLUDE,
    });
  }

  async updateBook(
    id: string,
    data: Prisma.BookUpdateInput,
    authorIds?: string[],
    categoryIds?: string[],
  ): Promise<AdminBookRow> {
    return this.prisma.$transaction(async (tx) => {
      if (authorIds !== undefined) {
        await tx.bookAuthor.deleteMany({ where: { bookId: id } });
        if (authorIds.length > 0) {
          await tx.bookAuthor.createMany({
            data: authorIds.map((authorId, idx) => ({
              bookId: id,
              authorId,
              position: idx,
            })),
          });
        }
      }

      if (categoryIds !== undefined) {
        await tx.bookCategory.deleteMany({ where: { bookId: id } });
        if (categoryIds.length > 0) {
          await tx.bookCategory.createMany({
            data: categoryIds.map((categoryId) => ({
              bookId: id,
              categoryId,
            })),
          });
        }
      }

      return tx.book.update({
        where: { id },
        data,
        include: ADMIN_BOOK_INCLUDE,
      });
    });
  }

  async updateBookCoverKey(id: string, coverKey: string): Promise<AdminBookRow> {
    return this.prisma.book.update({
      where: { id },
      data: { coverKey },
      include: ADMIN_BOOK_INCLUDE,
    });
  }

  async getDashboardStats() {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [
      totalBooks,
      publishedBooks,
      draftBooks,
      trashedBooks,
      totalMembers,
      newMembersThisWeek,
      topBooksRaw,
    ] = await Promise.all([
      this.prisma.book.count({ where: { deletedAt: null } }),
      this.prisma.book.count({ where: { deletedAt: null, status: BookStatus.published } }),
      this.prisma.book.count({ where: { deletedAt: null, status: BookStatus.draft } }),
      this.prisma.book.count({ where: { deletedAt: { not: null } } }),
      this.prisma.user.count(),
      this.prisma.user.count({ where: { createdAt: { gte: sevenDaysAgo } } }),
      this.prisma.$queryRaw<
        Array<{ id: string; title: string; readsThisWeek: number; coverKey: string | null }>
      >`
        SELECT
          b.id::text AS "id",
          b.title AS "title",
          b.cover_key AS "coverKey",
          COUNT(ral.id)::int AS "readsThisWeek"
        FROM books b
        LEFT JOIN read_access_logs ral
          ON ral.book_id = b.id AND ral.created_at >= ${sevenDaysAgo}
        WHERE b.deleted_at IS NULL AND b.status = 'published'::book_status
        GROUP BY b.id, b.title, b.cover_key, b.read_count
        ORDER BY "readsThisWeek" DESC, b.read_count DESC
        LIMIT 5
      `,
    ]);

    return {
      totalBooks,
      publishedBooks,
      draftBooks,
      trashedBooks,
      totalMembers,
      newMembersThisWeek,
      topBooksRaw,
    };
  }
}
