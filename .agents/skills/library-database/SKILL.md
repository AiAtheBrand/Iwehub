---
name: library-database
description: PostgreSQL schema design, Prisma models, migrations, indexes, and seed data for the e-library. Use this skill whenever adding or changing tables, columns, relations, indexes, enums, migrations, or seed scripts, or when writing queries that touch the books, users, shelf, progress, bookmarks, highlights, reviews, or loans data.
---

# Library Database

## Conventions
- Prisma schema is the source of truth. DB names are snake_case via `@map` / `@@map`; Prisma fields are camelCase.
- Primary keys: UUID. Every table has `created_at`; mutable tables have `updated_at`.
- Soft delete (`deleted_at`) on `books`. Every public query must filter `deleted_at IS NULL` and `status = 'published'`.
- Use enums for fixed sets (role, book status, format, access type, shelf status).
- Foreign keys always declared; choose `onDelete` deliberately (user data cascades with the user; book data is soft-deleted so it rarely cascades).

## Core tables
- `users`: id, email (unique, lowercased), password_hash, display_name, role (`member|admin`), is_active, email_verified_at
- `refresh_tokens`: id, user_id, token_hash, family_id, expires_at, revoked_at
- `books`: id, title, subtitle, description, isbn (normalized, no hyphens), publisher, published_year, language, page_count, format (`epub|pdf|audio`), access_type (`open|borrow|download`), copies_total, status (`draft|published`), cover_key, file_key, file_size, file_checksum, avg_rating, rating_count, search_vector, created_by, deleted_at
- `authors`, `book_authors`; `categories` (with `parent_id`), `book_categories`
- `shelf_items`: user_id, book_id, status (`saved|reading|finished`), added_at. Unique (user_id, book_id)
- `reading_progress`: user_id, book_id, location, percent, updated_at. Unique (user_id, book_id)
- `bookmarks`, `highlights`: user_id, book_id, location data, text/note, color
- `reviews`: user_id, book_id, rating 1-5, body. Unique (user_id, book_id)
- `loans` (only if lending is on): user_id, book_id, borrowed_at, due_at, returned_at
- `audit_logs`: id, actor_id, action, entity_type, entity_id, before, after, ip, created_at

## Indexes (add with the table, not later)
- GIN on `books.search_vector`; trigram GIN on `books.title` and `authors.name`
- Unique on `books.isbn` where not null
- `(user_id, book_id)` on every per-user table; `(user_id, updated_at desc)` on progress for "Continue reading"
- `audit_logs (entity_type, entity_id)` and `(actor_id, created_at)`

## Migration rules
1. Never edit an applied migration. Create a new one.
2. Prefer expand/contract: add the new column nullable, backfill, switch code, then drop the old one in a later release.
3. Anything destructive (drop, rename, type change) needs a rollback note in the PR and a backup before running in production.
4. Extensions (`pg_trgm`, `unaccent`) are enabled in a migration.
5. Raw SQL (generated columns, GIN indexes) goes in a hand-edited migration with a comment explaining why.
6. Seed script creates categories, a few sample books, and the first admin from env vars (`ADMIN_EMAIL`, `ADMIN_PASSWORD`), never a hardcoded password.
