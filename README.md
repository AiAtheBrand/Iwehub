# IweHub — Mobile-First E-Library & Admin Panel

IweHub is a full-stack e-library with strict server-enforced RBAC, private object storage with short-lived signed read URLs, PostgreSQL full-text + trigram search, cross-device reading sync, and a built-in admin panel.

## Architecture & Stack
- **Backend (`apps/api`)**: NestJS + TypeScript modular monolith (`/api/v1` and `/api/v1/admin/*`), OpenAPI/Swagger (`/api/docs`), structured JSON request logging, rate limiting, and health probes (`/health/live`, `/health/ready`).
- **Database**: PostgreSQL 16 + Prisma (`apps/api/prisma/`), `pg_trgm` + `unaccent` extensions, weighted `tsvector` search triggers, and soft-delete lifecycle.
- **Storage & Jobs**: S3-compatible storage (MinIO locally, S3/R2 in production) with public `covers` WebP thumbnails and private `book-files` bucket, plus Redis + BullMQ background workers for magic-byte inspection, ClamAV virus scanning, EPUB/PDF structure verification, and 30-day trash purges.
- **Frontend & Admin (`apps/web`)**: Next.js 15 (App Router) + TypeScript + Tailwind CSS, featuring public search/autocomplete, browser reader with progress/bookmarks/highlights sync, personal shelf, and `/admin` management console.

## Quick Start (Local Development)

1. **Copy environment variables**:
   ```bash
   cp .env.example .env
   ```
   Set `ADMIN_PASSWORD` (at least 10 characters, non-common) in `.env` before running the seed script.

2. **Start infrastructure with Docker Compose**:
   ```bash
   docker compose up -d postgres redis minio minio-init
   ```

3. **Install dependencies, migrate, and seed**:
   ```bash
   npm install
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```

4. **Run API and Web in development**:
   ```bash
   npm run dev:api
   npm run dev:web
   ```
   - Web & Reader: http://localhost:3000
   - Admin Panel: http://localhost:3000/admin
   - API Docs (Swagger): http://localhost:4000/api/docs

## Running Tests & Linting
```bash
npm run lint
npm run test:run
npm run build
```
