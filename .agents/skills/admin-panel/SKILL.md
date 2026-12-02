---
name: admin-panel
description: Building the e-library admin panel and its admin API, including book management, categories, users, trash and restore, audit log, bulk import, and dashboard stats. Use this skill whenever creating or changing anything under /admin in the frontend or /api/v1/admin in the backend, or when the user mentions admin, staff, catalog management, or managing books or users.
---

# Admin Panel

The admin panel is a route group (`/admin`) in the Next.js app that talks to `/api/v1/admin/*`. The UI check is a convenience; **the API enforces the admin role on every request** (see `auth-rbac`).

## Screens
1. **Dashboard**: total books, published vs draft, new members, top books this week, recent admin activity.
2. **Books list**: table with cover thumbnail, title, author, category, status, format, date. Search, filters (status, category, format), sort, pagination, row actions (edit, publish/unpublish, delete). Bulk select for publish, unpublish, change category, delete.
3. **Book editor** (create and edit): metadata fields, author picker (create on the fly), multi-category picker, cover uploader with crop preview, file uploader with progress and processing status (`uploading -> scanning -> ready | failed`), access type and copies, draft/published toggle. Inline validation errors. Warn about duplicate ISBN or title+author before saving.
4. **Categories**: tree view, add, rename, reorder, merge. Block deleting a category that still has books (offer to move them).
5. **Users**: list, search, view role and status, disable/enable, promote/demote with confirmation. Admins never see members' reading history, highlights, or notes.
6. **Trash**: soft-deleted books with deleted date and days left; restore or purge now.
7. **Audit log**: filterable by actor, action, entity, date. Read-only.
8. **Bulk import** (P1): upload CSV + files, preview rows with errors, confirm, track job progress.

## Admin API (all under `/api/v1/admin`)
`GET/POST /books`, `GET/PATCH/DELETE /books/:id`, `POST /books/:id/publish`, `POST /books/:id/restore`, `POST /books/:id/files/presign`, `POST /books/:id/files/confirm`, `GET/POST/PATCH/DELETE /categories`, `GET /users`, `PATCH /users/:id/status`, `PATCH /users/:id/role`, `GET /audit-logs`, `GET /stats`, `POST /imports`.

## Rules
- Every write calls `AuditService.record({ actor, action, entityType, entityId, before, after })`.
- Destructive actions use a confirmation dialog that names the item ("Delete 'Title'? It moves to Trash for 30 days.").
- Deleting is soft delete. Hard purge only from Trash or the scheduled job.
- A book can move to `published` only when its file is `ready` and required metadata is present.
- Prevent an admin from demoting or disabling themselves, and from removing the last admin.
- Forms are keyboard accessible, labelled, and show errors in text (not color alone). Tables scroll horizontally on small screens.
- Admin pages are `noindex`, not cached, and require re-login after idle timeout.
