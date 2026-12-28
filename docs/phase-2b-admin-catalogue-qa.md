# Phase 2B — Admin Catalogue UI Local Integration QA Checklist

> **Status: UNEXECUTED.** This checklist is prepared for Parth to run local integration QA against the stacked Phase 2B branches (`phase-2b-admin-shell-categories` → `phase-2b-admin-product-editor` → `phase-2b-admin-media-pricing`). Only offline automated checks (Vitest unit/markup tests, strict TypeScript, ESLint, Prettier, `git diff --check`, and offline `next build`) and earlier `MOCK_MODE=true` shell checks have been run. **No live or authenticated integration tests have been executed yet.**

> **Security / access policy:** MFA is **not implemented yet** (Phase 6 ship blocker). `requireStaffOrAdmin()` reports `twoFactorVerified` without enforcing it, and the codebase has no developer-only email allowlist. **Until MFA ships, only developer accounts may receive an enabled `admin_users` row. Robin's account must remain unprovisioned (or `disabled_at IS NOT NULL`) until Phase 6.**

All API paths, request rules, and expected status/error codes below are verified against `docs/api-contract.md` and the existing Phase 2a route handlers on `origin/main` (`c726a56`). No `DELETE` endpoints exist for admin catalogue resources, and `POST /api/admin/categories` is `deferred`.

---

## 0. Local Environment Prerequisites (Parth)

- [ ] Migrations `0000_mm_app_role.sql` through `0007_sizes_compare_at_price.sql` applied to local/test Postgres DB (`DATABASE_URL`).
- [ ] Four fixed categories from `0004_catalogue_categories.sql` present and active: `canvas-wall-art`, `posters-framed-prints`, `home-lifestyle`, `personalized-gifts`.
- [ ] Storage buckets provisioned via `node scripts/setup-storage.mjs --confirm` (`product-images` public; `customer-originals`, `customer-previews`, `print-files` private).
- [ ] `APP_URL` matches the exact browser origin (no trailing slash, exact case, no explicit default port) so same-origin checks pass on `POST`/`PATCH`.
- [ ] `STORAGE_URL` matches the bucket origin so `next.config.ts` allows `/_next/image` optimization from `/storage/v1/object/public/product-images/**`.
- [ ] Upstash Redis reachable within `2000 ms` (`LIMITER_TIMEOUT_MS`) for upload rate limiting (`30` uploads / `10 m` per admin).
- [ ] Google OAuth configured with redirect URI `<APP_URL>/api/auth/callback/google` and `MOCK_MODE` unset/empty.
- [ ] Test accounts prepared (developer accounts only; do **not** provision Robin):
  - [ ] One enabled `admin_users` row with `role = 'admin'` (`disabled_at IS NULL`)
  - [ ] One enabled `admin_users` row with `role = 'staff'` (`disabled_at IS NULL`)
  - [ ] One regular customer Google account with no `admin_users` row
- [ ] After inserting or updating any `admin_users` row, sign out and sign back in with Google so `session.createdAt > admin.updatedAt`.

---

## 1. Authentication & Authorization

- [ ] **Unauthenticated access:** Visit `/admin`, `/admin/categories`, `/admin/products`, `/admin/products/new`, `/admin/products/[id]` while signed out → UI renders unauthenticated state (`AdminAccessState`).
- [ ] **Unauthenticated API calls:** `GET /api/admin/categories`, `GET /api/admin/products`, `GET /api/admin/products/[id]` return `401` (`unauthenticated`) without reading request body.
- [ ] **Regular customer denied:** Sign in as a customer with no `admin_users` row → `/admin/**` renders forbidden state; all `/api/admin/**` routes return `403` (`forbidden`).
- [ ] **Developer admin sign-in (Google):** Sign in via Google with enabled `role = 'admin'` row → `/admin` loads with `Admin` badge. Email-link sign-in for that address is suppressed.
- [ ] **Developer-only policy check:** Confirm Robin's account has **no** enabled row in `admin_users` (note: this is enforced operationally via provisioning, not by a code allowlist).
- [ ] **MFA notice visible:** While `twoFactorVerifiedAt` is `null`, the amber `Developer / staging notice` banner appears at the top of `/admin/**`.
- [ ] **Same-origin enforcement on writes:** Direct `POST`/`PATCH` with missing, `null`, or mismatched `Origin` header returns `403` (`forbidden`).
- [ ] **Stale role grant / 12h expiry:** Session with `session.createdAt <= admin.updatedAt` or age `>= 12 hours` returns `401` (`unauthenticated`).

