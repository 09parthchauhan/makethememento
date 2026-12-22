# Phase 2a PR 4 plan: admin catalogue API

Branches: split into two PRs, from up-to-date `main` after the `docs/phase-2a-admin-contract` PR merges:
PR 4a (`phase-2a-catalogue-admin-api`, commits 1–8) and PR 4b (`phase-2a-catalogue-admin-api-2`, commits
9–14, after PR 4a merges). Status: APPROVED decisions below; PR 4a (commits 1–8) merged; PR 4b (hardening, sizes, templates, route inventory and docs) built. Every Phase 2a admin endpoint is live except the deferred `POST /api/admin/categories` and the image upload (PR 5). A fresh build session must
read, in order: root `AGENTS.md`, `docs/phase-2a-plan.md`, `docs/api-contract.md` (section "Phase 2a admin
endpoints"), `docs/database-security.md`, then this file. If this file and the contract differ, the
contract wins; stop and ask instead of guessing.

Scope: the admin catalogue JSON API only. No schema, migration, storage, image upload (PR 5) or UI work.
Never run anything against Supabase or a shared database, and never read `.env.local`.

Prerequisite schema PR (needed before commits 7–8 and all size/template commits): a dedicated schema
and public read API PR must merge first to add `products.purchase_mode` (`text not null default 'buy'` with
a `CHECK (purchase_mode in ('buy', 'quote'))`), grant `UPDATE (purchase_mode)` on `products` to `mm_app`,
and update the public read API (`GET /api/categories`, `GET /api/products`, `GET /api/products/[slug]`, and
RLS/queries as needed) so `purchaseMode` is returned, `quote` products expose `sizes: []` and
`fromPriceUsdCents: null`, and active `quote` products are listed publicly without requiring an active size.
Commits 1–6 (http, audit, categories) can proceed immediately; commits 7–8 (products) and all size and
template commits (9–14 in PR 4b) wait for this schema PR.

## 1. Decisions (from the backend owner)

1. Category slugs are immutable. Category PATCH accepts `name`, `description`, `sortOrder`, `active`,
   `expectedUpdatedAt`; `slug` is an unknown key (400). `POST /api/admin/categories` is deferred out of PR 4.
   A duplicate category name gives 409 `name_taken`.
2. Template POST: `sizeId?`, `variantLabel`, `templateImageKey`, `printArea`, `bleedPx`, `edgeMode`
   (required), `thicknessMm?`, `material?`, `sortOrder?`. PATCH: same fields optional, plus `active`
   (archives) and `expectedUpdatedAt`.
3. Bounds: `printArea` integers, `x, y >= 0`, `width, height >= 1`, `x + width <= 2400`,
   `y + height <= 2400`; `bleedPx` 0..300.
4. Limits: name <= 120 (min 1); description 0..2000 characters AND at most 6000 UTF-8 bytes (empty
   allowed; old and new text together must fit the 16 KiB `admin_audit_log.changes` limit); size label
   1..120; variantLabel 1..80; material 1..60; productType `^[a-z0-9_-]{1,40}$`; sortOrder 0..10000;
   priceUsdCents integer 1..1,000,000; widthIn, heightIn, thicknessMm > 0, <= 9999.99, at most 2 decimals
   (matches `numeric(6,2)`).
5. Text fields reject `<`, `>` and control characters U+0000-U+001F and U+007F everywhere. `description`
   may contain `\n` (U+000A) line breaks (`\r` and all other control characters are still rejected). All
   other text fields (`name`, `label`, `variantLabel`, `material`, attribute values) stay single-line.
6. Activation and `purchaseMode` invariants always hold. 409 `rule_violation` for: activating a `buy`
   product without an active size, an image and an active category; activating a `quote` product without an
   image and an active category; moving an active product to an archived category; removing the last image of
   an active product; archiving the last active size of an active `buy` product; changing `purchaseMode`
   while the product has an active size; creating a size (`POST /sizes`) or a template (`POST /templates`)
   for a `quote` product; archiving a category that has an active product. `purchaseMode` defaults to `"buy"` on create when omitted.
7. Request order: guard (401/403), same-origin check (writes), path ids (malformed UUID or foreign child id
   gives 404 `not_found`), Content-Type `application/json` (else 415 `unsupported_media_type`), body cap
   64 KB (413 `payload_too_large`), JSON parse (400 `invalid_input`), strict Zod parse (400).
8. `templateImageKey` must match `templates/{productId}/{uuid}.png` exactly, with `productId` equal to the
   URL product. The storage existence check is PR 5.
9. Audit actions: `category|product|size|template` x `create|update|archive|restore`, plus
   `product.images_update`. Creates record `{ "after": { ... } }`; updates record
   `{ "<field>": { "from": ..., "to": ... } }` for changed fields only. No change, no audit row.
10. `updated_at` on every update is
    `greatest(date_trunc('milliseconds', clock_timestamp()), updated_at + interval '1 millisecond')`;
    staleness is compared at millisecond precision. Add a same-millisecond test and a worst-case audit-size
    test (if it fails, fall back to auditing long text as length plus sha256). `edgeMode` is required on
    admin input. End-to-end activation tests seed `image_keys` directly until PR 5.
11. Response shapes, status codes and no-op behaviour exactly as in `docs/api-contract.md`.

## 2. Files

New unless marked "edit". Every server module is `import "server-only"` except validators.

- `src/server/http/same-origin.ts` + `.test.ts`: `isSameOrigin(request, appUrl)`; compares
  `new URL(origin).origin` with `new URL(env.APP_URL).origin`. Missing, `null` or malformed is false.
- `src/server/http/admin-request.ts` + `.test.ts`: `readJsonBody(request, schema)`: Content-Type media type
  check (415), `Content-Length` > 65,536 (413) and a byte-capped stream read for chunked bodies (413),
  `JSON.parse` (400), `schema.safeParse` (400). `parseId(value)` gives `not_found` for a non-UUID.
- `src/server/http/api-error.ts` (edit): add codes `unauthenticated`, `forbidden`, `slug_taken`,
  `label_taken`, `name_taken`, `stale_write`, `rule_violation`, `payload_too_large`,
  `unsupported_media_type`. Add `adminErrorResponse(error)`: `UnauthenticatedError` -> 401,
  `ForbiddenError` -> 403, `AdminCatalogError` -> its code, anything else -> logs
  `{ event: "admin_catalog_failed", errorType }` only and returns 500. Keep `catalogErrorResponse` as is.
- `src/server/validators/catalog.ts` (edit; `docs/phase-2a-plan.md` requires shapes here): `safeText(min,
max)`, `purchaseModeSchema` (`"buy" | "quote"`), attributes schema, `adminPrintAreaSchema`,
  `expectedUpdatedAt` (`z.iso.datetime()`, UTC `Z`), strict create and PATCH schemas per resource (PATCH
  refines "at least one field besides expectedUpdatedAt"), `templateImageKeySchema(productId)`,
  `adminProductsQuerySchema`, the `auditActionSchema` enum, and output schemas `adminCategorySchema`,
  `productSummarySchema`, `adminSizeSchema`, `adminTemplateSchema`, `adminProductDetailSchema`. Existing
  public schemas updated in the prerequisite schema + public read API PR.
- `src/server/services/admin-catalog-errors.ts`: `AdminCatalogError` with codes `not_found`,
  `invalid_input`, `slug_taken`, `label_taken`, `name_taken`, `stale_write`, `rule_violation`; fixed messages.
- `src/server/services/audit.ts` + `.test.ts`: `auditChanges(before, after)` (deep equality for arrays and
  jsonb), `auditAction(entity, before, after)` (active true->false gives `.archive`, false->true gives
  `.restore`, only `imageKeys` changed gives `product.images_update`, else `.update`), `writeAudit(tx, auth,
...)` that skips empty changes and calls `insertAdminAuditEntry` (never `db.insert(adminAuditLog)`).
- `src/server/services/admin-catalog/shared.ts`: `lockRow` (`select ... for update`), `assertFresh`
  (millisecond compare), `bumpUpdatedAt` SQL fragment (decision 10), `mapDbError` (23505 by constraint name
  to `slug_taken`/`label_taken`/`name_taken`; 23503 on `product_templates_product_size_fk` or
  `products_category_id_*` to `invalid_input`); `activationProblems(product, category, activeSizeCount)`.
- `src/server/services/admin-catalog/{categories,products,sizes,templates}.ts`: one `withDbActor(auth.actor,
...)` transaction per write; reads also run as the caller's actor. Services take the verified
  `StaffOrAdminAuth` and re-check the role (admin for writes) at the boundary.
- Routes (thin: guard, origin, ids, body, service, response), each with a colocated `route.test.ts`:
  `src/app/api/admin/categories/route.ts` (GET), `categories/[id]/route.ts` (PATCH),
  `products/route.ts` (GET, POST), `products/[id]/route.ts` (GET, PATCH),
  `products/[id]/sizes/route.ts` (POST), `products/[id]/sizes/[sizeId]/route.ts` (PATCH),
  `products/[id]/templates/route.ts` (POST), `products/[id]/templates/[templateId]/route.ts` (PATCH).
- `tests/integration/admin-audit.test.ts`, `admin-categories.test.ts`, `admin-products.test.ts`,
  `admin-sizes.test.ts`, `admin-templates.test.ts`: real `withDbActor` on the `_test` database via
  `vi.mock("@/server/db/client")`, exactly as `tests/integration/auth-guards.test.ts` does; mock
  `server-only`, `@/lib/env` and `@supabase/supabase-js` as `public-catalog.test.ts` does.
- `tests/unit/admin-route-inventory.test.ts`.
- Docs (edit): `docs/api-contract.md` statuses to `live`; status line in `docs/phase-2a-plan.md`;
  `docs/architecture.md` line 211 still lists the old `PUT /api/admin/products/[id]`: replace it with the
  Phase 2a admin endpoints.

## 3. Write algorithm

Create: validate references (category exists; `sizeId` belongs to the product), insert with explicit
columns (product `active: false` explicitly, because the column defaults to true), read back, write
`<entity>.create` audit `{ after }`, return the resource. Unique and foreign-key errors go through
`mapDbError`.

PATCH, inside one transaction:

1. `select ... for update` the target row scoped to the URL product; none gives `not_found`.
2. Size writes, product PATCH and template writes also lock the parent product row; category PATCH locks
   the category row. This serializes the activation-invariant checks (decision 6).
3. Compare `expectedUpdatedAt` with the row's `updatedAt` at millisecond precision; different gives
   `stale_write` and nothing is written.
4. Build the after-state; check rules (decision 6, image keys reorder/remove only).
5. `auditChanges(before, after)` empty: return the current resource, no UPDATE, no audit row.
6. UPDATE only the granted columns with `updated_at = bumpUpdatedAt`, then `writeAudit` in the same
   transaction. Any failure rolls back both.

## 4. Commit sequence and tests

Test commits come first and may use `git commit --no-verify`; every feature commit runs the hooks. During
work run only the tests of changed files.

### PR 4a: `phase-2a-catalogue-admin-api` (commits 1–8)

Note: commits 7–8 wait for the prerequisite `purchase_mode` schema + public read API PR to merge to `main`.

1. `test(http): same-origin, request body and admin error codes` (--no-verify). Same origin passes;
   different scheme, host or port fails; missing, `null`, garbage Origin fails; `APP_URL` with a trailing
   slash or path still matches. Wrong or missing Content-Type gives 415 (checked before 413);
   `application/json; charset=utf-8` passes; Content-Length 65,537 gives 413 without reading; a chunked
   70 KB body gives 413; invalid JSON gives 400; unknown key gives 400; non-UUID id gives 404. Every new
   code has the right status and fixed message; unknown errors give 500 and log the event code only.
2. `feat(http): same-origin check, admin request helpers and error codes`.
3. `test(audit): audit diff and atomic writes` (--no-verify). Unit: only changed fields; equal arrays and
   objects give nothing; reordered imageKeys give a change; action picker gives archive, restore,
   images_update and update correctly; empty changes skip the insert. Integration: create writes the row and
   the audit row; a forced `insertAdminAuditEntry` failure rolls back the row; a no-op PATCH writes no audit
   row and keeps `updated_at`; `admin_user_id` and `actor_role` match the admin; worst-case audit-size test
   (maximum-length non-ASCII description changing, plus `name`, `slug`, `productType` and `imageKeys`
   changing in the same PATCH; if it fails, fall back to auditing long text as length plus sha256, see R1).
4. `feat(audit): auditChanges, action picker and writeAudit`.
5. `test(categories)` (--no-verify). Route: 401 and 403 returned with the body never read; staff PATCH gives
   403 and the service is not called; staff GET works; cross-origin PATCH gives 403; `slug` in the body gives
   400; PATCH without `expectedUpdatedAt` or with no other field gives 400; route exports no POST or DELETE.
   Integration: GET includes archived categories; archive keeps the row with `active=false` and writes
   `category.archive`; archiving a category with an active product gives 409 and no change; duplicate name
   gives `name_taken`; stale write gives 409, no change, no audit row; same-millisecond double update still
   gives distinct `updatedAt` and the second stale write fails.
6. `feat(categories): admin category list and edit`.
7. `test(products)` (--no-verify). POST rejects `active`, `imageKeys`, `id`, `currency`, `createdAt`;
   product is created inactive with `purchaseMode` defaulting to `"buy"`; explicit `purchaseMode: "quote"`
   and `"buy"` succeed and invalid values give 400; unknown `categoryId` gives 400; slug conflict gives
   `slug_taken`; name over 120, description over 2000 characters or over 6000 UTF-8 bytes, empty description
   allowed, `\n` allowed in description and rejected in single-line text fields, `<`, `>`, `\r` or other
   control characters rejected everywhere, bad productType, sortOrder 10001 all give 400. Activation tested
   for both modes: `buy` product activation without an active size, without an image, or in an archived
   category gives 409, and with all three (`image_keys` seeded) succeeds and writes `product.restore`;
   `quote` product activation without an image or in an archived category gives 409, and with an image and
   an active category (with no sizes) succeeds and writes `product.restore`. Changing `purchaseMode` works
   when the product has no active sizes (audited as a field change) and returns 409 `rule_violation` when
   an active size exists. Active product moved to an archived category, or last image removed, gives 409.
   imageKeys reorder and remove work and write `product.images_update`; an added key gives 409; a duplicate
   gives 400. List filters `category` and `status`; extra or repeated parameter gives 400; unknown
   well-formed slug gives an empty list; `ProductSummary` and `AdminProductDetail` include `purchaseMode`;
   `fromPriceUsdCents` is `null` for `quote` products and for `buy` products without active sizes. Detail
   includes archived sizes and templates and returns raw keys to staff too. Staff POST and PATCH give 403
   and create no row and no audit row; stale write gives 409; forced audit failure rolls back the product.
8. `feat(products): admin product list, detail, create and edit`.

### PR 4b: `phase-2a-catalogue-admin-api-2` (commits 9–14, after PR 4a merges)

Note: all size and template commits in PR 4b wait for the prerequisite `purchase_mode` schema + public read
API PR (and PR 4a) to merge to `main`.

9. `test(sizes)` (--no-verify). Price 0, 1,000,001, 12.5, `"100"` and missing give 400; 1 and 1,000,000
   pass; `currency` gives 400. widthIn 0, 10000 and 1.234 give 400. Attributes: 9 entries, uppercase or
   33-character name, empty or 65-character value, `<b>`, a control character, a number value all give 400;
   PATCH replaces the whole map. Size creation tested for both modes: `POST` succeeds for a `buy` product
   and returns 409 `rule_violation` for a `quote` product (creating no row and no audit row). Archiving the
   last active size of an active `buy` product gives 409; allowed on an inactive product. A `sizeId` of
   another product in the URL gives 404 and changes nothing. Duplicate label gives `label_taken`. A price
   change is audited as `{ priceUsdCents: { from, to } }`. Staff 403, cross-origin 403, stale 409.
10. `feat(sizes): admin size create and edit`.
11. `test(templates)` (--no-verify). Key for another product, wrong extension, extra path segment, `..`,
    uppercase UUID or `products/` prefix gives 400. Body `sizeId` of another product gives 400. A
    `templateId` of another product in the URL gives 404. printArea with a float, negative, zero width,
    `x + width = 2401`, or an extra key gives 400; `x + width = 2400` passes. bleedPx 301 gives 400.
    Missing or null `edgeMode` gives 400. Template creation for a `quote` product returns 409
    `rule_violation` (no row, no audit row). Duplicate (sizeId, variantLabel), including two "every size"
    templates, gives `label_taken`. `active: false` archives and writes `template.archive`. The public
    detail endpoint still returns 200 for a product with an admin-created template. Staff 403, stale 409.
12. `feat(templates): admin template create and edit`.
13. `test(admin): route guard inventory` (runs hooks; it passes on arrival). Scans
    `src/app/api/admin/**/route.ts`: every file imports a guard; every POST, PATCH and PUT handler calls
    `requireAdmin`; GET handlers call `requireStaffOrAdmin` or `requireAdmin`; no file exports DELETE; no
    file under `src/app/api` exports DELETE for a catalogue resource; every write handler calls the
    same-origin check.
14. `docs: mark Phase 2a admin catalogue endpoints live`.

Before opening each PR: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`,
`pnpm test:integration` (local `_test` database only) and `pnpm build` with `scripts/verification-env.mjs`.

## 5. Risks and merged-code constraints

- R1: audit size versus description limit. `admin_audit_log.changes` must be at most 16 KiB
  (`pg_column_size`, measured before compression). Because a product PATCH writes both the old and new
  description in `changes`, `description` is capped at 2000 characters AND 6000 UTF-8 bytes (so `from` +
  `to` is at most 12,000 bytes, leaving room for JSON framing and other changed fields). Commit 3 adds a
  worst-case audit-size test (maximum-length non-ASCII description changing, plus `name`, `slug`,
  `productType` and `imageKeys` changing in the same PATCH); if that test fails, fall back to auditing long
  text as length plus sha256 instead of the raw text.
- R2: no admin 2FA enforcement. `requireStaffOrAdmin` reports `twoFactorVerified` but does not refuse.
  No real admin accounts until enrolment exists (`ROADMAP.md`).
- R3: `updated_at` has no trigger; drizzle `$onUpdate` uses the app clock. Always set it explicitly with
  `bumpUpdatedAt`; never rely on `$onUpdate`.
- R4: `product_templates.edge_mode` is nullable but the public schema requires it; admin input requires it.
- R5: `products.active` defaults to true in the database; create must set `false` explicitly.
- R6: guards throw instead of returning, `@/lib/env` validates at import (mock it in tests), and
  `api-error.ts` and `CatalogError` know only the public codes.
- R7: confirm the real unique-constraint names in `src/server/db/migrations/meta/0005_snapshot.json`
  before writing `mapDbError` (categories probably use drizzle's `*_unique` names).
- R8: `SELECT ... FOR UPDATE` needs UPDATE privilege on one column; `mm_app` has column UPDATE on all four
  catalogue tables, so it works for admin only (staff never reach writes).
- R9: no product created through the API can be activated until PR 5 adds image upload.
- R10: `docs/architecture.md` still describes the removed combined `PUT /api/admin/products/[id]`.
- R11: quote products may hold archived sizes (they stay when a product switches to `quote` and are never
  public); the database allows them. The admin API must still refuse creating a size or a template for a
  `quote` product with 409 `rule_violation`. Admin writes run at the default READ COMMITTED: the
  `purchase_mode` guard triggers refuse size inserts and activations and switches to `quote` under
  REPEATABLE READ (`docs/database-security.md`).

## 6. Confirmed decisions (resolved in the contract PR)

1. R1 resolved: `description` is capped at 2000 characters AND 6000 UTF-8 bytes so old and new text fit the
   16 KiB audit `changes` limit; fallback to length plus sha256 if the worst-case audit-size test fails.
2. `description` may contain `\n` line breaks. All other text fields stay single-line. `<`, `>` and other
   control characters are rejected everywhere.
3. `GET /api/admin/products/[id]` returns raw storage keys to staff as well as admins.
4. `ProductSummary` includes `currency: "USD"`.
5. Confirmed codes and rules: unknown `categoryId` and foreign template `sizeId` give 400 `invalid_input`;
   an added image key gives 409 `rule_violation`, a duplicate gives 400; unknown well-formed category slug
   in the admin list gives an empty list; empty descriptions are allowed.
6. `Content-Type` (415) is checked before body size (413).
