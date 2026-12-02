import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { BookAccessType, BookFormat, BookStatus, FileStatus } from '@prisma/client';
import { decodeCursor, encodeCursor } from '../../common/dto/pagination.dto';
import { AuditService } from '../audit/audit.module';
import { AuthService } from '../auth/auth.service';
import { AuthorsService } from '../authors/authors.module';
import { CategoriesService } from '../categories/categories.module';
import { FilesService } from '../files/files.service';
import { StorageService } from '../files/storage.service';
import { ReviewsService } from '../reviews/reviews.module';
import { UsersService } from '../users/users.service';
import {
  AdminAuditLogsQueryDto,
  AdminListBooksQueryDto,
  AdminListUsersQueryDto,
  BulkBooksActionDto,
  CheckDuplicateBookQueryDto,
  ConfirmBookFileDto,
  CreateAdminBookDto,
  CreateAuthorAdminDto,
  CreateCategoryDto,
  ModerateReviewDto,
  PresignBookFileDto,
  UpdateAdminBookDto,
  UpdateCategoryDto,
  UpdateUserRoleDto,
  UpdateUserStatusDto,
} from './admin.dto';
import { AdminBookRow, AdminRepository } from './admin.repository';

function normalizeIsbn(isbn?: string | null): string | null {
  if (!isbn) return null;
  const cleaned = isbn.replace(/[-\s]/g, '').toUpperCase();
  return cleaned.length > 0 ? cleaned : null;
}

@Injectable()
export class AdminService {
  constructor(
    private readonly adminRepo: AdminRepository,
    private readonly auditService: AuditService,
    private readonly authorsService: AuthorsService,
    private readonly categoriesService: CategoriesService,
    private readonly filesService: FilesService,
    private readonly storage: StorageService,
    private readonly usersService: UsersService,
    private readonly authService: AuthService,
    private readonly reviewsService: ReviewsService,
  ) {}

  /**
   * Formats book for admin responses — NEVER exposes raw fileKey or coverKey.
   */
  private toAdminBookDto(book: AdminBookRow) {
    const daysLeft = book.deletedAt
      ? Math.max(
          0,
          Math.ceil(
            (book.deletedAt.getTime() + 30 * 24 * 60 * 60 * 1000 - Date.now()) /
              (24 * 60 * 60 * 1000),
          ),
        )
      : null;

    return {
      id: book.id,
      title: book.title,
      subtitle: book.subtitle,
      description: book.description,
      isbn: book.isbn,
      publisher: book.publisher,
      publishedYear: book.publishedYear,
      language: book.language,
      pageCount: book.pageCount,
      format: book.format,
      accessType: book.accessType,
      copiesTotal: book.copiesTotal,
      status: book.status,
      fileStatus: book.fileStatus,
      fileError: book.fileError,
      hasFile: Boolean(book.fileKey),
      fileSize: book.fileSize !== null ? Number(book.fileSize) : null,
      coverUrls: this.storage.buildCoverUrls(book.coverKey),
      avgRating: Number(book.avgRating.toFixed(2)),
      ratingCount: book.ratingCount,
      readCount: book.readCount,
      authors: book.authors.map((ba) => ({
        id: ba.author.id,
        name: ba.author.name,
      })),
      categories: book.categories.map((bc) => ({
        id: bc.category.id,
        name: bc.category.name,
        slug: bc.category.slug,
      })),
      deletedAt: book.deletedAt ? book.deletedAt.toISOString() : null,
      daysLeftInTrash: daysLeft,
      createdAt: book.createdAt.toISOString(),
      updatedAt: book.updatedAt.toISOString(),
    };
  }

  private async resolveAuthorIds(authorIds?: string[], authorNames?: string[]): Promise<string[]> {
    const ids = new Set<string>(authorIds ?? []);
    if (authorNames?.length) {
      for (const rawName of authorNames) {
        if (!rawName.trim()) continue;
        const author = await this.authorsService.findOrCreateByName(rawName);
        ids.add(author.id);
      }
    }
    return Array.from(ids);
  }

  private assertReadyForPublish(book: AdminBookRow): void {
    const missing: string[] = [];
    if (!book.title?.trim()) missing.push('title');
    if (book.authors.length === 0) missing.push('at least one author');
    if (book.categories.length === 0) missing.push('at least one category');
    if (book.fileStatus !== FileStatus.ready || !book.fileKey) {
      missing.push('a verified ready book file');
    }

    if (missing.length > 0) {
      throw new UnprocessableEntityException({
        code: 'BOOK_NOT_READY_FOR_PUBLISH',
        message: `Cannot publish "${book.title}" until it has ${missing.join(', ')}.`,
        details: { missing },
      });
    }
  }

