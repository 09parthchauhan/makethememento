# Test pyramid

- Follow root `AGENTS.md`. Use Vitest for many focused unit tests, fewer
  integration tests, and Playwright for critical end-to-end journeys.
- Colocate feature/service unit tests with their implementation. Keep shared
  integration tests under `tests/integration` and browser tests under `tests/e2e`.
- Write tests before new behavior; prove they fail for the expected reason.
  Never delete existing code or user work to enforce a skill's process.
  Add missing tests if implementation already exists.
- Test server validation, guest/customer ownership, admin/staff access,
  transactions, allowed status transitions, idempotency, and retry behavior.
- Future Playwright coverage must exercise upload to preview to cart to Razorpay
  test payment to admin order handling. No live payments or real customer data.
- Payment failures must be tested: declined/cancelled payments, invalid
  signatures, replayed/concurrent webhooks, mismatched amount/currency, and job
  failures. Browser success must never independently mark an order paid.
- Use deterministic synthetic fixtures, isolated test resources, and test
  accounts only. Do not contact real services during unit tests.
- Keep traces, screenshots, and videos off unless explicitly approved and
  proven to contain no personal data. Never store customer uploads or tokens.
- Empty setup suites are allowed, not evidence that unbuilt features work.
