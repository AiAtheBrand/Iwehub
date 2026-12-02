---
name: library-api-architecture
description: Structure and conventions for the e-library backend API (NestJS, TypeScript, REST). Use this skill whenever creating or changing endpoints, modules, controllers, services, DTOs, error handling, pagination, config, or tests in the backend, even for small additions, so new code matches the project's layering and response format.
---

# Library API Architecture

## Shape
Modular monolith in NestJS. One module per domain under `src/modules/`:
`auth, users, books, authors, categories, search, files, shelf, progress, bookmarks, highlights, reviews, loans, admin, audit`.

Layering inside a module: `controller -> service -> repository (Prisma)`.
- Controllers: routing, DTO validation, guards. No business logic.
- Services: business rules and permission checks that depend on data.
- Repositories: the only place that talks to Prisma.
- Cross-module calls go through the other module's service, never its repository.

## API conventions
- Base path `/api/v1`. Admin routes under `/api/v1/admin/*`.
- JSON, camelCase fields, ISO 8601 UTC timestamps, UUID ids.
- Validate every body, query, and param with DTOs (class-validator or zod). Reject unknown fields.
- Success: return the resource or `{ data, meta }` for lists.
- Errors always: `{ error: { code, message, details? } }` with correct HTTP status (400, 401, 403, 404, 409, 422, 429).
  - Return 404 (not 403) when a user asks for another user's private resource, so existence is not leaked.
- Pagination: cursor-based (`?limit=20&cursor=...`), max limit 50. List responses include `meta.nextCursor`.
- Never return password hashes, token hashes, or storage keys in any response.
- Document with OpenAPI (Swagger), generated from DTOs.

## Cross-cutting
- Config: environment variables validated at boot; the app refuses to start if one is missing.
- Rate limiting on auth, search, and read-url endpoints.
- Structured JSON logging with a request id. Never log tokens or passwords.
- Health endpoints: `/health/live`, `/health/ready`.
- Heavy work (virus scan, cover generation, metadata extraction, purges) goes to BullMQ jobs, not the request.

## Tests
- Unit tests for services, e2e tests (supertest) for endpoints.
- Every endpoint test file includes: unauthenticated -> 401, wrong role -> 403, other user's data -> 404, invalid input -> 400.

## Checklist when adding an endpoint
1. DTO with validation  2. guard and role decorator  3. service logic  4. repository method  5. OpenAPI decorators  6. tests  7. audit log call if it is an admin write.