  async getDashboardStats() {
    const [raw, recentAudit] = await Promise.all([
      this.adminRepo.getDashboardStats(),
      this.auditService.list({ limit: 8 }),
    ]);

    return {
      books: {
        total: raw.totalBooks,
        published: raw.publishedBooks,
        draft: raw.draftBooks,
        trashed: raw.trashedBooks,
      },
      members: {
        total: raw.totalMembers,
        newThisWeek: raw.newMembersThisWeek,
      },
      topBooksThisWeek: raw.topBooksRaw.map((b) => ({
        id: b.id,
        title: b.title,
        readsThisWeek: b.readsThisWeek,
        coverUrls: this.storage.buildCoverUrls(b.coverKey),
      })),
      recentActivity: recentAudit.data,
    };
  }

  async checkDuplicateBook(query: CheckDuplicateBookQueryDto) {
    const warnings: Array<{ type: 'isbn' | 'title_author'; bookId: string; title: string }> = [];
    const normalizedIsbn = normalizeIsbn(query.isbn);

    if (normalizedIsbn) {
      const isbnDup = await this.adminRepo.findBookByIsbn(normalizedIsbn, query.excludeId);
      if (isbnDup) {
        warnings.push({ type: 'isbn', bookId: isbnDup.id, title: isbnDup.title });
      }
    }

    if (query.title?.trim()) {
      const titleDup = await this.adminRepo.findDuplicateTitleAuthor(
        query.title,
        query.authorName,
        query.excludeId,
      );
      if (titleDup && !warnings.some((w) => w.bookId === titleDup.id)) {
        warnings.push({ type: 'title_author', bookId: titleDup.id, title: titleDup.title });
      }
    }

    return { hasDuplicates: warnings.length > 0, warnings };
  }

  async listBooks(query: AdminListBooksQueryDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);
    const sort = query.sort ?? 'newest';
    const decoded = decodeCursor<{ value: string; id: string }>(query.cursor);

    const rows = await this.adminRepo.listBooks({
      q: query.q,
      status: query.status,
      categoryId: query.categoryId,
      format: query.format,
      sort,
      limit,
      cursorId: decoded?.id,
      cursorValue: decoded?.value,
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const last = items[items.length - 1];

    let nextCursor: string | null = null;
    if (hasMore && last) {
      const value =
        sort === 'title'
          ? last.title
          : sort === 'updated'
            ? last.updatedAt.toISOString()
            : last.createdAt.toISOString();
      nextCursor = encodeCursor({ value, id: last.id });
    }

    return {
      data: items.map((b) => this.toAdminBookDto(b)),
      meta: { nextCursor },
    };
  }

  async getBook(id: string) {
    const book = await this.adminRepo.findBookById(id, true);
    if (!book) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }
    return this.toAdminBookDto(book);
  }

  async createBook(actorId: string, ip: string, dto: CreateAdminBookDto) {
    const normalizedIsbn = normalizeIsbn(dto.isbn);
    if (normalizedIsbn) {
      const existingIsbn = await this.adminRepo.findBookByIsbn(normalizedIsbn);
      if (existingIsbn) {
        throw new ConflictException({
          code: 'DUPLICATE_ISBN',
          message: `ISBN ${normalizedIsbn} is already assigned to "${existingIsbn.title}"`,
        });
      }
    }

    const resolvedAuthorIds = await this.resolveAuthorIds(dto.authorIds, dto.authorNames);
    const created = await this.adminRepo.createBook({
      title: dto.title,
      subtitle: dto.subtitle,
      description: dto.description,
      isbn: normalizedIsbn,
      publisher: dto.publisher,
      publishedYear: dto.publishedYear,
      language: dto.language ?? 'en',
      pageCount: dto.pageCount,
      format: dto.format ?? BookFormat.epub,
      accessType: dto.accessType ?? BookAccessType.open,
      copiesTotal: dto.copiesTotal ?? 1,
      createdById: actorId,
      authorIds: resolvedAuthorIds,
      categoryIds: Array.from(new Set(dto.categoryIds ?? [])),
    });

    const formatted = this.toAdminBookDto(created);
    await this.auditService.record({
      actorId,
      action: 'book.create',
      entityType: 'book',
      entityId: created.id,
      before: null,
      after: formatted,
      ip,
    });

    return formatted;
  }

