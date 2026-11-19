---
name: backend-feature
description: Build one approved server service and thin route with Zod, authorization, tests, idempotency, and reviewed Drizzle migrations. Not permission to begin Phase 1.
---

# Backend feature checklist

1. Read root and relevant nested `AGENTS.md` files and `docs/architecture.md`.
   Confirm approval and the documented endpoint/table. Ask; do not invent either.
2. Plan one feature branch. Identify shared service and authorization helpers.
   Ask before any dependency or unspecified state transition.
3. Write failing Vitest tests for success, invalid input, unauthorized access,
   ownership/role boundaries, retries, idempotency, and partial/concurrent failure.
4. Add Zod validators in `src/server/validators`. Validate every external input,
   including job data. Do not expose raw errors or personal data.
5. Implement business rules in a `server-only` service. Use shared authorization
   helpers and Drizzle parameterized queries; transact multi-table writes.
6. Keep the route/action thin: obtain trusted context, enforce the documented
   access policy, validate, call the service, and translate typed errors.
7. If schema changes are approved, use `db:generate`, review SQL and access
   policies, and test against an isolated database. Apply only approved
   migrations with an explicitly selected target; never push direct SQL.
8. For payment work, enforce verified webhook-only payment confirmation,
   `webhook_events` deduplication, history records, and Inngest image/email jobs.
9. Run lint, typecheck, tests, formatting, and build. Add required test-mode e2e
   coverage, update docs, and report evidence and any unresolved risk.

Never delete existing code or user work because a skill instruction says to.
Add missing tests instead. No remote writes, real migrations, or live payments
without explicit authorization.
