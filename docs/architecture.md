# Architecture: Personalized Gifts E-commerce Store

Nov 14, 2026 · @Parth Chauhan

## Overview

The store is one Next.js application backed by a Postgres database and file storage. Customers upload a photo, preview it on the product, pay in US dollars through Razorpay, and track their orders.

Fulfilment is manual at launch. CanvasChamp offers no API until order volume grows, so paid orders appear in the admin area and the client's employee places each one on CanvasChamp by hand, then records the tracking number. Customer support is also handled manually.

Scope: a custom-built store (not Shopify), 14 products at launch, some with sub-products such as wall canvas, US customers, and a preview that shows the customer's photo on the product itself, with no room mockups.

## System architecture

&#91;embedded content: architecture · 4 app parts, 4 services\]

Customers and admin staff use one Next.js app, which talks to a database, file storage, Razorpay and an email service. CanvasChamp is not connected: staff place orders there by hand.

## Tech stack

One Next.js app handles the storefront, customizer, admin and server code, so there is a single deployment to run.

| Layer | Choice | Notes |
| --- | --- | --- |
| Frontend | Next.js (App Router), TypeScript, Tailwind CSS | Storefront, customizer and admin in one app |
| Customizer | Canvas library (Konva or Fabric.js) | Crop, position and preview the photo on a product template |
| Database | Postgres (Supabase) | Hosted, with daily backups |
| Data access | Drizzle | Tables defined in code, with migrations |
| File storage | Supabase Storage | Public bucket for product images, private buckets for customer files |
| Login | Auth.js (email link or Google) | No customer passwords stored; role check for admin |
| Payments | Razorpay Standard Checkout (PayPal added after launch) | USD must be enabled on the Razorpay account; a webhook confirms payment |
| Image processing | sharp (server side) | Builds print-ready files from the original upload |
| Email | Resend | Order confirmation and shipped emails |
| Hosting | Vercel Pro | Vercel's free Hobby plan is non-commercial only |
| Background jobs | Inngest | Builds print files and sends emails outside the webhook, with automatic retries |
| Monitoring | Sentry and uptime checks | Alerts on errors and downtime |

## Data model

The database has the tables below, plus the Auth.js tables (accounts, sessions and verification tokens). Money is stored as whole cents, and every table has an id and a created date.

### customers

| Field | Notes |
| --- | --- |
| email | Unique; used for login and order matching |
| name, phone | Phone optional&#32; |
| deleted\_at | Set when a customer asks to be deleted; their personal data is then erased |

### addresses

| Field | Notes |
| --- | --- |
| customer\_id | Empty for guest checkout |
| name, line1, line2, city, state, postal\_code, country, phone | Shipping details |

### categories

| Field | Notes |
| --- | --- |
| slug, name | Unique; four fixed launch categories, admins may add more |
| description, sort\_order | Shown on the storefront, in sort order |
| active | Hides a category and its products without deleting them |

### products

| Field | Notes |
| --- | --- |
| category\_id | The one category the product belongs to |
| slug | Unique, used in the page address |
| name, description | Shown on the product page |
| product\_type | For example canvas or acrylic; picks the preview template |
| purchase\_mode | `buy` (default): priced sizes, customization and checkout. `quote` (for example statues): no sizes or price; customers send a requirement form. A quote product never has an active size, and a product with an active size cannot become a quote product (enforced in the database) |
| image\_keys | Addresses of product images in storage |
| active, sort\_order | Hides a product without deleting it; order within its category |
| compare\_at\_enabled | Off by default. Only when it is on may the storefront show the crossed-out reference price of this product's sizes. Switching it on needs a compare-at price on every active size, and a later size write that would leave a gap is refused rather than switching it back off |

### product\_sizes

| Field | Notes |
| --- | --- |
| product\_id | Links to the product; an active size must belong to a `buy` product |
| label, width\_in, height\_in | For example 12 x 16 in; used for the resolution check |
| price\_usd\_cents | Price for this size; this is what the customer pays |
| compare\_at\_price\_usd\_cents | Optional crossed-out reference price, always above `price_usd_cents` and at most $10,000 (enforced in the database). Empty means the size has none. The discount percentage is calculated when the page is read and never stored |
| attributes | Option name to value (for example shape or pack) for storefront selectors; never used to calculate a price |
| active, sort\_order | Archives a size without deleting it; display order |