---

## 2. Staff Read-Only Enforcement

- [ ] Sign in via Google with enabled `role = 'staff'` row → header badge shows `Staff · Read-only`.
- [ ] `GET /api/admin/categories`, `GET /api/admin/products`, and `GET /api/admin/products/[id]` return `200`, including archived records and raw storage keys.
- [ ] UI hides all mutation controls across `/admin`, `/admin/categories`, `/admin/products`, `/admin/products/new`, and `/admin/products/[id]` (no New product, Save changes, Edit, Archive, Restore, Upload image, Add size, Add template).
- [ ] Direct `POST`/`PATCH` calls as staff to any Phase 2a admin write route return `403` (`forbidden`).

---

## 3. Categories CRUD / Archive / Restore

- [ ] `GET /api/admin/categories` returns `200` with all four fixed categories (including archived if any).
- [ ] Edit name, multi-line description (`\n`), and sort order via `PATCH /api/admin/categories/[id]` → returns `200` with new `updatedAt`, persists on reload, writes `admin_audit_log` row. Slug stays immutable.
- [ ] Rename category to match another category's name → `409` (`name_taken`) with clear error feedback.
- [ ] Attempt to archive (`active: false`) a category that still has an active product → `409` (`rule_violation`).
- [ ] Archive a category with no active products, then restore it (`active: true`) → `200` both times; archived badge toggles properly.
- [ ] Submit no-op save (no fields changed) → UI shows `"No changes to save."` (API also returns `200` with unchanged `updatedAt` and no audit row if sent directly).

---

## 4. Product Create / Edit / Activation

- [ ] `GET /api/admin/products` with `category=<slug>` and `status=active|archived|all` filters updates the list properly (`200`).
- [ ] Client-side search narrows displayed products without mutating server records; empty filtered result shows reset control.
- [ ] Unknown/repeated/malformed query param on `GET /api/admin/products` returns `400` (`invalid_input`).
- [ ] Create `buy` product on `/admin/products/new` (`POST /api/admin/products`) → `201`, created with `active: false`, `compareAtEnabled: false`, `imageKeys: []`, redirects to `/admin/products/[id]`.
- [ ] Create/edit with duplicate slug → `409` (`slug_taken`).
- [ ] Edit name, slug, description (CRLF normalized to `\n`), productType, sortOrder (`PATCH /api/admin/products/[id]`) → `200`, new `updatedAt`.
- [ ] Attempt to activate a `buy` product missing an active category, image, or active size → `409` (`rule_violation`); activation checklist reflects missing items.
- [ ] Activate a `buy` product with active category, ≥1 image, and ≥1 active size → `200`; appears on public `GET /api/products/[slug]`.
- [ ] Move an active product to an archived category → `409` (`rule_violation`).
- [ ] Visit `/admin/products/<invalid-or-unknown-uuid>` → `GET /api/admin/products/[id]` returns `404` (`not_found`), UI shows `"Product not found"`.

---

## 5. Gallery Upload / Reorder / Removal

