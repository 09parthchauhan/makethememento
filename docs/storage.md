# Storage boundaries and operations

## Scope

Phase 1b adds backend bucket definitions, validated object keys, and a server-only
download-link service. It does not add routes, upload links, image processing,
retention jobs, or Phase 2 product APIs. No real storage bucket has been provisioned
or contacted as part of this change.

## Buckets and keys

`src/server/storage/buckets.ts` is the shared source of truth for the application
and `scripts/setup-storage.mjs`:

- `product-images`: public-read product photos and print templates; server-only writes.
- `customer-originals`: private originals.
- `customer-previews`: private previews.
- `print-files`: private server-generated print files.

`designFileKey(designId, kind)` accepts a UUID and `original`, `preview`, or
`print`. It returns exactly `designs/{uuid}/{kind}` without a filename extension.
It refuses invalid UUIDs, traversal strings, and unknown kinds with a fixed error
message that does not repeat the input.

The database stores object keys, never signed links. Private bucket visibility
is a deployment requirement: the service cannot make a misconfigured public
bucket private. Provision and verify each environment separately before use.
Public read does not authorize public writes; privileged keys stay server-side.
Do not create permissive Storage object policies for anonymous or authenticated
clients. Product-image uploads are described in "Product image upload pipeline" below.

## Service contract

Import `createStorageService` from `src/server/storage/service.ts` on the server.
An optional structural `StorageClient` replaces the provider in tests. Without
injection, the service lazily constructs Supabase using server-only `STORAGE_URL`
and `STORAGE_KEY`, with session persistence, token refresh, and URL session
detection disabled. Neither creating the service nor importing it sends a request.

Call `signedDesignUrl(actor, { designId, kind, expiresIn })` with a verified
`DbActor`, never an actor supplied by the browser:

- `preview`: an RLS-visible owner (customer or verified guest), staff, or admin;
  integer lifetime from 1 through 300 seconds.
- `original`: an RLS-visible owner (including a verified guest), staff, or admin;
  integer lifetime from 1 through 300 seconds.
- `print`: staff or admin only; integer lifetime from 1 through 60 seconds.
- `public` and `system` actors cannot obtain private links through this service.

Over-limit, fractional, non-number, or nonpositive lifetimes are rejected, not
silently clamped. Print links are refused to customers and guests even when
they own the design.

The service loads the requested design through `withDbActor(actor)`. Its SELECT
uses the least-privilege database connection and existing forced RLS policies,
not the Supabase Data API or a system actor. Only after that query completes does
the service access storage. The key comes from the corresponding stored column
and must equal the exact `designs/{loaded design id}/{kind}` value. Missing keys,
keys for another design/kind, extra segments, and traversal are refused.
Client-supplied keys and other extra request fields are rejected.

Call `productImageUrl("product-images", key)` for a public product photo. It
refuses every private bucket and unsafe object paths. There is no general
public-URL helper for arbitrary buckets.

## Product image upload pipeline (Phase 2a PR 5)

`POST /api/admin/products/[id]/images` is the only writer of the `product-images`
bucket. Shapes and status codes are in `docs/api-contract.md`.

- Access: `requireAdmin` (staff get 403) runs before the body is read, then the
  same-origin check and the per-admin Upstash rate limit (30 per 10 minutes,
  fails closed with 503).
- Body: `multipart/form-data` only (415 before 413). The request is read as a
  capped stream (8.5 MB) and aborted once the cap is crossed; the file itself
  is at most 8 MB.
- Untrusted input: the filename, extension and client Content-Type are ignored.
  `src/server/services/product-images/pipeline.ts` detects PNG, JPEG or WebP
  from magic bytes, refuses trailing data after the end marker (polyglots) and
  animation (APNG `acTL`, animated WebP, multi-page), then decodes with sharp
  using `limitInputPixels: 40_000_000` and `failOn: "error"`.
- Re-encode always: `.rotate()` applies EXIF orientation, the longest side is
  capped at 2400 px, and metadata is never copied (EXIF, GPS, XMP and comments
  are dropped). Gallery images are stored as WebP (quality 85), print templates
  as PNG. The original bytes are never stored.
- Keys: `productImageKey(productId, purpose)` in `buckets.ts` generates
  `products/{productId}/{uuid}.webp` or `templates/{productId}/{uuid}.png`,
  with `productId` equal to the URL product. The client never supplies a key.