### designs

| Field | Notes |
| --- | --- |
| product\_size\_id | The size being customized |
| customer\_id, guest\_session\_id | Who owns the design; every read checks that it matches the logged-in customer or the guest session |
| original\_file\_key, preview\_file\_key, print\_file\_key | Addresses of the three files in storage |
| edit\_settings | Crop, zoom and rotation, saved as JSON |

### orders

| Field | Notes |
| --- | --- |
| order\_number | Short number shown to the customer |
| guest\_lookup\_token | Random token in the guest's order link, so a guest can open only their own order |
| customer\_id, email | Customer is empty for guests |
| shipping\_address | Copied at purchase time |
| status | pending\_payment, paid, sent\_to\_canvaschamp, shipped, delivered, cancelled, refunded |
| subtotal, shipping, tax, total (cents) | Totals in USD |
| canvaschamp\_ref, carrier, tracking\_number | Filled in by staff during manual fulfilment |

### order\_items

| Field | Notes |
| --- | --- |
| order\_id, design\_id | Links the item to its order and design |
| product\_name, size\_label, unit\_price\_usd\_cents, quantity | Copied at purchase time, so later edits do not change old orders |

### payments

| Field | Notes |
| --- | --- |
| order\_id, provider | Razorpay or PayPal |
| refund\_amount\_usd\_cents, refunded\_at | Filled in when a refund is made. provider\_payment\_id must be unique, so a repeated webhook cannot create a second payment |
| provider\_order\_id, provider\_payment\_id, status, amount\_usd\_cents | Card details are never stored |

### order\_notes

| Field | Notes |
| --- | --- |
| order\_id, author, note | Support and fulfilment notes from staff |
| status\_after | Records each status change |

### admin\_users

| Field | Notes |
| --- | --- |
| email, role | Role is admin or staff |

### product\_templates

| Field | Notes |
| --- | --- |
| product\_id, variant\_label | The product and its sub-product, for example wall canvas or gallery-wrap canvas |
| template\_image\_key | The product image the customer's photo is placed on in the preview |
| print\_area, bleed\_px, edge\_mode | Where the photo goes, the extra print margin, and whether canvas edges wrap or mirror |
| product\_size\_id | Optional size of the same product; empty means the template applies to every size |
| active, sort\_order | Archives a template without deleting it; display order |

### admin\_audit\_log

| Field | Notes |
| --- | --- |
| admin\_user\_id, actor\_role | The staff member or admin who made the change |
| action, entity\_type, entity\_id | What changed, for example size.update on one product size |
| changes | Changed fields with old and new values; never personal data |
| created\_at | Set by the database; entries are never changed or deleted |

### webhook\_events

| Field | Notes |
| --- | --- |
| provider, provider\_event\_id | Unique together; an event already seen is ignored |
| payload, received\_at, processed\_at | The raw event, kept for debugging and replay |

### order\_status\_history

| Field | Notes |
| --- | --- |
| order\_id, from\_status, to\_status | Every status change, in order |
| changed\_by, changed\_at | The staff member or the system that made the change |

### contact\_messages

| Field | Notes |
| --- | --- |
| name, email, message | What the customer sent through the contact form |
| order\_id, status | Optional link to an order, and whether staff have replied |

## File storage

Files live in four buckets, and the database stores only each file's key (its address in storage).

| Bucket | Contents | Access |
| --- | --- | --- |
| product-images | Product photos shown on the site | Public read, admin write |
| customer-originals | Photos exactly as uploaded | Private; customer uploads through a signed link, admin reads |
| customer-previews | Preview images shown in the cart and emails | Private; short-lived signed links |
| print-files | Print-ready files built by the server | Private; admin only |

Files for one design share a folder, for example `designs/{design_id}/original`, `preview` and `print`.

