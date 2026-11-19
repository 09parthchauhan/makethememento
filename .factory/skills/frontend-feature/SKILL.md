---
name: frontend-feature
description: Build one approved frontend UI slice using this project's architecture, Server Components, accessibility, Tailwind, and tests. Not permission to begin Phase 1.
---

# Frontend feature checklist

1. Read root and relevant nested `AGENTS.md` files and `docs/architecture.md`.
   Confirm the feature is approved; ask about unclear requirements.
2. Plan one slice on one feature branch. Identify existing UI and patterns to
   reuse. Ask before adding any dependency.
3. Write focused Vitest tests first. Add the appropriate Playwright scenario
   when the slice participates in a complete customer journey.
4. Put UI, UI-only state, and tests in `src/features/<feature>`. Keep `src/app`
   thin and all business rules in server services.
5. Prefer Server Components. Isolate browser-only interaction and Konva behind
   small client boundaries; never import secrets or privileged modules.
6. Check mobile-first Tailwind, semantic HTML, labels, keyboard/focus behavior,
   optimized images, and loading/empty/error states.
7. Check server authorization and Zod validation at each new boundary. Treat
   client prices and payment status as untrusted.
8. Run lint, typecheck, tests, formatting, and build. Update docs and report
   evidence, skipped checks, and risks before requesting review.

Project rules override community skills. Never delete existing code or user work
because a skill says to; add missing tests instead.