- Storage: `createProductImageStore()` in `product-image-store.ts` writes only
  to the literal `product-images` bucket with `upsert: false`, the re-encoded
  content type and a one-year cache. It refuses any other key shape. Tests use
  an in-memory store and never contact Supabase.
- Order: validate and re-encode, then upload, then one `withDbActor`
  transaction that re-checks the product, appends gallery keys (max 10) and
  writes the audit row (`productId`, key, stored byte size and sha256 only).
  A storage failure writes nothing to the database. If the transaction fails,
  `image_upload_db_failed` is logged with the key and error class, the object
  is deleted (best effort), and if that delete fails `product_image_orphan` is
  logged with the key only.
- Visibility: `product-images` stays a public-read bucket (product photos and
  print templates are not customer data). Writes happen only on the server
  with the privileged key; create no public insert, update, delete or list
  policies on it. Keys are unguessable UUIDs. `next.config.ts` allows
  `next/image` to load only `/storage/v1/object/public/product-images/**` from
  the `STORAGE_URL` host. Customer buckets remain private with signed links.
- No `DELETE`: removing an image is a product `PATCH` of `imageKeys`. Removed
  and orphaned objects are kept; a cleanup job is backlog work.

## Errors and expiry

`StorageError` exposes a fixed safe message and one of these codes:

- `invalid_input`: invalid design ID, kind, lifetime, public bucket, or key.
- `forbidden`: actor or role cannot request this kind of private file.
- `design_unavailable`: unknown, removed, or RLS-hidden design.
- `file_unavailable`: missing or mismatched stored key.
- `data_failure`: database load failed.
- `provider_failure`: provider initialization or URL operation failed.

Errors do not retain provider/database error objects, raw causes, object keys,
credentials, or signed links. Do not log successful signed links either: they
are short-lived bearer credentials. Route-to-HTTP error mapping is deferred
until a route is approved.

The design schema has no expiry timestamp. An expired design removed by a future
cleanup job is treated like any other missing row; no age-based expiry or
retention policy is invented here. Removing a row prevents new links, but does
not revoke an already issued link. Its provider-enforced lifetime still applies.

## Provisioning: explicit operator approval required

Use the pinned Node 24 runtime. The setup script imports the exact TypeScript
bucket list using Node's native type stripping. It does not load `.env` files or
the application's environment module.

Before an approved provisioning run, select the intended environment and export
`STORAGE_URL` and `STORAGE_KEY` securely in that shell. `STORAGE_URL` is the
Supabase project base URL, not an object URL. `STORAGE_KEY` must be an
appropriately privileged server-only key capable of managing buckets and signing
private objects. Never paste it into a command, prompt, log, or commit.

Only after separate approval, run `node scripts/setup-storage.mjs --confirm`.
This command contacts the provider and can change bucket visibility. Without
`--confirm`, the script refuses before reading credentials, constructing a
provider, or doing any network work. `.invalid` hosts (including subdomains and
trailing-dot variants), malformed URLs, embedded URL credentials, unsupported
protocols, and blank keys are refused.

Each confirmed run lists buckets, creates missing ones, and corrects wrong
public/private flags. Correct buckets receive no write. Unrelated buckets and
objects remain untouched. Normal output contains only bucket names and
`created`, `updated`, or `unchanged`; failures report only `storage refused`
and a nonzero exit status. A failed run may have made earlier bucket changes;
rerun after resolving the cause to reconcile safely.

No provisioning command or live Supabase request was run during this work.

## Verification

- `pnpm test`: key validation, traversal rejection, lifetimes, roles, stored-row
  enforcement, private/public separation, error safety, and fake-client
  provisioning refusal/idempotency. Setup tests import the module and invoke
  only its injected in-memory logic; they never launch its CLI.
- `pnpm test:integration`: real database RLS with the production actor helper
  and a fake storage client. Covers cross-customer and cross-guest denial,
  cookie-bound guest ownership, staff/admin print access, customer/guest print
  refusal, corrupt/missing keys, and unknown or cleaned-up designs.

Integration global setup drops and recreates schemas in the selected `_test`
database. Obtain explicit approval for that target before running it; this
change was verified only against the approved local disposable database.
All storage provider operations were fake. Real bucket ACLs, provider-enforced
URL expiry, and live connectivity require separately approved verification.