  async updateBook(actorId: string, ip: string, bookId: string, dto: UpdateAdminBookDto) {
    const existing = await this.adminRepo.findBookById(bookId);
    if (!existing) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }

    let normalizedIsbn: string | null | undefined = undefined;
    if (dto.isbn !== undefined) {
      normalizedIsbn = normalizeIsbn(dto.isbn);
      if (normalizedIsbn) {
        const dup = await this.adminRepo.findBookByIsbn(normalizedIsbn, bookId);
        if (dup) {
          throw new ConflictException({
            code: 'DUPLICATE_ISBN',
            message: `ISBN ${normalizedIsbn} is already assigned to "${dup.title}"`,
          });
        }
      }
    }

    const shouldUpdateAuthors = dto.authorIds !== undefined || dto.authorNames !== undefined;
    const resolvedAuthorIds = shouldUpdateAuthors
      ? await this.resolveAuthorIds(dto.authorIds, dto.authorNames)
      : undefined;

    const beforeDto = this.toAdminBookDto(existing);
    const updated = await this.adminRepo.updateBook(
      bookId,
      {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.subtitle !== undefined ? { subtitle: dto.subtitle?.trim() || null } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(normalizedIsbn !== undefined ? { isbn: normalizedIsbn } : {}),
        ...(dto.publisher !== undefined ? { publisher: dto.publisher?.trim() || null } : {}),
        ...(dto.publishedYear !== undefined ? { publishedYear: dto.publishedYear } : {}),
        ...(dto.language !== undefined ? { language: dto.language } : {}),
        ...(dto.pageCount !== undefined ? { pageCount: dto.pageCount } : {}),
        ...(dto.format !== undefined ? { format: dto.format } : {}),
        ...(dto.accessType !== undefined ? { accessType: dto.accessType } : {}),
        ...(dto.copiesTotal !== undefined ? { copiesTotal: dto.copiesTotal } : {}),
      },
      resolvedAuthorIds,
      dto.categoryIds ? Array.from(new Set(dto.categoryIds)) : undefined,
    );

    const afterDto = this.toAdminBookDto(updated);
    await this.auditService.record({
      actorId,
      action: 'book.update',
      entityType: 'book',
      entityId: bookId,
      before: beforeDto,
      after: afterDto,
      ip,
    });

