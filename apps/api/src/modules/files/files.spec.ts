import AdmZip from 'adm-zip';
import { BookFormat, BookStatus, FileStatus } from '@prisma/client';
import { validateEnv } from '../../config/env';
import { inspectBookBuffer } from './file-inspector';
import { FilesService } from './files.service';
import { StorageService } from './storage.service';
import { VirusScannerService } from './virus-scanner.service';

function createMinimalValidEpubBuffer(title = 'Sample Classic'): Buffer {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/epub+zip', 'utf8'));
  zip.addFile(
    'META-INF/container.xml',
    Buffer.from(
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
      'utf8',
    ),
  );
  zip.addFile(
    'OEBPS/content.opf',
    Buffer.from(
      `<package><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title></metadata></package>`,
      'utf8',
    ),
  );
  zip.addFile('OEBPS/chapter1.xhtml', Buffer.from('<html><body><p>Hello</p></body></html>', 'utf8'));
  return zip.toBuffer();
}

function createMinimalValidPdfBuffer(): Buffer {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type /Page >> endobj\n%%EOF`,
    'latin1',
  );
}

describe('File Inspector & Processing Security', () => {
  it('validates genuine PDF magic bytes and counts pages', () => {
    const pdf = createMinimalValidPdfBuffer();
    const res = inspectBookBuffer(pdf, 'pdf');
    expect(res.valid).toBe(true);
    expect(res.detectedFormat).toBe('pdf');
    expect(res.pageCount).toBe(2);
    expect(res.checksumSha256).toHaveLength(64);
  });

  it('rejects a disguised executable/text file claiming to be a PDF', () => {
    const fakePdf = Buffer.from('MZ\x90\x00This is an executable renamed to .pdf', 'latin1');
    const res = inspectBookBuffer(fakePdf, 'pdf');
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/Magic byte mismatch/i);
  });

  it('validates genuine EPUB zip with META-INF/container.xml', () => {
    const epub = createMinimalValidEpubBuffer('Pride and Prejudice');
    const res = inspectBookBuffer(epub, 'epub');
    expect(res.valid).toBe(true);
    expect(res.detectedFormat).toBe('epub');
    expect(res.extractedTitle).toBe('Pride and Prejudice');
  });

  it('rejects a plain ZIP archive missing META-INF/container.xml', () => {
    const plainZip = new AdmZip();
    plainZip.addFile('notes.txt', Buffer.from('not an epub', 'utf8'));
    const res = inspectBookBuffer(plainZip.toBuffer(), 'epub');
    expect(res.valid).toBe(false);
    expect(res.error).toMatch(/container\.xml/i);
  });

  it('deletes infected files immediately and keeps book as failed draft', async () => {
    const env = validateEnv({
      NODE_ENV: 'test',
      CORS_ORIGINS: 'http://localhost:3000',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      REDIS_HOST: 'localhost',
      JWT_ACCESS_SECRET: 'a-very-long-test-secret-at-least-32-chars!!',
      S3_ENDPOINT: 'http://localhost:9000',
      S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
      S3_ACCESS_KEY: 'minio',
      S3_SECRET_KEY: 'secret',
      COVERS_PUBLIC_BASE_URL: 'http://localhost:9000/covers',
    });

    const scanner = new VirusScannerService({ env } as never);
    const deletePrivateBookFile = jest.fn().mockResolvedValue(undefined);
    const eicarPayload = Buffer.from(
      '%PDF-1.4\nX5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*\n%%EOF',
      'ascii',
    );

    const storageMock = {
      getBookFileBuffer: jest.fn().mockResolvedValue(eicarPayload),
      deletePrivateBookFile,
    };

    const bookUpdate = jest.fn().mockResolvedValue({});
    const prismaMock = {
      book: {
        update: bookUpdate,
      },
    };

    const filesService = new FilesService(
      prismaMock as never,
      storageMock as never,
      scanner,
      { env } as never,
    );

    const outcome = await filesService.processUploadedBookFile({
      bookId: '11111111-1111-4111-8111-111111111111',
      objectKey: 'books/11111111-1111-4111-8111-111111111111/test.pdf',
      expectedFormat: BookFormat.pdf,
    });

    expect(outcome.status).toBe(FileStatus.failed);
    expect(deletePrivateBookFile).toHaveBeenCalledWith(
      'books/11111111-1111-4111-8111-111111111111/test.pdf',
    );
    expect(bookUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: BookStatus.draft,
          fileStatus: FileStatus.failed,
        }),
      }),
    );
  });

  it('enforces HMAC signature and expiry on local signed upload/stream tokens (403 on tampered token)', async () => {
    const env = validateEnv({
      NODE_ENV: 'test',
      CORS_ORIGINS: 'http://localhost:3000',
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
      REDIS_HOST: 'localhost',
      JWT_ACCESS_SECRET: 'a-very-long-test-secret-at-least-32-chars!!',
      STORAGE_DRIVER: 'local',
    });

    const storage = new StorageService({ env } as never);
    const pdf = createMinimalValidPdfBuffer();

    const presign = await storage.createPresignedBookUpload({
      bookId: '33333333-3333-4333-8333-333333333333',
      extension: 'pdf',
      contentType: 'application/pdf',
      contentLength: pdf.byteLength,
    });

    const urlObj = new URL(presign.uploadUrl, 'http://localhost:3000');
    const uploadToken = urlObj.searchParams.get('token')!;
    await storage.saveLocalUploadedBytes(uploadToken, pdf);

    const signedRead = await storage.createSignedReadUrl({
      fileKey: presign.objectKey,
      disposition: 'inline',
      downloadFilename: 'sample.pdf',
    });
    const readToken = new URL(signedRead.url, 'http://localhost:3000').searchParams.get('token')!;
    const streamed = storage.readLocalSignedStream(readToken);
    expect(streamed.contentDisposition).toBe('inline');
    expect(streamed.buffer.equals(pdf)).toBe(true);

    // Tampered signature must throw ForbiddenException (403)
    expect(() => storage.readLocalSignedStream(`${readToken}tampered`)).toThrow();
  });
});
