import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { BadRequestException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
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
    const expiresInSeconds = 300; // 5 minutes per book-files-storage skill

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
    const safeFilename = (params.downloadFilename ?? 'book')
      .replace(/[^a-zA-Z0-9._ -]/g, '')
      .trim() || 'book';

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
      expiresAt: new Date(Date.now() + ttl * 1000).toISOString(),
    };
  }

  async getBookFileBuffer(fileKey: string): Promise<Buffer> {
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
    const res = await this.internalClient.send(
      new HeadObjectCommand({
        Bucket: this.config.env.S3_FILES_BUCKET,
        Key: fileKey,
      }),
    );
    return { size: res.ContentLength ?? 0 };
  }

  async deletePrivateBookFile(fileKey: string): Promise<void> {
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
        // Re-encode with sharp (strips metadata by default unless .withMetadata() is called)
        const webpBuffer = await sharp(rawBuffer)
          .rotate()
          .resize({ width, withoutEnlargement: true })
          .webp({ quality: 84 })
          .toBuffer();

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