    return afterDto;
  }

  async publishBook(actorId: string, ip: string, bookId: string) {
    const existing = await this.adminRepo.findBookById(bookId);
    if (!existing) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }

    this.assertReadyForPublish(existing);

    const beforeDto = this.toAdminBookDto(existing);
    const updated = await this.adminRepo.updateBook(bookId, { status: BookStatus.published });
    const afterDto = this.toAdminBookDto(updated);

    await this.auditService.record({
      actorId,
      action: 'book.publish',
      entityType: 'book',
      entityId: bookId,
      before: beforeDto,
      after: afterDto,
      ip,
    });

    return afterDto;
  }

  async unpublishBook(actorId: string, ip: string, bookId: string) {
    const existing = await this.adminRepo.findBookById(bookId);
    if (!existing) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }

    const beforeDto = this.toAdminBookDto(existing);
    const updated = await this.adminRepo.updateBook(bookId, { status: BookStatus.draft });
    const afterDto = this.toAdminBookDto(updated);

    await this.auditService.record({
      actorId,
      action: 'book.unpublish',
      entityType: 'book',
      entityId: bookId,
      before: beforeDto,
      after: afterDto,
      ip,
    });

    return afterDto;
  }

  async softDeleteBook(actorId: string, ip: string, bookId: string) {
    const existing = await this.adminRepo.findBookById(bookId);
    if (!existing) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }

    const beforeDto = this.toAdminBookDto(existing);
    const updated = await this.adminRepo.updateBook(bookId, {
      deletedAt: new Date(),
      status: BookStatus.draft,
    });
    const afterDto = this.toAdminBookDto(updated);

    await this.auditService.record({
      actorId,
      action: 'book.soft_delete',
      entityType: 'book',
      entityId: bookId,
      before: beforeDto,
      after: afterDto,
      ip,
    });

    return afterDto;
  }

  async bulkAction(actorId: string, ip: string, dto: BulkBooksActionDto) {
    if (dto.action === 'change_category' && !dto.categoryId) {
      throw new BadRequestException({
        code: 'CATEGORY_REQUIRED',
        message: 'categoryId is required for change_category bulk action',
      });
    }

    const results: Array<{ bookId: string; success: boolean; error?: string }> = [];

    for (const bookId of dto.bookIds) {
      try {
        if (dto.action === 'publish') {
          await this.publishBook(actorId, ip, bookId);
        } else if (dto.action === 'unpublish') {
          await this.unpublishBook(actorId, ip, bookId);
        } else if (dto.action === 'delete') {
          await this.softDeleteBook(actorId, ip, bookId);
        } else if (dto.action === 'change_category' && dto.categoryId) {
          await this.updateBook(actorId, ip, bookId, { categoryIds: [dto.categoryId] });
        }
        results.push({ bookId, success: true });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Operation failed';
        results.push({ bookId, success: false, error: message });
      }
    }

    return { results };
  }

  async listTrash(limit?: number, cursor?: string) {
    const safeLimit = Math.min(Math.max(limit ?? 20, 1), 50);
    const decoded = decodeCursor<{ deletedAt: string; id: string }>(cursor);

    const rows = await this.adminRepo.listTrash({
      limit: safeLimit,
      cursorDeletedAt: decoded?.deletedAt ? new Date(decoded.deletedAt) : undefined,
      cursorId: decoded?.id,
    });

    const hasMore = rows.length > safeLimit;
    const items = hasMore ? rows.slice(0, safeLimit) : rows;
    const last = items[items.length - 1];

    return {
      data: items.map((b) => this.toAdminBookDto(b)),
      meta: {
        nextCursor:
          hasMore && last?.deletedAt
            ? encodeCursor({ deletedAt: last.deletedAt.toISOString(), id: last.id })
            : null,
      },
    };
  }

  async restoreBook(actorId: string, ip: string, bookId: string) {
    const existing = await this.adminRepo.findBookById(bookId, true);
    if (!existing || !existing.deletedAt) {
      throw new NotFoundException({
        code: 'TRASHED_BOOK_NOT_FOUND',
        message: 'Book is not in Trash',
      });
    }

    const beforeDto = this.toAdminBookDto(existing);
    const updated = await this.adminRepo.updateBook(bookId, {
      deletedAt: null,
      status: BookStatus.draft,
    });
    const afterDto = this.toAdminBookDto(updated);

    await this.auditService.record({
      actorId,
      action: 'book.restore',
      entityType: 'book',
      entityId: bookId,
      before: beforeDto,
      after: afterDto,
      ip,
    });

    return afterDto;
  }

  async purgeBookNow(actorId: string, ip: string, bookId: string) {
    const existing = await this.adminRepo.findBookById(bookId, true);
    if (!existing || !existing.deletedAt) {
      throw new BadRequestException({
        code: 'PURGE_REQUIRES_TRASH',
        message: 'Only books in Trash can be permanently purged',
      });
    }

    const beforeDto = this.toAdminBookDto(existing);
    await this.filesService.purgeBookAssetsNow(bookId, existing.fileKey, existing.coverKey);

    await this.auditService.record({
      actorId,
      action: 'book.purge',
      entityType: 'book',
      entityId: bookId,
      before: beforeDto,
      after: null,
      ip,
    });

    return { purged: true, id: bookId };
  }

  async presignBookUpload(actorId: string, ip: string, bookId: string, dto: PresignBookFileDto) {
    const book = await this.adminRepo.findBookById(bookId);
    if (!book) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }

    const res = await this.filesService.createAdminPresignedUpload({
      bookId,
      extension: dto.extension,
      contentType: dto.contentType,
      sizeBytes: dto.sizeBytes,
    });

    await this.auditService.record({
      actorId,
      action: 'book.file.presign',
      entityType: 'book',
      entityId: bookId,
      before: { fileStatus: book.fileStatus },
      after: { extension: dto.extension, sizeBytes: dto.sizeBytes, fileStatus: 'uploading' },
      ip,
    });

    return res;
  }

  async confirmBookUpload(actorId: string, ip: string, bookId: string, dto: ConfirmBookFileDto) {
    const book = await this.adminRepo.findBookById(bookId);
    if (!book) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }

    const res = await this.filesService.confirmAdminBookUpload(bookId, dto.uploadToken);

    await this.auditService.record({
      actorId,
      action: 'book.file.confirm',
      entityType: 'book',
      entityId: bookId,
      before: { fileStatus: book.fileStatus },
      after: res,
      ip,
    });

    return res;
  }

  async uploadBookCover(actorId: string, ip: string, bookId: string, imageBuffer: Buffer) {
    const book = await this.adminRepo.findBookById(bookId);
    if (!book) {
      throw new NotFoundException({ code: 'BOOK_NOT_FOUND', message: 'Book not found' });
    }

    const coverPrefix = await this.storage.processAndUploadCover(bookId, imageBuffer);
    const updated = await this.adminRepo.updateBookCoverKey(bookId, coverPrefix);
    const afterDto = this.toAdminBookDto(updated);

    await this.auditService.record({
      actorId,
      action: 'book.cover.upload',
      entityType: 'book',
      entityId: bookId,
      before: { coverUrls: this.storage.buildCoverUrls(book.coverKey) },
      after: { coverUrls: afterDto.coverUrls },
      ip,
    });

    return afterDto;
  }

  async createAuthor(actorId: string, ip: string, dto: CreateAuthorAdminDto) {
    const author = await this.authorsService.createAuthor(dto);
    await this.auditService.record({
      actorId,
      action: 'author.create',
      entityType: 'author',
      entityId: author.id,
      before: null,
      after: author,
      ip,
    });
    return author;
  }

  async getCategoriesTree() {
    return this.categoriesService.getAdminTree();
  }

  async createCategory(actorId: string, ip: string, dto: CreateCategoryDto) {
    const created = await this.categoriesService.createForAdmin(dto);
    await this.auditService.record({
      actorId,
      action: 'category.create',
      entityType: 'category',
      entityId: created.id,
      before: null,
      after: created,
      ip,
    });
    return created;
  }

  async updateCategory(actorId: string, ip: string, id: string, dto: UpdateCategoryDto) {
    const { before, after } = await this.categoriesService.updateForAdmin(id, dto);
    await this.auditService.record({
      actorId,
      action: 'category.update',
      entityType: 'category',
      entityId: id,
      before,
      after,
      ip,
    });
    return after;
  }

  async mergeCategory(actorId: string, ip: string, sourceId: string, targetCategoryId: string) {
    const { before, target } = await this.categoriesService.mergeForAdmin(
      sourceId,
      targetCategoryId,
    );
    await this.auditService.record({
      actorId,
      action: 'category.merge',
      entityType: 'category',
      entityId: sourceId,
      before,
      after: { mergedInto: target.id, targetName: target.name },
      ip,
    });
    return { mergedInto: target };
  }

  async deleteCategory(actorId: string, ip: string, id: string, moveToCategoryId?: string) {
    const deleted = await this.categoriesService.deleteForAdmin(id, moveToCategoryId);
    await this.auditService.record({
      actorId,
      action: 'category.delete',
      entityType: 'category',
      entityId: id,
      before: deleted,
      after: moveToCategoryId ? { movedBooksTo: moveToCategoryId } : null,
      ip,
    });
    return { deleted: true };
  }

  async listUsers(query: AdminListUsersQueryDto) {
    return this.usersService.listUsersForAdmin(query);
  }

  async updateUserStatus(
    actorId: string,
    ip: string,
    targetUserId: string,
    dto: UpdateUserStatusDto,
  ) {
    const { before, after } = await this.usersService.setUserStatusByAdmin({
      actorId,
      targetUserId,
      isActive: dto.isActive,
    });

    if (!dto.isActive) {
      await this.authService.revokeAllUserSessions(targetUserId);
    }

    await this.auditService.record({
      actorId,
      action: 'user.status_change',
      entityType: 'user',
      entityId: targetUserId,
      before,
      after,
      ip,
    });

    return after;
  }

  async updateUserRole(actorId: string, ip: string, targetUserId: string, dto: UpdateUserRoleDto) {
    const { before, after } = await this.usersService.setUserRoleByAdmin({
      actorId,
      targetUserId,
      role: dto.role,
    });

    // Revoke existing tokens on role change so new role takes effect immediately
    await this.authService.revokeAllUserSessions(targetUserId);

    await this.auditService.record({
      actorId,
      action: 'user.role_change',
      entityType: 'user',
      entityId: targetUserId,
      before,
      after,
      ip,
    });

    return after;
  }

  async moderateReview(actorId: string, ip: string, reviewId: string, dto: ModerateReviewDto) {
    const { before, after } = await this.reviewsService.setReviewHiddenForAdmin(
      reviewId,
      dto.isHidden,
    );

    await this.auditService.record({
      actorId,
      action: dto.isHidden ? 'review.hide' : 'review.unhide',
      entityType: 'review',
      entityId: reviewId,
      before,
      after,
      ip,
    });

    return {
      id: after.id,
      bookId: after.bookId,
      isHidden: after.isHidden,
    };
  }

  async listAuditLogs(query: AdminAuditLogsQueryDto) {
    return this.auditService.list(query);
  }
}
