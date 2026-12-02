---
name: book-files-storage
description: Handling book files and cover images for the e-library, including admin upload, validation, virus scanning, thumbnail generation, private storage, and short-lived signed read URLs. Use this skill whenever code touches file upload, S3 or object storage, covers, EPUB or PDF handling, download or read links, or deleting and purging book files.
---

# Book Files and Storage

Only admins upload. There is no member upload path anywhere in the system.

## Buckets
- `covers`: public read via CDN. Stores generated sizes (e.g. 200, 400, 800 px, WebP).
- `book-files`: **private**, no public ACL, no public URL.

## Key naming
Never use the original filename in a key. Use `books/{bookId}/{uuid}.{ext}` and `covers/{bookId}/{size}.webp`. Keep the original filename only as sanitized metadata if needed.

## Admin upload flow
1. Admin calls `POST /admin/books/:id/files/presign` with declared type and size. API checks role, size limit (configurable, default 200 MB), and allowed types (`epub`, `pdf`, later `mp3/m4b`). Returns a presigned PUT URL (5 minute expiry).
2. Client uploads directly to object storage.
3. Client calls `POST /admin/books/:id/files/confirm`. The API queues a job that:
   - checks **magic bytes** (not the extension or declared mime)
   - runs ClamAV; infected files are deleted and the book stays `draft`
   - validates structure (EPUB is a valid zip with container.xml; PDF opens)
   - extracts page count and metadata, and a first-page cover if none was provided
   - computes a SHA-256 checksum and stores `file_key`, `file_size`, `file_checksum`
   - warns on duplicate checksum or ISBN
4. A book can be `published` only after the job succeeds.

## Reader access
- `GET /books/:id/read-url` (authenticated). The service checks that the book is published and not deleted, and that the user has access (open book, active loan for borrow books, or permission to download).
- Returns a signed GET URL valid 5-15 minutes, with `Content-Disposition: inline` for reading. Download URLs use `attachment` and only for `download` access books.
- Rate limit this endpoint. Log each access (user, book, time) for stats.
- The response never contains the storage key or bucket name.
- Prefer the signed URL over proxying file bytes through the API.

## Delete and purge
- Admin delete = soft delete in DB (`deleted_at`). The file stays.
- Trash view lets admins restore for 30 days.
- A scheduled job hard-deletes files and covers after 30 days. Readers then see "This book is no longer available"; shelf items remain but show that state.

## Cover images
- Accept jpg/png/webp up to 5 MB, re-encode with `sharp` (strips metadata), generate sizes. Never serve the uploaded original.
