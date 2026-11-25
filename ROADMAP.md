# Project roadmap: Personalized Gifts Store

Source of truth for scope is `docs/architecture.md`. This file lists the build phases in order.
Rules for every phase: one branch and pull request per phase, plan first, tests before code,
no new dependency without approval, all checks green before merge, demo on staging before moving on.

Target launch: second week of December 2026.

---

## Phase 1: Foundation

**Goal:** a secure base that every later phase builds on.

Build:

- Drizzle schema for all tables in the architecture doc (including `webhook_events`, `order_status_history`, `contact_messages`, `product_templates`, Auth.js tables) and migrations
- Unique constraints (payments `provider_payment_id`, webhook events, product slug); money as integer cents with currency
- Four storage buckets: `product-images` (public read), `customer-originals`, `customer-previews`, `print-files` (private), with a typed signed-URL service
- Auth.js login (email link and Google), guest sessions, admin and staff role checks
- Row-level security and a least-privilege database user (documented)

Done when:

- Migrations run on the dev database from scratch
- Tests prove a customer cannot read another customer's data and staff cannot use admin-only actions
- Signed URLs expire; private files are not publicly readable
- Lint, typecheck, tests and build pass in CI

---

## Phase 2: Catalogue and admin products

**Goal:** the 14 products and their sub-products exist and can be managed.

Build:

- Product pages and listing (storefront shell: header, footer, mobile-first layout)
- Products, sizes, sub-products (wall canvas and other types), USD prices, template settings
- Admin: create and edit products, sizes and template settings, hide products
- Seed the real catalogue once Robin supplies product data

Done when:

- Admin can add and edit a product; the storefront shows it correctly on phone and desktop
- Only admins can change products (tested)
- Prices come from the database only

Client demo: browse the catalogue on staging.

---

## Phase 3: Customizer and live preview (one product first)

**Goal:** the hardest part, proven on one product, then repeated.

Build:

- Photo upload with signed link, real file-type check, re-encode and EXIF removal
- Crop, zoom and position on the product template; live preview of the customer's photo on the product
- Resolution check against the chosen size (warn or block, as the client decides)
- Save design (edit settings plus file keys), owned by customer or guest session
- Server-side print-file generation from the original (never from the preview), run as a background job
- Then add the other 13 products as configuration of the same engine

Done when:

- A customer can upload, preview, save and re-open a design on every product
- Print file matches the saved settings (tested), and low-resolution photos are handled as agreed
- Orphan uploads are cleaned up automatically after 7 days

Client demo: the customizer on the first product, then on all 14.

---

## Phase 4: Cart, checkout and payments

**Goal:** a customer can pay safely.

Build:

- Cart in the browser; checkout accepts only product size, design and quantity and recalculates all prices on the server
- US shipping form and shipping and tax rules (as decided with the client)
- Razorpay order in USD, Razorpay checkout (test mode)
- Webhook: verify signature, record event (idempotent), mark order paid, queue jobs; returns quickly
- Background jobs (Inngest): print file and order confirmation email, with retries
- Order emails (confirmation, shipped) through Resend

Done when:

- Test payments succeed end to end; a repeated webhook does nothing; wrong amounts and failed or abandoned payments are handled (all tested)
- Order becomes paid only through the verified webhook

Client demo: place a test order on staging.

---

## Phase 5: Orders and fulfilment admin

**Goal:** the client's employee can fulfil orders by hand.

Build:

- Customer order history and order detail (owner or guest token only)
- Admin order list by status; order detail with address and print-file download link
- Status updates along allowed transitions only, with history; CanvasChamp reference, tracking number, notes
- Shipped email to the customer; refund marked from the Razorpay dashboard
- Contact form with rate limiting and captcha; staff email

Done when:

- A paid order can be taken from Paid to Delivered by staff with every step recorded
- Invalid status jumps are rejected (tested)

Client demo: fulfil a test order as the employee would.

---

## Phase 6: Hardening and review

**Goal:** safe to put real customers on.

Build and check:

- Security headers, dependency audit, secret scanning, 2FA for admin accounts
- Authorization review of every route; rate limits on login, upload and contact
- Privacy policy, terms, shipping and returns pages; photo retention and delete-on-request
- Error monitoring (Sentry, no personal data), uptime checks, backups and one restore test
- SEO basics and Google Analytics
- Full test run: unit, integration, end-to-end, plus manual test on a real phone

Done when:

- All checklist items pass on staging; client reviews and signs off

---

## Phase 7: Launch

**Goal:** live store.

- Live keys and Robin's own Razorpay account (USD and international enabled), live database and buckets, domain, email domain verification (SPF and DKIM)
- Production deployment (Vercel Pro) in the same US East region as the database
- One real low-value test order, refund it, then go live
- Training session and staff guide; 14 days of bug fixes after launch

---

## Needed from the client (blocks the phases shown)

- Product catalogue, sizes, USD prices, images (Phase 2)
- CanvasChamp print requirements: format, bleed, edge treatment, minimum resolution (Phase 3)
- Decision: proof approval and low-resolution handling (Phase 3)
- Shipping rates and sales tax approach (Phase 4)
- Razorpay live account with international payments, business registration, IEC, bank account (Phase 7, start now)
- Brand name, logo, domain (Phase 6 and 7)
- Photo retention period and policy text (Phase 6)
