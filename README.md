# IweHub — Mobile-First E-Library & Admin Panel

IweHub is a full-stack e-library built with a **NestJS + TypeScript** backend, **PostgreSQL + Prisma** database, **S3/MinIO or signed local private storage**, and a **Next.js 15 + Tailwind CSS** storefront, reader, and `/admin` management console.

## Stack
- **Backend (`apps/api`)**: NestJS 10 + TypeScript modular monolith (`/api/v1` and `/api/v1/admin/*`), `argon2id` password hashing, 15-minute JWT access tokens + rotated SHA-256 hashed `httpOnly` refresh cookies, OpenAPI/Swagger (`/api/docs`), structured JSON request logging, rate limiting, and health probes (`/health/live`, `/health/ready`).
- **Database**: PostgreSQL 16+ with Prisma (`apps/api/prisma/`), `pg_trgm` + `unaccent` extensions, weighted `tsvector` search triggers, and 30-day soft-delete Trash lifecycle.
- **Storage & Jobs**: S3-compatible object storage (MinIO/S3/R2 via `STORAGE_DRIVER=s3`, or HMAC-signed private disk storage via `STORAGE_DRIVER=local` when running without Docker) with `sharp` WebP cover generation (`200/400/800`), magic-byte + EPUB/PDF structure verification, ClamAV TCP scanning, and BullMQ background workers.
- **Frontend & Admin (`apps/web`)**: Next.js 15 (App Router) + React 19 + TypeScript + Tailwind CSS v4, featuring same-origin `/api/v1` routing, debounced search & autocomplete, distraction-free browser reader with progress/bookmarks/highlights sync, personal shelf, and `/admin` console.

## Running Locally (Fastest — Single Command)

1. **Environment variables** (`.env` is pre-created locally; if cloning fresh, copy `.env.example` to `.env`):
   ```bash
   cp .env.example .env
   ```

2. **Install dependencies and generate Prisma client**:
   ```bash
   npm install
   npm run db:generate
   ```

3. **Start both API (`:4000`) and Web (`:3000`) together**:
   ```bash
   npm run dev
   ```
   - **Web Storefront & Reader**: http://localhost:3000
   - **Admin Console**: http://localhost:3000/admin
   - **Swagger API Docs**: http://localhost:4000/api/docs

   > If Docker Desktop is running, start full PostgreSQL + Redis + MinIO with:
   > ```bash
   > docker compose up -d postgres redis minio minio-init
   > npm run db:migrate
   > npm run db:seed
   > ```

## Verification Commands
```bash
npm run lint
npm run test:run
npm run build
```