- Accept JPG and PNG, and convert iPhone HEIC photos to JPG on upload.
- Set a maximum file size and a minimum pixel size per product size, and warn the customer when a photo is too small.
- Agree with the client how long originals are kept after delivery, and delete them on request.
- Delete uploads that never became an order after 7 days.
- Check the real file type on the server, re-encode the photo and remove its location and camera data (EXIF) before keeping it.

## API endpoints

The cart stays in the customer's browser until checkout, so it needs no endpoint or table.

| Method | Path | Purpose | Access |
| --- | --- | --- | --- |
| GET | /api/products | List products and sizes | Public |
| POST | /api/uploads | Issue a signed upload link for a photo | Customer or guest session |
| POST | /api/designs | Save a design (settings and file keys) | Customer or guest session |
| POST | /api/checkout | Take only product size, design and quantity; recalculate all prices on the server; create a pending order and a Razorpay order | Customer or guest session |
| POST | /api/webhooks/razorpay | Verify the signature, record the event, mark the order paid and queue the print file and email jobs | Razorpay, signature verified |
| GET | /api/orders | Order history | Logged-in customer |
| GET | /api/orders/\[id\] | Order detail and status | Order owner, or a guest with the order link token |
| POST | /api/contact | Save a support message and email it to staff | Public, rate limited |
| GET | /api/admin/orders | List orders by status | Admin or staff |
| GET | /api/admin/orders/\[id\] | Order detail with address and print file link | Admin or staff |
| PATCH | /api/admin/orders/\[id\] | Update status, CanvasChamp reference, tracking and notes | Admin or staff |
| GET | /api/admin/categories | List categories, including archived | Admin or staff |
| PATCH | /api/admin/categories/\[id\] | Edit or archive a category | Admin |
| GET | /api/admin/products | List products, including archived | Admin or staff |
| POST | /api/admin/products | Create an inactive product | Admin |
| GET | /api/admin/products/\[id\] | Get one product with its sizes and templates | Admin or staff |
| PATCH | /api/admin/products/\[id\] | Edit or archive a product | Admin |
| POST | /api/admin/products/\[id\]/sizes | Create a product size | Admin |
| PATCH | /api/admin/products/\[id\]/sizes/\[sizeId\] | Edit or archive a size | Admin |
| POST | /api/admin/products/\[id\]/templates | Create a product template | Admin |
| PATCH | /api/admin/products/\[id\]/templates/\[templateId\] | Edit or archive a template | Admin |
| POST | /api/admin/mfa/enroll | Start two-factor enrolment (pending encrypted secret) | Admin or staff, signed in (MFA not required) |
| POST | /api/admin/mfa/confirm | Confirm enrolment with a code, enable MFA, verify the session | Admin or staff, signed in (MFA not required) |
| POST | /api/admin/mfa/verify | Verify a TOTP or recovery code for the session | Admin or staff, signed in (MFA not required) |
| POST | /api/admin/mfa/reset | Turn off the caller's own MFA (needs a fresh code) | Admin, MFA-verified |

## Key flows

### Customize

1. The customer picks a product and a size.
2. The browser asks for a signed upload link and sends the photo straight to private storage.
3. The customizer shows the crop and preview on the product template, and warns if the photo's resolution is too low.
4. The design (settings plus file keys) is saved and the item goes into the cart.

### Checkout and payment

1. The customer enters shipping details and clicks pay.
2. The server creates an order as pending payment and a matching Razorpay order in USD.
3. The customer pays in Razorpay's checkout.
4. Razorpay calls the webhook. The server verifies the signature, ignores events it has already seen, marks the order paid and returns quickly.
5. A background job builds the print file from the original, saves its key and sends the confirmation email, retrying if it fails.

### Manual fulfilment and support

1. A paid order appears in the admin with the status Paid.
2. The employee downloads the print file, copies the address and places the order on CanvasChamp.
3. The employee enters the CanvasChamp reference and sets the status to Sent to CanvasChamp.
4. When it ships, the employee enters the tracking number and sets the status to Shipped. The customer gets an email.
5. Support notes are saved on the order. Refunds are made from the Razorpay dashboard, and the order is marked Refunded.

