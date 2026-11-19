# Feature UI

- Follow root `AGENTS.md`. Keep each feature's UI, UI-only state/logic, and tests
  together. All business logic belongs in `src/server/services`.
- Prefer Server Components. Use `"use client"` only where interactivity needs
  it; isolate Konva and other browser-only work behind small client boundaries.
- Never import database modules or server secrets. Never calculate authoritative
  prices, totals, payment status, or access rights in components.
- Design mobile first with Tailwind utilities and shared tokens. Reuse existing
  composition patterns; do not add dependencies without explicit approval.
- Use semantic elements, labels, accessible names, visible focus, keyboard
  access, and appropriate announcements. Provide loading, empty, and error states.
- Use `next/image` with dimensions and sizes. Protect private image URLs and
  avoid unnecessary image downloads or client bundles.
- Colocate Vitest tests for UI state and logic. Add Playwright coverage for
  customer-visible flows after those features are approved.
