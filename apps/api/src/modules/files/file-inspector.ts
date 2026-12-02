import AdmZip from 'adm-zip';
import { createHash } from 'node:crypto';

export interface FileInspectionResult {
  valid: boolean;
  detectedFormat?: 'epub' | 'pdf';
  checksumSha256: string;
  pageCount?: number;
  extractedTitle?: string;
  error?: string;
}

/**
 * Validates file magic bytes (never trusting extension or client MIME) and internal structure.
 */
export function inspectBookBuffer(
  buffer: Buffer,
  expectedFormat: 'epub' | 'pdf' | 'audio',
): FileInspectionResult {
  const checksumSha256 = createHash('sha256').update(buffer).digest('hex');

  if (buffer.byteLength < 8) {
    return { valid: false, checksumSha256, error: 'File is empty or truncated' };
  }

  // Check PDF magic bytes: %PDF- (0x25 0x50 0x44 0x46 0x2D)
  const isPdfMagic =
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d;

  // Check ZIP/EPUB magic bytes: PK\x03\x04 (0x50 0x4B 0x03 0x04)
  const isZipMagic =
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04;

  if (expectedFormat === 'pdf') {
    if (!isPdfMagic) {
      return {
        valid: false,
        checksumSha256,
        error: 'Magic byte mismatch: file is not a valid PDF (%PDF- header missing)',
      };
    }

    const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString('latin1');
    if (!tail.includes('%%EOF')) {
      return {
        valid: false,
        checksumSha256,
        error: 'Malformed PDF structure: missing %%EOF trailer',
      };
    }

    const textSample = buffer.toString('latin1');
    const pageMatches = textSample.match(/\/Type\s*\/Page\b/g);
    const pageCount = pageMatches ? pageMatches.length : undefined;

    return {
      valid: true,
      detectedFormat: 'pdf',
      checksumSha256,
      pageCount,
    };
  }

  if (expectedFormat === 'epub') {
    if (!isZipMagic) {
      return {
        valid: false,
        checksumSha256,
        error: 'Magic byte mismatch: file is not a valid ZIP/EPUB archive',
      };
    }

    try {
      const zip = new AdmZip(buffer);
      const containerEntry = zip.getEntry('META-INF/container.xml');
      if (!containerEntry) {
        return {
          valid: false,
          checksumSha256,
          error: 'Invalid EPUB structure: missing META-INF/container.xml',
        };
      }

      const containerXml = containerEntry.getData().toString('utf8');
      const rootfileMatch = containerXml.match(/full-path=["']([^"']+)["']/i);
      if (!rootfileMatch?.[1]) {
        return {
          valid: false,
          checksumSha256,
          error: 'Invalid EPUB container.xml: missing rootfile full-path',
        };
      }

      const opfEntry = zip.getEntry(rootfileMatch[1]);
      let extractedTitle: string | undefined;
      if (opfEntry) {
        const opfXml = opfEntry.getData().toString('utf8');
        const titleMatch = opfXml.match(/<dc:title[^>]*>([^<]+)<\/dc:title>/i);
        extractedTitle = titleMatch?.[1]?.trim();
      }

      const htmlChapters = zip
        .getEntries()
        .filter((e) => /\.(xhtml|html|htm)$/i.test(e.entryName)).length;

      return {
        valid: true,
        detectedFormat: 'epub',
        checksumSha256,
        pageCount: htmlChapters > 0 ? htmlChapters * 12 : undefined,
        extractedTitle,
      };
    } catch {
      return {
        valid: false,
        checksumSha256,
        error: 'Corrupted ZIP archive in EPUB file',
      };
    }
  }

  return {
    valid: false,
    checksumSha256,
    error: `Unsupported book format: ${expectedFormat}`,
  };
}