## Security and privacy

The store holds customers' photos and addresses, so these rules apply from the first build.

- Secret keys (database, storage, Razorpay) stay on the server in environment variables, never in browser code or the repository.
- Only the verified webhook confirms payment, never the browser.
- Card details never reach the store; only the provider's IDs and status are saved.
- `/admin` and `/api/admin/*` require a login and a role check on every request.
- Customer files are private, and admin downloads use short-lived signed links.
- Uploads are limited by type and size, and the upload and contact endpoints are rate limited.
- Photos are personal data: set a retention period, delete on request, and state both in the privacy policy. Check US privacy requirements with a professional.
- Take daily database backups, and test a restore once before launch.
- Put a captcha on the contact form, and keep rate-limit counters in Upstash.
- Add security headers, automatic dependency scanning, and a database user with minimum permissions (turn on row-level security if Supabase is used). Never write personal data to logs.
- Order status moves only along allowed steps, and only the server can set an order to paid.
- Admin and staff accounts use two-factor login.

## Environments and deployment

Three environments run side by side, each with its own database, buckets and keys, so test orders never touch live data.

| Environment | Purpose | Payments |
| --- | --- | --- |
| Development | Developers' machines | Razorpay test mode |
| Staging | Client reviews and full test orders | Razorpay test mode |
| Live | Real customers | Razorpay live mode |

Each environment needs these variables: `DATABASE_URL`, `STORAGE_URL`, `STORAGE_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `EMAIL_API_KEY`, `AUTH_SECRET` and `APP_URL`.

Sign-in also needs `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` (the Google OAuth client ID and secret used for Google sign-in, which staff and admins must use) and `EMAIL_FROM` (the sender of sign-in emails, either a bare address or `Name <address>`, with no line breaks).

Admin two-factor login also needs `TWO_FACTOR_ENCRYPTION_KEY` (required, server-only: the current 32-byte key, base64-encoded, that encrypts TOTP secrets) and optionally `TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS` (the prior 32-byte base64 key, decrypt-only, set only during a key rotation and never equal to the current key). `ADMIN_MFA_ENFORCED` and `TWO_FACTOR_ALLOW_LEGACY_V1` are retired and not supported: MFA is always enforced, and real production startup fails if either is set to a weakening value.

Also add `SENTRY_DSN`, `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.

Large print files may exceed serverless time and memory limits. Check this early, and if needed run print-file generation as a background job or on a small server.

## Build order

The store is built in seven phases, each ending with something that can be tested.

Build one product completely first (upload, preview, checkout, admin), then add the other 13 as configuration of the same engine. This keeps a tight timeline safe.

1. Foundation: repository, three environments, database tables, storage buckets and login.
2. Catalogue: product pages, sizes and prices, and product management in the admin.
3. Customizer: photo upload, crop and preview on product templates, and the resolution warning.
4. Checkout: shipping form, Razorpay in test mode, the webhook and order emails.
5. Admin and fulfilment: order list, print file download, status updates and tracking.
6. Hardening: security checks, backups, test orders on staging and client review.
7. Launch: live keys, domain, monitoring and one live test order.

## Open questions

These answers from the client decide parts of the build.

- [ ] CanvasChamp print requirements: file format, bleed, edge wrap and minimum resolution
- [ ] Should canvas edges show a wrapped or mirrored image in the preview?
- [ ] Allowed upload types, maximum file size, and whether low-resolution photos get a warning or a block
- [ ] Does the customer approve a proof, and does staff check each design before ordering?
- [ ] US shipping rates and sales tax handling
- [ ] Razorpay and PayPal account readiness: business registration, IEC and bank account
- [ ] How long customer photos are kept after delivery
- [ ] Brand name, logo and domain
- [ ] Domain access, so email can be verified (SPF and DKIM); this blocks launch emails
- [ ] Business pages Razorpay needs (privacy, terms, refund policy), and the policy on personalized items being non-refundable
