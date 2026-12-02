import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { AppConfigService } from '../../config/config.module';

export interface CoverUrls {
  sm: string;
  md: string;
  lg: string;
}

@Injectable()
export class StorageService {
  private readonly internalClient: S3Client;
  private readonly presignClient: S3Client;
  private readonly localRootDir: string;

  constructor(private readonly config: AppConfigService) {
    const credentials = {
      accessKeyId: this.config.env.S3_ACCESS_KEY,
      secretAccessKey: this.config.env.S3_SECRET_KEY,
    };

    this.internalClient = new S3Client({
      region: this.config.env.S3_REGION,
      endpoint: this.config.env.S3_ENDPOINT,
      forcePathStyle: this.config.env.S3_FORCE_PATH_STYLE,
      credentials,
    });

    this.presignClient = new S3Client({
      region: this.config.env.S3_REGION,
      endpoint: this.config.env.S3_PUBLIC_ENDPOINT,
      forcePathStyle: this.config.env.S3_FORCE_PATH_STYLE,
      credentials,
    });

    // Writable private storage root for `STORAGE_DRIVER=local` (falls back to os.tmpdir() on read-only serverless FS)
    const candidateDir = resolve(process.cwd(), '.storage');
    try {
      mkdirSync(candidateDir, { recursive: true });
      this.localRootDir = candidateDir;
    } catch {
      const fallbackTmp = join(tmpdir(), 'iwehub-storage');
      mkdirSync(fallbackTmp, { recursive: true });
      this.localRootDir = fallbackTmp;
    }
  }

  private signLocalToken(payload: Record<string, unknown>): string {
    const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', this.config.env.JWT_ACCESS_SECRET)
      .update(data)
      .digest('base64url');
    return `${data}.${sig}`;
  }