- [ ] Upload valid JPEG, PNG, or WebP (`<= 8 MB`, shortest side `>= 1200 px`) with `purpose="gallery"` to `POST /api/admin/products/[id]/images` → `201` `AdminProductDetail`, stored as WebP at `products/{productId}/{uuid}.webp`, EXIF stripped, rendered via `next/image`, `updatedAt` bumped, audit action `product.images_update`.
- [ ] **Polish regression (Defect 1):** Edit product Name/Description **without saving**, then upload, reorder, or remove a gallery image → unsaved form edits stay intact; **Save changes** and **Reload latest** are disabled while gallery mutation is running; saving afterwards uses the refreshed `updatedAt` and omits `imageKeys` → `200`.
- [ ] Upload an 11th gallery image → `409` (`rule_violation`).
- [ ] Reject non-image/SVG/GIF (`415 unsupported_media_type`), shortest side `< 1200 px` or animated/corrupt image (`400 invalid_input`), or file `> 8 MB` / body `> 8.5 MB` (`413 payload_too_large`).
- [ ] Reorder images via `PATCH /api/admin/products/[id]` (`imageKeys`) → `200`, order persists across reload, new `updatedAt`.
- [ ] Remove one non-last image via `PATCH /api/admin/products/[id]` (`imageKeys`) → `200`.
- [ ] Remove the last image of an active product → `409` (`rule_violation`).
- [ ] Direct `PATCH` with duplicate key (`400 invalid_input`) or unattached key (`409 rule_violation`).

---

## 6. Sizes, Pricing, Attributes & Compare-At Pricing

- [ ] Create size (`POST /api/admin/products/[id]/sizes`) with decimal price input (e.g. `49.99` → `4999` cents) and dimensions (`widthIn`, `heightIn`) → `201` `AdminSize`, authoritative USD integer cents stored.
- [ ] Add/edit/remove size `attributes` (up to 8 entries, lowercase `[a-z0-9_]{1,32}`, values 1–64 plain chars) → `200`/`201`. Reject reserved names (`__proto__`, `constructor`, `prototype`), uppercase keys, or `> 8` entries (`400 invalid_input`).
- [ ] Duplicate size label on the same product → `409` (`label_taken`).
- [ ] Enter compare-at price `<=` price, or raise price to `>=` compare-at price → rejected with `400` (`invalid_input`).
- [ ] Verify displayed discount percentage matches integer floor formula `floor((compareAt - price) * 100 / compareAt)` (e.g. `8700` / `10000` → `13%`).
- [ ] Toggle `compareAtEnabled: true` via `PATCH /api/admin/products/[id]` when any active size lacks a compare-at price → `409` (`rule_violation`).
- [ ] Toggle `compareAtEnabled: true` when every active size has a compare-at price → `200`; public `GET /api/products/[slug]` includes `compareAtUsdCents` and `discountPercent`.
- [ ] While `compareAtEnabled: true`, removing a size's compare-at price or restoring an archived size without one → `409` (`rule_violation`).
- [ ] Archive last active size of an active `buy` product → `409` (`rule_violation`).
- [ ] Edit and archive/restore size (`PATCH /api/admin/products/[id]/sizes/[sizeId]`) → `200`, new `updatedAt`.

---

## 7. Quote-Mode Product Rules

- [ ] Create product with `purchaseMode: "quote"` (`POST /api/admin/products`) → `201`, `active: false`; UI shows quote-mode notices in Sizes and Templates editors.
- [ ] Activate quote product with active category + ≥1 gallery image and zero sizes → `200`; public `GET /api/products/[slug]` lists `sizes: []` and `GET /api/categories` returns `fromPriceUsdCents: null`.
- [ ] Attempt size create (`POST .../sizes`), archived size restore (`PATCH .../sizes/[sizeId]`), template create (`POST .../templates`), or template image upload (`POST .../images` with `purpose="template"`) on a quote product → `409` (`rule_violation`).
- [ ] Attempt to switch `purchaseMode` while product has ≥1 active size → `409` (`rule_violation`) (UI select is also disabled).

---

## 8. Template Upload / Edit / Archive / Restore

