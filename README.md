# Takhti — Smart School Management (takhti.online)

A multi-tenant school management SaaS. Each school's data is isolated at the database level with PostgreSQL Row-Level Security.

**Built so far:** Module 0 (Foundation), Module 1 (Multi-school authentication, roles & permissions), Super Admin console, School setup, Student management with the full Student 360° profile, and the school dashboard.

## Stack

| Layer | Tech |
| --- | --- |
| Web | Next.js 15 (App Router), React 19, Tailwind CSS, TanStack Query, react-hook-form + zod |
| API | NestJS 10 (Express), zod validation, `pg` |
| Database | PostgreSQL 16 with Row-Level Security, `pg_trgm` for search |
| Auth | argon2id, HS256 JWT access tokens (15 min) + rotating refresh tokens (30 days), TOTP 2FA |
| Files | Local disk driver (dev), tenant-prefixed keys; swap for S3/R2 in production |
| Shared | `packages/shared` holds one set of zod schemas and the permission catalogue, used by both the API and the web |

```
apps/api        NestJS API (modules: auth, platform, users, setup, students, dashboard)
apps/web        Next.js admin dashboard + platform console
packages/shared Validation schemas and permission catalogue
db/migrations   Plain SQL migrations (RLS policies live here)
e2e             Browser end-to-end test (Playwright)
```

## Run locally

```bash
docker compose up -d                        # or use your own PostgreSQL 16 (see db/init/01-roles.sql)
pnpm install
pnpm --filter @school/shared build
cp apps/api/.env.example apps/api/.env      # then set JWT_SECRET and ENCRYPTION_MASTER_KEY (commands are in the file)
pnpm db:migrate
pnpm --filter @school/api create-super-admin --email you@example.com --name "Your Name" --password 'ChooseAStrong1'
pnpm dev:api                                # http://localhost:4000/api/v1
pnpm dev:web                                # http://localhost:3000
```

Then:
1. Open `http://localhost:3000/platform/login`, sign in as Super Admin, create a plan, and onboard a school.
2. Sign in at `http://localhost:3000/login` with the school code + owner email.
3. In **School settings**, add the academic year, classes and sections. Then admit students.

## Tests

```bash
pnpm test            # API: 47 integration tests against a real PostgreSQL test database (school_saas_test)
cd e2e && npm i && node run.js   # Browser E2E against the running stack (needs Chrome; CHROME_PATH to override)
```

The API tests cover:
- **Tenant isolation:** the RLS deny-by-default rule, the DB rejecting cross-tenant inserts, and school B getting 404 on every school-A user and student endpoint, including photos and status changes.
- **Authentication:** generic login errors, account lockout, per-IP rate limits, CSRF header enforcement, refresh-token rotation with reuse detection, instant logout, single-use password reset links, and 2FA.
- **Roles:** roles cannot grant more than the granter holds, permission changes apply immediately, the last owner is protected, and disabling a user ends their sessions.
- **Students:** generated Student IDs, duplicate and capacity checks, sibling linking, encrypted CNIC and medical notes, search (name, ID, admission no, `8-A`, parent phone), pagination, transfer, promotion history, withdraw and re-admit, guardian rules, photo re-encoding, PDF/image-only documents, all-or-nothing CSV import, teacher section scoping, and plan seat limits.

## Security design

- **Three isolation layers:** the JWT `school_id` claim; every tenant query runs in `db.tenant(schoolId, …)`, which sets `app.school_id` transaction-locally; Postgres RLS with `FORCE ROW LEVEL SECURITY`. The runtime role `school_app` does not own tables and has no `BYPASSRLS`.
- **Composite foreign keys** `(school_id, id)` stop any row from referencing another school's row.
- **Permissions are loaded from the DB on every request**, not baked into tokens, so role changes and account disabling take effect immediately.
- **Sensitive fields** (guardian CNIC, medical notes, 2FA secrets) use AES-256-GCM with a per-school key derived via HKDF from the master key.
- **Audit log** is append-only for the app role (UPDATE/DELETE revoked) and records every sign-in and change, with request id and IP.
- **Uploads:** images are re-encoded (EXIF/GPS stripped, non-images rejected); documents must be real PDFs or images; files are never public and are served only after a permission check.
- **Headers & cookies:** helmet security headers, httpOnly SameSite cookies, an `X-Requested-With` requirement on cookie-authenticated writes, and errors returned as RFC 9457 problem+json.

## Production checklist (not done in this phase)

- [ ] Email provider for password-reset mail. `MailerService` logs mail in dev and refuses to run in production until configured.
- [ ] S3/R2 storage driver for `StorageService`.
- [ ] Redis store for rate limiting when running more than one API instance.
- [ ] Set `TRUST_PROXY_HOPS` to the number of proxies that append `X-Forwarded-For`, and make sure the edge load balancer appends the real client IP.
- [ ] `COOKIE_SECURE=true`, HTTPS only, secrets from a secrets manager, and managed Postgres with point-in-time recovery.
- [ ] Independent penetration test before the first paying school.

## Next modules (roadmap)

7. Fee management (fee heads, class structures, concessions, monthly vouchers) → 8. Payments & receipts (ledger, PDF receipts) → 9. Staff → 10. Payroll with approval → then Phase 2 (attendance, exams, expenses, reminders, reports, parent portal) and Phase 3 (AI agent, WhatsApp, online payments).

The Fees, Attendance and Results areas in the Student 360° profile already have their places in the UI. They show "module not active" and never placeholder numbers.
