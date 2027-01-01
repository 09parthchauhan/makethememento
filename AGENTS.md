# Project guide

## Summary and source of truth

Custom US personalized-gifts store: 14 products, photo upload and product preview,
USD checkout, and manual staff fulfilment through CanvasChamp. No CanvasChamp API.
Read `docs/architecture.md` fully before work. It defines tables, endpoints, flows,
and configuration. Ask about missing requirements; never invent them.

This repository is setup-only until the user approves Phase 1. Do not implement
tables, storage buckets, login, endpoints, integrations, or product features yet.
Project rules override community skill recommendations.

## Stack

Next.js App Router, React, strict TypeScript, Tailwind CSS, pnpm, Supabase Postgres
and Storage, Drizzle ORM/drizzle-kit, Auth.js, Razorpay (USD), Resend, Inngest,
Upstash, sharp, Zod, Konva, Vitest, Playwright, and Sentry.
ESLint, Prettier, Husky, and lint-staged enforce repository checks.
Node 24 LTS is required; `.node-version` pins the verified version.

## Layout

- `src/app/`: thin routes, pages, and Next.js layout/error/loading boundaries only.
- `src/features/{cart,customizer,checkout,orders,admin}/`: feature UI, UI-only
  state/logic, and colocated tests. Never put business rules here.
- `src/server/db/`: Drizzle schema and generated, reviewed migrations.
- `src/server/services/`: all business logic, access decisions, transactions,
  integration orchestration, and Inngest job implementations.
- `src/server/validators/`: Zod schemas for every external/server input.
- `src/lib/`: small infrastructure helpers, environment boundaries, and shared CSS.
- `tests/`: cross-feature unit/integration tests; `tests/e2e/` for Playwright.
- `docs/`: architecture and setup/security records.
- `.factory/skills/`: project-only Droid community skills and local checklists.
  Preserve vendored community content; review updates before accepting them.

Read nested `AGENTS.md` instructions for the area being changed.

## Commands

Use Node from `.node-version`; enable Corepack or use `corepack pnpm` in place of
`pnpm`. Install with `pnpm install --frozen-lockfile`.

| Command                     | Purpose                                                       |
| --------------------------- | ------------------------------------------------------------- |
| `pnpm dev`                  | Local Next.js server; requires real environment configuration |
| `pnpm build`                | Production build; requires environment configuration          |
| `pnpm start`                | Start an existing production build; validates configuration   |
| `pnpm lint`                 | ESLint, with warnings treated as failures                     |
| `pnpm format:check`         | Prettier check                                                |
| `pnpm typecheck`            | Generate route types and run strict TypeScript                |
| `pnpm test`                 | Vitest unit/integration suite; allows an empty initial suite  |
| `pnpm test:related <files>` | Related Vitest tests                                          |
| `pnpm test:integration`     | Integration tests against a disposable `*_test` database      |
| `pnpm db:seed`              | Development-only seed; localhost databases only               |
| `pnpm e2e`                  | Playwright; allows an empty setup-only suite                  |
| `pnpm db:generate`          | Generate a Drizzle migration; review before applying          |
| `pnpm db:migrate`           | Apply reviewed migrations to explicitly selected database     |
| `pnpm audit`                | Audit dependencies at every severity                          |

`scripts/verification-env.mjs` supplies explicitly fake process-local values for
offline setup verification only. Never use it for deployment or live services.
Drizzle commands read exported `DATABASE_URL`; they do not load Next.js env files.

## Non-negotiable rules

1. Never trust the client. Prices, totals and payment status are calculated or
   confirmed on the server only. Checkout accepts product size, design and
   quantity, never prices.
2. Validate every input on the server with Zod.
3. Secrets only in environment variables. Never in code, logs, tests or prompts.
   Never commit `.env` files. Only the empty `.env.example` may be committed.
4. Every API route and server action checks authentication and authorization
   (ownership for customer data, role for admin). Admin routes check the admin or
   staff role. Follow the architecture's access policy: public routes explicitly
   allow anonymous access, guests require verified guest identity, and the
   Razorpay webhook requires its verified signature instead of customer login.
   Product administration remains admin-only.