- [ ] Upload template PNG (`purpose="template"`) larger than `2400 px` longest side → `201` `{ key, url, width, height, downscaled: true }`, product `updatedAt` unchanged, amber downscaled warning and print-area overlay preview appear, `x`/`y` reset to `0`, `width`/`height` set to stored dimensions.
- [ ] **Polish regression (Defect 2):** Upload a second replacement template PNG with different dimensions while fields are populated → `x`/`y` reset to `0` and `width`/`height` update to the new stored dimensions; manually edit dimensions then click **Reset to stored dimensions** to restore them.
- [ ] **Polish regression (Defect 4):** Leave required numeric field empty (must **not** coerce to `0`), enter `thicknessMm` with `> 2` decimals (e.g. `3.141`), or enter print area exceeding stored image bounds → specific field-level validation error shown before submitting.
- [ ] Create template with `sizeId: null` (all sizes) or a valid product size (`POST /api/admin/products/[id]/templates`) → `201` `AdminTemplate`.
- [ ] Duplicate `variantLabel` for same `sizeId` (or both `null`) → `409` (`label_taken`).
- [ ] Edit and archive/restore template (`PATCH /api/admin/products/[id]/templates/[templateId]`) → `200`, new `updatedAt`.
- [ ] Direct `PATCH` with `sizeId` or `templateId` belonging to another product → `404` (`not_found`) (and `sizeId` in body belonging to another product → `400 invalid_input`).
- [ ] Confirm pre-existing saved templates (without fresh upload) do not guess natural dimensions for the overlay preview.

---

## 9. Optimistic Concurrency & `stale_write`

- [ ] Open the same category, product, size, and template in two browser tabs; save in Tab A, then save in Tab B using the stale `expectedUpdatedAt` → `409` (`stale_write`), UI shows safe stale-write message and **Reload latest** button; clicking reload fetches latest `updatedAt` and allows saving.
- [ ] Load product detail form, upload a gallery image in another tab, then save the old form → `409` (`stale_write`).

---

## 10. Validation, Rate Limiting & Error Handling

- [ ] Exceed 30 uploads in 10 minutes as one admin → `429` (`rate_limited`), safe retry-later message shown.
- [ ] Simulate Upstash failure/timeout → `503` (`service_unavailable`, fails closed).
- [ ] Wrong `Content-Type` (`text/plain` on JSON endpoint, or `application/json` on upload endpoint) → `415` (`unsupported_media_type`).
- [ ] JSON body `> 64 KB` or multipart body `> 8.5 MB` → `413` (`payload_too_large`).
- [ ] Unknown key in JSON body (e.g. `currency`, `productId`, or `slug` on category) → `400` (`invalid_input`).
- [ ] **Polish regression (Defect 3):** Block/fail `GET /api/admin/categories` while `GET /api/admin/products` succeeds on `/admin/products` → non-blocking amber `role="alert"` warning with **Retry categories** appears; product list stays usable and does **not** claim no categories exist.

---

## 11. Responsive Layouts & Keyboard Accessibility

- [ ] Verify `/admin`, `/admin/categories`, `/admin/products`, `/admin/products/new`, and `/admin/products/[id]` at `320px`, `390px`, `768px`, and `1280px` → no horizontal overflow, readable tables/forms, non-overlapping action buttons.
- [ ] Keyboard-only Tab navigation across admin nav (`aria-current="page"` on active route), filter controls, forms, file inputs, and action buttons → `:focus-visible` outlines remain unclipped and clearly visible.
- [ ] Semantic / screen-reader check: labels bound to inputs, `role="alert"` on errors/downscaled warnings/category-load warning, `role="status"` on success banners, `aria-busy="true"` on loading states, `aria-label="Print area preview"` on template preview.

---

## Sign-off

- Executed by: ____________________
- Date: ____________________
- Branch / commit tested: ____________________
- Notes / defects filed: ____________________
