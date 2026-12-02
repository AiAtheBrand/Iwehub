---
name: reading-features
description: Backend and data rules for reading progress sync, bookmarks, highlights and notes, the personal shelf, Continue reading, reviews, and optional loans in the e-library. Use this skill whenever building or changing endpoints or logic for a member's shelf, saved books, reading position, bookmarks, highlights, ratings and reviews, or borrowing and due dates.
---

# Reading Features

All of these are **owned by the member**. Use the `sub` from the token; never accept a user id from the client. Another user's item returns 404.

## Progress (cross-device sync)
- `PUT /books/:id/progress` body `{ location, percent, clientUpdatedAt }`. Upsert on (user_id, book_id).
- `location` is an opaque string: EPUB CFI or PDF page number. The server stores it and does not parse it.
- Conflict rule: newest `clientUpdatedAt` wins, but clamp timestamps more than a few minutes in the future to server time.
- Clients debounce writes (about 5 seconds, plus on close/hide) and retry on failure. The endpoint must be idempotent.
- Reaching `percent >= 98` marks the shelf item `finished`; starting a book sets it to `reading`.
- `GET /me/continue-reading` returns the 10 most recently updated in-progress books, joined to published, non-deleted books only.

## Shelf
- `GET /me/shelf?status=saved|reading|finished`
- `PUT /me/shelf/:bookId` (set status) and `DELETE /me/shelf/:bookId`.
- If a book later becomes unavailable (unpublished or deleted), keep the item and return `available: false` so the UI can show "This book is no longer available".

## Bookmarks and highlights
- Bookmarks: `{ location, label? }`. Highlights: `{ locationRange, text, note?, color }`.
- CRUD under `/books/:id/bookmarks` and `/books/:id/highlights`. Limit text and note length (e.g. 5,000 chars) and count per book per user (e.g. 2,000).
- Admins have no endpoint to read members' bookmarks, highlights, notes, or reading history.
- (P2) `GET /me/notes/export` returns the member's own notes as Markdown.

## Reviews
- One review per member per book (unique constraint). Rating 1-5, optional body (max 2,000 chars). Edit and delete own review.
- Maintain `avg_rating` and `rating_count` on `books` (same transaction or a job) so search sorting stays fast.
- Admins can hide a review for abuse (soft hide, audit-logged).

## Loans (only if lending is enabled)
- Borrow creates a loan if the user has no active loan for that book and active loans < `copies_total`. Check inside a transaction with a row lock to avoid overbooking.
- A scheduled job expires loans at `due_at`; the read-url endpoint refuses expired loans.
- `open` access books skip loans entirely.
- (P2) waitlist with a notification when a copy frees up.

## Tests
- Progress upsert is idempotent; an older timestamp does not overwrite a newer one
- Member A cannot read or modify Member B's bookmark, highlight, or progress
- Concurrent borrow of the last copy: exactly one succeeds
- Unavailable books are excluded from Continue reading but stay on the shelf as unavailable
