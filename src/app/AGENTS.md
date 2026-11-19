# App Router entry points

- Follow root `AGENTS.md` and the architecture. Keep this directory limited to
  routes, pages, and framework layout/loading/error boundaries.
- Use Server Components by default. Add `"use client"` only for browser APIs,
  event handlers, or interactive state; keep that boundary as small as possible.
- Compose feature UI; call server services when needed. No business rules,
  database queries, pricing, payment decisions, or authorization shortcuts here.
- Each future route/action must validate input and enforce its documented access
  policy through shared authorization helpers.
- Use semantic HTML, visible focus, accessible names, keyboard navigation, and
  announced form errors. Test mobile layouts and loading/empty/error states.
- Use `next/image` with explicit sizing and approved origins. Never turn a
  private customer image into a public URL or log signed URLs.
- Use mobile-first Tailwind utilities and existing design tokens. Keep shared
  CSS outside `src/app`; avoid arbitrary values unless justified.
- CSP uses per-request nonces; preserve dynamic rendering and the proxy boundary.
  Do not add scripts or external origins without a security review.
