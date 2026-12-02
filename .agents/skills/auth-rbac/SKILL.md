---
name: auth-rbac
description: Authentication, token handling, roles, and access control for the e-library backend. Use this skill whenever working on login, signup, password reset, JWT or refresh tokens, guards, role checks, admin access, ownership checks on user data, or any endpoint that needs to decide who is allowed to do something. Also use it when reviewing endpoints for security.
---

# Auth and RBAC

## Roles
- `guest` (no token): browse, search, view book pages
- `member`: everything a guest can, plus read books, shelf, progress, bookmarks, highlights, reviews
- `admin`: everything a member can, plus the admin API and panel

Role lives on `users.role`. It is **never** accepted from a request body on signup or profile update. The first admin is created by the seed script; later admins are promoted by an existing admin through `PATCH /admin/users/:id/role`, and that action is audit-logged.

## Credentials and tokens
- Passwords: argon2id. Minimum length 10. Check against a common-password list.
- Access token: JWT, 15 minutes, contains `sub` and `role` only.
- Refresh token: random 256-bit value, stored **hashed** in `refresh_tokens`, sent as an `httpOnly; Secure; SameSite=Lax` cookie.
- Rotate the refresh token on every use. If an already-used token appears again, revoke the whole `family_id` (stolen token signal).
- Logout revokes the current family. Password change and reset revoke all of the user's tokens.
- Login errors are generic ("invalid email or password"). Rate limit login and reset endpoints per IP and per account.
- Email verification before a member can leave reviews (reading can work before verification).

## Enforcement
- Global `JwtAuthGuard` is on by default; public routes opt out with `@Public()`.
- `@Roles('admin')` + `RolesGuard` on every admin route. Guard the whole `AdminModule` prefix rather than relying on per-route habit.
- Ownership: per-user queries always filter by the `sub` from the token. Never read `userId` from a body, query, or path for user-owned data.
- Disabled users (`is_active = false`) are rejected even with a valid access token (check on refresh and cache the flag briefly).
- CORS: allow only known web origins. CSRF: because refresh uses a cookie, require a custom header on the refresh endpoint.

## Admin hardening
- Optional TOTP two-factor for admin accounts (P1).
- Shorter admin session (idle timeout).
- Admin actions go to `audit_logs` (who, what, before/after, IP).

## Required tests
- No token -> 401 on protected routes
- Member calling any `/admin/*` route -> 403
- Member requesting another member's progress, bookmark, or highlight -> 404
- Refresh token reuse revokes the family
- Role in request body is ignored
