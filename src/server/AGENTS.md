# Server boundaries

- Follow root `AGENTS.md` and the architecture. No Phase 1 implementation yet.
- Services own business logic. Routes/actions only obtain request context,
  validate with `src/server/validators`, call a service, and translate responses.
- Mark modules containing secrets or privileged operations `server-only`.
- Validate every untrusted input with Zod, including job events, saved JSON,
  webhook payloads, file metadata, and identifier/query/path parameters.
- Use shared authorization helpers when implemented. Services enforce ownership
  or role at the data boundary, not only in routes. Never add an allow-all stub.
- Use Drizzle parameterized queries and transactions for multi-table writes.
  Define and review schema changes through drizzle-kit migrations only.
- Use typed errors with safe public messages; do not expose raw provider,
  database, or validation errors that may contain personal data or secrets.
- Require idempotency for webhook processing, jobs, payments, and retries.
  Test concurrent and repeated calls, transaction rollbacks, and partial failure.
- Keep webhooks fast: verify signatures, record events, perform only the
  architecture-approved payment transaction, and queue Inngest work.
- Use structured logging with safe event codes and minimal non-personal context.
  Never log raw requests, bodies, emails, addresses, file URLs, tokens, or keys.
- Keep customer storage private. Inspect real file type, re-encode with sharp,
  strip EXIF, and generate print output from the sanitized original server-side.
