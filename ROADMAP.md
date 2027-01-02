# Project roadmap: Personalized Gifts Store

Source of truth for scope is `docs/architecture.md`. API shapes are in `docs/api-contract.md`.
This file lists the build phases, who owns each part, and the branch names.

Rules for every phase: one branch and pull request per piece of work, plan first, tests before code,
no new dependency without approval, all checks green before merge, each pull request reviewed by the
other developer, demo on staging before moving on.

Target launch: second week of December 2026 (to be reconfirmed with the client; see "Schedule risk").

---

## Team and ownership

| Area                                                                                                         | Owner               |
| ------------------------------------------------------------------------------------------------------------ | ------------------- |
| Database, migrations, auth, storage, APIs, payments, webhooks, background jobs, emails, security             | Parth (backend)     |
| Customizer engine and live preview (Konva), print-file job, 3D viewer                                        | Parth               |
| Storefront pages, layout, design system, cart and checkout pages, account pages, admin screens, policy pages | Teammate (frontend) |
| Page around the customizer (layout, size picker, buttons, mobile layout)                                     | Teammate            |

Working rules:

- Backend code lives in `src/server` and API routes; UI lives in `src/app` pages and `src/features/*/ui`. A `CODEOWNERS` file enforces this.
- The branch ruleset requires 1 approval, so each developer reviews the other's pull requests. Aim to review within a few hours.
- Only the backend owner runs migrations and touches the shared Supabase project. The frontend runs on mock data and needs no secrets.
- The API contract (`docs/api-contract.md`) is agreed before a frontend piece starts. Request and response shapes are the Zod schemas in `src/server/validators`, imported by both sides.
- Merge `main` into your branch often. Both sides touch `package.json` and `pnpm-lock.yaml`; whoever merges second resolves conflicts.
- Branches from `main`; never commit to `main`.

---

## Phase 1: Foundation (backend)

**Branches:** `phase-1a-database`, then `phase-1b-auth-storage`
**Goal:** a secure base that every later phase builds on.

Build:

- Drizzle schema and migrations for all tables (customers as the Auth.js user table, accounts, sessions, verification tokens, admin_users, addresses, products, product_sizes, product_templates, designs, orders, order_items, payments, webhook_events, order_status_history, order_notes, contact_messages)
- Unique constraints (payments `provider_payment_id`, webhook events, product slug); money as integer cents with currency; `designs` has customer or guest owner and a nullable `product_template_id`; `orders` has a hashed guest lookup token
- Row-level security with a least-privilege `mm_app` role; migrations run as owner through a separate connection
- Four storage buckets and a typed signed-URL service
- Auth.js v4 with an in-repo Drizzle adapter, Google login, email link, guest sessions, admin and staff role checks, two-factor readiness

Done when:

- Migrations run from an empty database
- Tests prove a customer cannot read another customer's data, guests see only their own, staff cannot use admin-only actions
- Private files are not publicly readable; signed URLs expire
- Lint, typecheck, tests and build pass in CI

**Frontend meanwhile (teammate):** set up the machine, read `AGENTS.md`, review pull requests, create the design system (colours, fonts, spacing, base components) and a mock-data layer on `phase-2b-storefront-ui`.

---

## Phase 2: Catalogue and admin products

**Backend:** `phase-2a-catalogue-api` (Parth)

- Product, size and template read APIs; admin create and edit APIs with role checks; USD prices only from the database; seed with real data once supplied
- Admin product API must validate `print_area` and template data at save time
- Backlog: orphan object cleanup for the `product-images` bucket (removed images and failed-upload orphans)

**Frontend:** `phase-2b-storefront-ui` (teammate)

- Home, product listing, product detail shell, layout and navigation, mobile first; admin product screens; built on mock data first, switched to real endpoints as 2a merges

Done when: admin can add and edit a product, the storefront shows it on phone and desktop, only admins can change products (tested).
Client demo: browse the catalogue on staging.

---

## Phase 3: Customizer and live preview (mostly Parth)

**Backend and preview (Parth):**

- `phase-3a-upload-and-validation`: signed upload, real file-type check, re-encode, EXIF removal
- `phase-3b-customizer-first-product`: Konva crop, position and live preview on one product; resolution check; save design
- `phase-3c-print-file-job`: server-side print file from the original, as a background job
- `phase-3d-remaining-products`: the other 13 products as configuration of the same engine
- `phase-3e-3d-viewer`: floating, turnable 3D view for flat products (Three.js, needs dependency approval; separate change request)

**Frontend (teammate):**

- `phase-3f-product-page-ui`: the product page around the customizer (layout, size picker, buttons, mobile layout, loading and error states)