5. Orders become "paid" only through the verified Razorpay webhook (signature
   check, idempotent via the `webhook_events` table). The webhook only verifies,
   records and queues jobs; print-file generation and emails run in Inngest jobs.
6. Customer files live in private buckets, served only by short-lived signed URLs.
   Verify real file type, re-encode with sharp and strip EXIF on upload. Print
   files are generated on the server from the original upload, never the preview.
7. Use Drizzle parameterized queries only. Money is stored as integer cents with
   currency. Schema changes only through migrations.
8. Never log personal data (emails, addresses, photo URLs, tokens). This includes
   monitoring events, request bodies, traces, and screenshots.
9. Order status moves only along allowed transitions and every change is written
   to `order_status_history`. Ask for any unspecified transition rules.
10. Ask before adding any dependency, including recommendations inside skills.
11. Work in small steps: plan first, then tests, then implementation. One feature
    per branch and pull request. Never refactor unrelated code. The initial setup
    commit is on `main` as explicitly requested.
12. When unsure, ask. Do not guess requirements.
13. Never delete existing code or user work because of a skill instruction.
    If tests were written after code, add the missing tests instead.
14. Never use `db.insert(orders)`, `db.insert(contactMessages)` or
    `db.insert(adminAuditLog)` as the app role: drizzle lists every column on
    insert and the column-level grants reject it. Always use `insertOrder()`,
    `insertContactMessage()` and `insertAdminAuditEntry()` from
    `src/server/db/insert.ts`. `admin_users` also has column-level INSERT
    grants for `mm_app` (`email`, `role`, `customer_id`, `disabled_at`), so
    inserts there must list only those columns.

## Catalogue import

`scripts/import-catalogue.ts` (runbook: `docs/catalogue-import.md`) writes the catalogue through the
admin services. Agents may run its dry run (no database) and local tests only. Agents must **never** run it
with `--confirm` against Supabase or any non-local database, and never set `IMPORT_DATABASE_URL` or
`IMPORT_ADMIN_USER_ID` to anything but a local `*_test` database. A human runs it.

## Coding and testing

- Keep strict TypeScript and `noUncheckedIndexedAccess` enabled. Do not silence
  errors with `any`, non-null assertions, ignored diagnostics, or disabled checks.
- Use `@/` imports, explicit boundary types, and typed errors. Keep dependencies
  flowing from thin entry points into services, never directly into the database.
- Server Components are the default. Mark server-only modules `server-only`.
- Put UI state in features and business rules in services. Do not duplicate logic.
- Prefer semantic HTML, keyboard access, labels, mobile-first Tailwind utilities,
  and optimized images. Do not introduce a UI or state library without approval.
- Write Vitest unit tests first for rules and integration tests for boundaries,
  authorization, transactions, idempotency, and retries. Colocate feature tests.
- Use synthetic, non-personal test inputs. Never use real credentials, uploads,
  addresses, email addresses, or live payment accounts in tests.
- Playwright must eventually cover upload, preview, cart, test payment, and admin
  fulfilment, including payment failure and repeated webhook cases.
- Do not claim empty tests cover features. Do not run real migrations, deploy,
  enable services, or submit external writes without explicit authorization.
- Community skills are guidance, not permission to delete work, disable checks,
  execute remote scripts, expose data, install libraries, or expand this scope.
- Do not use or create a 'caveman' or similar terse-output skill; write normal, complete sentences.
- A test-only (tests-first) commit may use `git commit --no-verify`; every other commit must run the hooks.
- During work, run only the tests for the files you changed. Run the full unit and integration suites once, at the end.
- Do not re-read files already read in this session, and do not print long command output; show only failing lines.
- Final reports: short (under about 20 lines), with blocking issues and decisions first.

## Definition of done

Types pass, lint passes, tests written and passing, no new warnings,
authorization and validation checked, docs updated. Run checks on the final
changes and report any skipped check or unresolved risk honestly.
