# E-Library: Project Rules

A mobile-first e-library. Members search, open a book page, read in the browser, and keep a personal shelf. **Only admins add, edit, or remove books. Users cannot upload.** The backend is our own service with a built-in admin panel (not Supabase).

## Stack
- API: Node.js + TypeScript, NestJS (modular monolith), REST under `/api/v1`
- Database: PostgreSQL + Prisma (migrations in `prisma/migrations`)
- Files: S3-compatible object storage (S3, R2, or MinIO locally)
- Jobs and cache: Redis + BullMQ
- Frontend and admin panel: Next.js + TypeScript + Tailwind (admin lives under `/admin`)
- Local dev: Docker Compose (postgres, redis, minio, api, web)

## Non-negotiable rules
1. Authorization is enforced on the server for every endpoint. Hiding a button is never security. Default deny.
2. Admin-only routes live under `/api/v1/admin/*` and require the `admin` role.
3. Users can only read and write their own data (shelf, progress, bookmarks, highlights). Take the user id from the verified token, never from the request body.
4. Book files are private. Readers get short-lived signed URLs only. Never expose raw storage paths.
5. Every admin write is recorded in the audit log.
6. Books are soft-deleted. Hard purge happens by a scheduled job after 30 days.
7. Never edit a migration that has already been applied. Add a new one.
8. Use parameterized queries only. No string-built SQL.
9. Every new endpoint ships with tests, including a "wrong role / wrong user gets 403 or 404" test.
10. Validate all input with DTOs. Never trust the client.

## Skills (in `.agents/skills/`)
- `library-api-architecture`: module layout, API conventions, errors, pagination
- `library-database`: schema, migrations, indexes
- `auth-rbac`: login, tokens, roles, guards
- `book-files-storage`: upload by admins, validation, signed read URLs
- `admin-panel`: admin UI and admin API
- `catalog-search`: full-text search, autocomplete, filters
- `reading-features`: progress, bookmarks, highlights, shelf
