import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { BadRequestException, Injectable, Module, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { BookFormat, BookStatus, FileStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppConfigService } from '../../config/config.module';
import { inspectBookBuffer } from './file-inspector';
import { StorageService } from './storage.service';
import { VirusScannerService } from './virus-scanner.service';

export const FILE_PROCESSING_QUEUE = 'file-processing';

const ALLOWED_EXTENSIONS: Record<string, { format: BookFormat; contentTypes: string[] }> = {
  epub: {
    format: BookFormat.epub,
    contentTypes: ['application/epub+zip', 'application/octet-stream'],
  },
  pdf: {
    format: BookFormat.pdf,
    contentTypes: ['application/pdf', 'application/octet-stream'],
  },
};

export interface VerifyBookFileJobData {
  bookId: string;
  objectKey: string;
  expectedFormat: BookFormat;
}

@Injectable()
export class FilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly virusScanner: VirusScannerService,
    private readonly config: AppConfigService,
    @Optional()
    @InjectQueue(FILE_PROCESSING_QUEUE)
    private readonly fileQueue?: Queue<VerifyBookFileJobData>,
  ) {}

  async createAdminPresignedUpload(params: {
    bookId: string;
    extension: string;
    contentType: string;
    sizeBytes: number;
  }) {
    const ext = params.extension.toLowerCase().replace(/^\./, '');
    const spec = ALLOWED_EXTENSIONS[ext];
    if (!spec) {
      throw new BadRequestException({
        code: 'UNSUPPORTED_FILE_TYPE',
        message: 'Only epub and pdf files are currently allowed',
      });
    }

    if (params.sizeBytes <= 0 || params.sizeBytes > this.config.env.MAX_BOOK_UPLOAD_BYTES) {
      throw new BadRequestException({
        code: 'FILE_TOO_LARGE',
        message: `File size must be between 1 byte and ${this.config.env.MAX_BOOK_UPLOAD_BYTES} bytes`,
      });
    }

    const presigned = await this.storage.createPresignedBookUpload({
      bookId: params.bookId,
      extension: ext as 'epub' | 'pdf',
      contentType: params.contentType,
      contentLength: params.sizeBytes,
    });

    await this.prisma.book.update({
      where: { id: params.bookId },
      data: {
        format: spec.format,
        fileStatus: FileStatus.uploading,
        fileError: null,
      },
    });

    return {
      uploadUrl: presigned.uploadUrl,
      uploadToken: Buffer.from(
        JSON.stringify({ objectKey: presigned.objectKey, format: spec.format }),
        'utf8',
      ).toString('base64url'),
      expiresInSeconds: presigned.expiresInSeconds,
    };
  }

  async confirmAdminBookUpload(bookId: string, uploadToken: string) {
    let parsed: { objectKey: string; format: BookFormat };
    try {
      parsed = JSON.parse(Buffer.from(uploadToken, 'base64url').toString('utf8'));
    } catch {
      throw new BadRequestException({
        code: 'INVALID_UPLOAD_TOKEN',
        message: 'Invalid upload confirmation token',
      });
    }

    if (!parsed.objectKey?.startsWith(`books/${bookId}/`)) {
      throw new BadRequestException({
        code: 'TOKEN_BOOK_MISMATCH',
        message: 'Upload token does not belong to this book',
      });
    }

    await this.prisma.book.update({
      where: { id: bookId },
      data: {
        fileStatus: FileStatus.scanning,
        fileError: null,
      },
    });

    if (this.fileQueue && this.config.env.NODE_ENV !== 'test') {
      await this.fileQueue.add(
        'verify-book-file',
        {
          bookId,
          objectKey: parsed.objectKey,
          expectedFormat: parsed.format,
        },
        { attempts: 2, removeOnComplete: 100, removeOnFail: 100 },
      );
      return { status: FileStatus.scanning, queued: true };
    }

    // Synchronous execution fallback for test environments without BullMQ worker
    return this.processUploadedBookFile({
      bookId,
      objectKey: parsed.objectKey,
      expectedFormat: parsed.format,
    });
  }

  async processUploadedBookFile(data: VerifyBookFileJobData): Promise<{
    status: FileStatus;
    warnings: string[];
    error?: string;
  }> {
    const warnings: string[] = [];
    let buffer: Buffer;

    try {
      buffer = await this.storage.getBookFileBuffer(data.objectKey);
    } catch {
      await this.prisma.book.update({
        where: { id: data.bookId },
        data: {
          status: BookStatus.draft,
          fileStatus: FileStatus.failed,
          fileError: 'Uploaded file could not be retrieved from storage',
        },
      });
      return {
        status: FileStatus.failed,
        warnings,
        error: 'Uploaded file could not be retrieved from storage',
      };
    }

    // 1. Virus scan via ClamAV / signature scanner
    const scanResult = await this.virusScanner.scanBuffer(buffer);
    if (!scanResult.clean) {
      await this.storage.deletePrivateBookFile(data.objectKey);
      const errMsg = `Security threat detected (${scanResult.threat ?? 'malware'}); file deleted`;
      await this.prisma.book.update({
        where: { id: data.bookId },
        data: {
          status: BookStatus.draft,
          fileStatus: FileStatus.failed,
          fileError: errMsg,
        },
      });
      return { status: FileStatus.failed, warnings, error: errMsg };
    }

    // 2. Magic byte & internal structure validation (never trusting extension/mime)
    const inspection = inspectBookBuffer(buffer, data.expectedFormat);
    if (!inspection.valid) {
      await this.storage.deletePrivateBookFile(data.objectKey);
      await this.prisma.book.update({
        where: { id: data.bookId },
        data: {
          status: BookStatus.draft,
          fileStatus: FileStatus.failed,
          fileError: inspection.error ?? 'File validation failed',
        },
      });
      return { status: FileStatus.failed, warnings, error: inspection.error };
    }

    // 3. Warn on duplicate SHA-256 checksum
    const duplicate = await this.prisma.book.findFirst({
      where: {
        fileChecksum: inspection.checksumSha256,
        id: { not: data.bookId },
        deletedAt: null,
      },
      select: { id: true, title: true },
    });
    if (duplicate) {
      warnings.push(`Duplicate file checksum matches existing book "${duplicate.title}"`);
    }

    const existingBook = await this.prisma.book.findUnique({
      where: { id: data.bookId },
      select: { fileKey: true, pageCount: true },
    });

    // Clean up previous file if replacing
    if (existingBook?.fileKey && existingBook.fileKey !== data.objectKey) {
      await this.storage.deletePrivateBookFile(existingBook.fileKey);
    }

    await this.prisma.book.update({
      where: { id: data.bookId },
      data: {
        fileKey: data.objectKey,
        fileSize: BigInt(buffer.byteLength),
        fileChecksum: inspection.checksumSha256,
        fileStatus: FileStatus.ready,
        fileError: warnings.length > 0 ? `Warning: ${warnings.join('; ')}` : null,
        pageCount: existingBook?.pageCount ?? inspection.pageCount ?? null,
      },
    });

    return { status: FileStatus.ready, warnings };
  }

  /**
   * Scheduled daily job that hard-purges books soft-deleted > 30 days ago
   * along with their private book files and cover variants, while keeping shelf items intact
   *? Wait: per library-database & book-files-storage:
   * "A scheduled job hard-deletes files and covers after 30 days. Readers then see
   * 'This book is no longer available'; shelf items remain but show that state."
   * Notice that! Clearing fileKey, coverKey, fileSize, fileChecksum and deleting S3 objects
   * (or purging from trash) keeps shelf_items referencing the unavailable book row cleanly!
   */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async purgeExpiredSoftDeletedBookFiles(): Promise<number> {
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const expiredBooks = await this.prisma.book.findMany({
      where: {
        deletedAt: { lte: cutoff },
        OR: [{ fileKey: { not: null } }, { coverKey: { not: null } }],
      },
      select: { id: true, fileKey: true, coverKey: true },
    });

    for (const book of expiredBooks) {
      await this.purgeBookAssetsNow(book.id, book.fileKey, book.coverKey);
    }

    return expiredBooks.length;
  }

  async purgeBookAssetsNow(
    bookId: string,
    fileKey?: string | null,
    coverKey?: string | null,
  ): Promise<void> {
    if (fileKey) {
      await this.storage.deletePrivateBookFile(fileKey);
    }
    if (coverKey) {
      await this.storage.deleteCoverVariants(coverKey);
    }

    // If no shelf items reference this book, we can remove the row completely; otherwise
    // keep the tombstoned book row with cleared storage keys so shelf items show "no longer available".
    const shelfCount = await this.prisma.shelfItem.count({ where: { bookId } });
    if (shelfCount === 0) {
      await this.prisma.$transaction([
        this.prisma.readingProgress.deleteMany({ where: { bookId } }),
        this.prisma.bookmark.deleteMany({ where: { bookId } }),
        this.prisma.highlight.deleteMany({ where: { bookId } }),
        this.prisma.review.deleteMany({ where: { bookId } }),
        this.prisma.loan.deleteMany({ where: { bookId } }),
        this.prisma.readAccessLog.deleteMany({ where: { bookId } }),
        this.prisma.book.delete({ where: { id: bookId } }),
      ]);
    } else {
      await this.prisma.book.update({
        where: { id: bookId },
        data: {
          status: BookStatus.draft,
          fileKey: null,
          coverKey: null,
          fileSize: null,
          fileChecksum: null,
          fileStatus: FileStatus.pending,
        },
      });
    }
  }
}

@Processor(FILE_PROCESSING_QUEUE)
export class FileProcessingWorker extends WorkerHost {
  constructor(private readonly filesService: FilesService) {
    super();
  }

  async process(job: Job<VerifyBookFileJobData>): Promise<unknown> {
    return this.filesService.processUploadedBookFile(job.data);
  }
}