  public verifyLocalToken<T = Record<string, unknown>>(token: string): T {
    const parts = token.split('.');
    if (parts.length !== 2) {
      throw new ForbiddenException({ code: 'INVALID_SIGNATURE', message: 'Invalid signed URL' });
    }
    const [data, sig] = parts;
    const expectedSig = createHmac('sha256', this.config.env.JWT_ACCESS_SECRET)
      .update(data)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      throw new ForbiddenException({ code: 'INVALID_SIGNATURE', message: 'Invalid signed URL' });
    }

    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as {
      exp?: number;
    } & T;
    if (!parsed.exp || Date.now() > parsed.exp) {
      throw new ForbiddenException({ code: 'URL_EXPIRED', message: 'Signed URL has expired' });
    }
    return parsed;
  }

  private resolveSafeLocalPath(bucketDir: 'book-files' | 'covers', key: string): string {
    const normalizedKey = key.replace(/^\/+/, '').replace(/\.\./g, '');
    return join(this.localRootDir, bucketDir, normalizedKey);
  }

  async writeSampleGeneratedPdf(
    bookId: string,
    title: string,
    author: string,
    summary: string,
  ): Promise<string> {
    const objectKey = `books/${bookId}/${randomUUID()}.pdf`;
    const cleanText = `${title} — by ${author}. ${summary}`.replace(/[()\\]/g, '');
    const streamContent = `BT /F1 16 Tf 50 740 Td (${title.replace(/[()\\]/g, '')}) Tj 0 -28 Td /F1 12 Tf (By ${author.replace(/[()\\]/g, '')}) Tj 0 -36 Td /F1 10 Tf (${cleanText.slice(0, 110)}) Tj ET`;
    const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${streamContent.length} >> stream
${streamContent}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
trailer << /Size 6 /Root 1 0 R >>
startxref
0
%%EOF`;

    const filePath = this.resolveSafeLocalPath('book-files', objectKey);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, Buffer.from(pdf, 'latin1'));
    return objectKey;
  }

  async saveLocalUploadedBytes(token: string, bodyBuffer: Buffer): Promise<void> {
    const claims = this.verifyLocalToken<{
      purpose: string;
      objectKey: string;
      maxBytes: number;
    }>(token);
    if (claims.purpose !== 'upload') {
      throw new ForbiddenException({ code: 'INVALID_TOKEN_PURPOSE', message: 'Invalid upload URL' });
    }
    if (bodyBuffer.byteLength > claims.maxBytes) {
      throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: 'Upload exceeds size limit' });
    }
    const targetPath = this.resolveSafeLocalPath('book-files', claims.objectKey);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, bodyBuffer);
  }

  readLocalSignedStream(token: string): {
    buffer: Buffer;
    contentType: string;
    contentDisposition: string;
  } {
    const claims = this.verifyLocalToken<{
      purpose: string;
      fileKey: string;
      disposition: 'inline' | 'attachment';
      filename: string;
    }>(token);
    if (claims.purpose !== 'read') {
      throw new ForbiddenException({ code: 'INVALID_TOKEN_PURPOSE', message: 'Invalid read URL' });
    }

    const filePath = this.resolveSafeLocalPath('book-files', claims.fileKey);
    if (!existsSync(filePath)) {
      throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'Book file not found' });
    }

    const contentType = claims.fileKey.endsWith('.pdf')
      ? 'application/pdf'
      : 'application/epub+zip';
    const contentDisposition =
      claims.disposition === 'attachment'
        ? `attachment; filename="${claims.filename}"`
        : 'inline';

    return {
      buffer: readFileSync(filePath),
      contentType,
      contentDisposition,
    };
  }

  readLocalCoverVariant(bookId: string, sizeFile: string): Buffer {
    if (!['200.webp', '400.webp', '800.webp'].includes(sizeFile)) {
      throw new NotFoundException({ code: 'COVER_NOT_FOUND', message: 'Cover variant not found' });
    }
    const filePath = this.resolveSafeLocalPath('covers', `covers/${bookId}/${sizeFile}`);
    if (!existsSync(filePath)) {
      throw new NotFoundException({ code: 'COVER_NOT_FOUND', message: 'Cover not found' });
    }
    return readFileSync(filePath);
  }

  /**
   * Generates a 5-minute presigned PUT URL for admin direct upload.
   * Never uses the client's original filename in the storage key.
   */
  async createPresignedBookUpload(params: {
    bookId: string;
    extension: 'epub' | 'pdf' | 'mp3' | 'm4b';
    contentType: string;
    contentLength: number;
  }): Promise<{ uploadUrl: string; objectKey: string; expiresInSeconds: number }> {
    const objectKey = `books/${params.bookId}/${randomUUID()}.${params.extension}`;
    const expiresInSeconds = 300;

    if (this.config.env.STORAGE_DRIVER === 'local') {
      const token = this.signLocalToken({
        purpose: 'upload',
        objectKey,
        maxBytes: params.contentLength,
        exp: Date.now() + expiresInSeconds * 1000,
      });
      const base = this.config.env.PUBLIC_API_BASE_URL.replace(/\/+$/, '');
      return {
        uploadUrl: `${base}/files/upload?token=${encodeURIComponent(token)}`,
        objectKey,
        expiresInSeconds,
      };
    }

    const command = new PutObjectCommand({
      Bucket: this.config.env.S3_FILES_BUCKET,
      Key: objectKey,
      ContentType: params.contentType,
      ContentLength: params.contentLength,
    });

    const uploadUrl = await getSignedUrl(this.presignClient, command, {
      expiresIn: expiresInSeconds,
    });

    return { uploadUrl, objectKey, expiresInSeconds };
  }

  /**
   * Generates a short-lived signed GET URL (5-15 min) for authenticated reading or downloading.
   */
  async createSignedReadUrl(params: {
    fileKey: string;
    disposition: 'inline' | 'attachment';
    downloadFilename?: string;
  }): Promise<{ url: string; expiresAt: string }> {
    const ttl = this.config.env.READ_URL_TTL_SECONDS;
    const safeFilename =
      (params.downloadFilename ?? 'book').replace(/[^a-zA-Z0-9._ -]/g, '').trim() || 'book';
    const expiresAtMs = Date.now() + ttl * 1000;

    if (this.config.env.STORAGE_DRIVER === 'local') {
      const token = this.signLocalToken({
        purpose: 'read',
        fileKey: params.fileKey,
        disposition: params.disposition,
        filename: safeFilename,
        exp: expiresAtMs,
      });
      const base = this.config.env.PUBLIC_API_BASE_URL.replace(/\/+$/, '');
      return {
        url: `${base}/files/stream?token=${encodeURIComponent(token)}`,
        expiresAt: new Date(expiresAtMs).toISOString(),
      };
    }

    const contentDisposition =
      params.disposition === 'attachment'
        ? `attachment; filename="${safeFilename}"`
        : 'inline';

    const command = new GetObjectCommand({
      Bucket: this.config.env.S3_FILES_BUCKET,
      Key: params.fileKey,
      ResponseContentDisposition: contentDisposition,
    });

    const url = await getSignedUrl(this.presignClient, command, {
      expiresIn: ttl,
    });

    return {
      url,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async getBookFileBuffer(fileKey: string): Promise<Buffer> {
    if (this.config.env.STORAGE_DRIVER === 'local') {
      const filePath = this.resolveSafeLocalPath('book-files', fileKey);
      if (!existsSync(filePath)) {
        throw new Error('Local book file not found');
      }
      return readFileSync(filePath);
    }

    const res = await this.internalClient.send(
      new GetObjectCommand({
        Bucket: this.config.env.S3_FILES_BUCKET,
        Key: fileKey,
      }),
    );

    if (!res.Body) {
      throw new Error('Empty S3 object body');
    }

    const chunks: Buffer[] = [];
    for await (const chunk of res.Body as Readable) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  async headBookFile(fileKey: string): Promise<{ size: number }> {
    if (this.config.env.STORAGE_DRIVER === 'local') {
      const filePath = this.resolveSafeLocalPath('book-files', fileKey);
      return { size: existsSync(filePath) ? statSync(filePath).size : 0 };
    }
    const res = await this.internalClient.send(
      new HeadObjectCommand({
        Bucket: this.config.env.S3_FILES_BUCKET,
        Key: fileKey,
      }),
    );
    return { size: res.ContentLength ?? 0 };
  }

  async deletePrivateBookFile(fileKey: string): Promise<void> {
    if (this.config.env.STORAGE_DRIVER === 'local') {
      const filePath = this.resolveSafeLocalPath('book-files', fileKey);
      rmSync(filePath, { force: true });
      return;
    }
    await this.internalClient
      .send(
        new DeleteObjectCommand({
          Bucket: this.config.env.S3_FILES_BUCKET,
          Key: fileKey,
        }),
      )
      .catch(() => undefined);
  }

  /**
   * Validates image magic bytes via sharp, strips EXIF/metadata, and writes
   * 200, 400, and 800 px WebP cover variants. Never stores or serves the original upload.
   */
  async processAndUploadCover(bookId: string, rawBuffer: Buffer): Promise<string> {
    if (rawBuffer.byteLength > this.config.env.MAX_COVER_UPLOAD_BYTES) {
      throw new BadRequestException({
        code: 'COVER_TOO_LARGE',
        message: 'Cover image exceeds the 5 MB limit',
      });
    }

    let metadata: sharp.Metadata;
    try {
      metadata = await sharp(rawBuffer).metadata();
    } catch {
      throw new BadRequestException({
        code: 'INVALID_IMAGE',
        message: 'Uploaded file is not a valid image',
      });
    }

    if (!metadata.format || !['jpeg', 'png', 'webp'].includes(metadata.format)) {
      throw new BadRequestException({
        code: 'UNSUPPORTED_COVER_FORMAT',
        message: 'Cover must be a JPG, PNG, or WebP image',
      });
    }

    const prefix = `covers/${bookId}`;
    const sizes = [200, 400, 800] as const;

    await Promise.all(
      sizes.map(async (width) => {
        const webpBuffer = await sharp(rawBuffer)
          .rotate()
          .resize({ width, withoutEnlargement: true })
          .webp({ quality: 84 })
          .toBuffer();

        if (this.config.env.STORAGE_DRIVER === 'local') {
          const targetPath = this.resolveSafeLocalPath('covers', `${prefix}/${width}.webp`);
          mkdirSync(dirname(targetPath), { recursive: true });
          writeFileSync(targetPath, webpBuffer);
          return;
        }

        await this.internalClient.send(
          new PutObjectCommand({
            Bucket: this.config.env.S3_COVERS_BUCKET,
            Key: `${prefix}/${width}.webp`,
            Body: webpBuffer,
            ContentType: 'image/webp',
            CacheControl: 'public, max-age=31536000, immutable',
          }),
        );
      }),
    );

    return prefix;
  }

  async deleteCoverVariants(coverPrefix: string): Promise<void> {
    const sizes = [200, 400, 800] as const;
    if (this.config.env.STORAGE_DRIVER === 'local') {
      for (const size of sizes) {
        const targetPath = this.resolveSafeLocalPath('covers', `${coverPrefix}/${size}.webp`);
        rmSync(targetPath, { force: true });
      }
      return;
    }
    await Promise.all(
      sizes.map((size) =>
        this.internalClient
          .send(
            new DeleteObjectCommand({
              Bucket: this.config.env.S3_COVERS_BUCKET,
              Key: `${coverPrefix}/${size}.webp`,
            }),
          )
          .catch(() => undefined),
      ),
    );
  }

  buildCoverUrls(coverPrefix: string | null | undefined): CoverUrls | null {
    if (!coverPrefix) return null;
    const base = this.config.env.COVERS_PUBLIC_BASE_URL.replace(/\/+$/, '');
    return {
      sm: `${base}/${coverPrefix}/200.webp`,
      md: `${base}/${coverPrefix}/400.webp`,
      lg: `${base}/${coverPrefix}/800.webp`,
    };
  }
}