Done when: a customer can upload, preview, save and re-open a design on every product; the print file matches the saved settings; low-resolution photos are handled as agreed; orphan uploads are deleted after 7 days.
Client demo: customizer on the first product (after 3b), then all 14, then 3D.

---

## Phase 4: Cart, checkout and payments

**Backend (Parth):**

- `phase-4a-checkout-api`: accepts only size, design and quantity; recalculates every price on the server from `product_sizes` (never the client); creates pending order and Razorpay order (USD); adds a database check that an order's total equals the sum of its order items
- `phase-4b-razorpay-webhook`: verify signature, record event, compare the Razorpay amount and currency to `orders.total_usd_cents` before marking paid, return quickly; repeated events ignored
- `phase-4c-jobs-and-emails`: Inngest jobs for print file and order emails (Resend), with retries

**Frontend (teammate):**

- `phase-4d-cart-checkout-ui`: cart in the browser, shipping form, Razorpay checkout button, order confirmation page

Done when: test payments work end to end; wrong amounts, abandoned payments and repeated webhooks are handled (tested); an order becomes paid only through the verified webhook.
Client demo: place a test order on staging.

---

## Phase 5: Orders and fulfilment admin

**Backend:** `phase-5a-orders-api` (Parth): customer and guest order APIs, admin order list and detail, status updates along allowed transitions only with history, CanvasChamp reference and tracking, notes, contact form API with rate limit and captcha, shipped email. Adds a single database function that validates allowed status transitions and writes `order_status_history`; every status change goes through it. Until then, services enforce transitions and history (the database only restricts which columns may change).

**Frontend:** `phase-5b-admin-orders-ui` (teammate): order history and detail, admin order list and detail, print-file download button, status controls, contact page.

**Shipping prerequisite (security):** no admin or staff route ships until both of these are true:

- Two-factor enrolment and verification exist for admin and staff accounts, and are the only way a session gets `two_factor_verified_at`.
- `requireStaffOrAdmin` (and so `requireAdmin`) refuses a session whose `twoFactorVerified` is `false`. The guard now enforces this (fresh MFA verification required, no runtime switch); see [admin MFA](docs/admin-mfa.md). Tests cover refusal of an unverified session and acceptance of a verified one.

This covers every route that uses those guards, including the Phase 2a admin product APIs if they are reachable by real users before Phase 5.

**Two-factor before real access:** two-factor authentication must be enrolled before any non-developer gets admin or staff access.

**Narrow staff permissions (Phase 5):** staff must not be able to set an order to `cancelled` or `refunded`, and must not be able to read all customers and addresses. Limit staff to what fulfilment needs (for example the orders they are working on and the address needed to place each order). Enforce this in the services and the database policies, and cover it with tests.

Done when: staff can take a paid order from Paid to Delivered with every step recorded; invalid status jumps are rejected (tested); the shipping prerequisite above is met.
Client demo: fulfil a test order as the employee would.

---

## Phase 6: Hardening and review (both)

- Security headers, dependency audit, secret scanning, and a final check that two-factor enforcement covers every admin and staff route (enrolment and enforcement themselves are the Phase 5 shipping prerequisite, not deferred to this phase)
- Authorization review of every route; rate limits on login, upload and contact
- Privacy policy, terms, shipping and returns pages (teammate builds, client supplies text); photo retention and delete-on-request; webhook payload purge after 90 days
- Sentry without personal data, uptime checks, backups and one restore test
- SEO basics and Google Analytics
- Full test run: unit, integration, end-to-end, plus manual test on a real phone

Branches: `phase-6a-hardening` (Parth), `phase-6b-policy-pages-polish` (teammate).
Done when all checks pass on staging and the client signs off.

---

## Phase 7: Launch (both)

**Branch:** `phase-7-launch`

- Live keys, Robin's own Razorpay account (USD and international enabled), live database and buckets, domain, email domain verification (SPF and DKIM)
- Vercel Pro in the same US East region as the database
- One real low-value test order, refund it, then go live
- Training session and staff guide; 14 days of bug fixes after launch

---

## Needed from the client (blocks the phases shown)

- Product catalogue, sizes, USD prices, images (Phase 2)
- Brand colours and fonts, brand name, logo, domain (design system now; email and launch later)
- CanvasChamp print requirements: format, bleed, edge treatment, minimum resolution (Phase 3)
- Decisions: proof approval, low-resolution handling, 3D scope and shapes of the 14 products (Phase 3)
- Shipping rates and sales tax approach (Phase 4)
- Razorpay live account with international payments, business registration, IEC, bank account (Phase 7, start now)
- Photo retention period and policy text (Phase 6)

## Schedule risk

Launch in the second week of December is aggressive for 14 customizable products plus 3D. Parallel work helps, but the customizer is on the critical path. Agree with the client early on a smaller first launch (fewer products first, 3D after) if it slips.
