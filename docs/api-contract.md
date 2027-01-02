# API contract

Agreement between backend (Parth) and frontend (teammate). Update this file in the same pull request
that changes an endpoint. Request and response shapes are Zod schemas in `src/server/validators`;
both sides import the same types. Frontend builds against mock data first (`src/lib/mocks`), then
switches to the real endpoint when the backend pull request merges.

## Conventions

- JSON only. Money is always integer cents with a `currency` field (USD).
- Dates are ISO 8601 strings in UTC.
- Errors: `{ "error": { "code": "string", "message": "string" } }` with a proper HTTP status. Codes are stable; messages are safe to show.
- Every endpoint states who may call it (public, guest session, customer, staff, admin).
- The server never trusts prices or totals sent by the browser.
- No personal data in URLs or logs.

## Status key

`planned` (agreed, not built) / `mock` (mock data exists) / `live` (merged and working) / `deferred` (agreed, not
built in its phase)

## Catalogue model

`Category -> Product -> Sizes`. Each size is still one priced option. Its `label` is the display text and
must be unique per product. Combinations go in the size label, for example `"12 x 16 in, black frame"`.
A size may also carry `attributes`, a flat map of option name to option value, so the storefront can build
option selectors instead of parsing the label. For example:
`{ "shape": "Circle", "pack": "3", "hardware": "With Base" }`.

Price comes only from `priceUsdCents`. The server never calculates a price from `attributes`.

A size may also have an optional **compare-at price**: a crossed-out reference price, always above
`priceUsdCents`. The customer always pays `priceUsdCents`. A product carries `compareAtEnabled`, and the
storefront is told about a reference price only when that flag is on AND the size itself has one; otherwise
the public fields are **absent**, never `null`. The discount percentage is calculated on every read as
`floor((compareAt - price) * 100 / compareAt)` using integer arithmetic only (for example price 8700 and compare-at 10000 give 13; never use floating point), and is never stored.

Optional templates hold customizer settings. A template with `sizeId: null` applies to every size of its
product.

Products have a `purchaseMode`: `"buy"` (default) or `"quote"`. `"buy"` products have priced sizes and go
through customization and checkout. `"quote"` products (such as statues and sculptures) have no sizes or
prices; customers submit a requirement form instead of adding to a cart.

The fixed category slugs are:

- `canvas-wall-art`
- `posters-framed-prints`
- `home-lifestyle`
- `personalized-gifts`

## Endpoints

| Method | Path                                            | Purpose                                                                | Who                                        | Phase | Status   |
| ------ | ----------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------ | ----- | -------- |
| GET    | /api/categories                                 | List categories and their active products                              | Public                                     | 2a    | live     |
| GET    | `/api/products?category=<slug>`                 | List active products in a category                                     | Public                                     | 2a    | live     |
| GET    | /api/products/[slug]                            | One product: sizes, prices, variants and templates                     | Public                                     | 2a    | live     |
| POST   | /api/uploads                                    | Issue a signed upload link for a photo                                 | Customer or guest                          | 3a    | planned  |
| POST   | /api/designs                                    | Save a design (settings and file keys)                                 | Customer or guest                          | 3b    | planned  |
| GET    | /api/designs/[id]                               | Load a saved design and a short-lived preview link                     | Owner                                      | 3b    | planned  |
| POST   | /api/checkout                                   | Create a pending order and Razorpay order                              | Customer or guest                          | 4a    | planned  |
| POST   | /api/webhooks/razorpay                          | Confirm payment (server to server)                                     | Razorpay                                   | 4b    | planned  |
| GET    | /api/orders                                     | Order history                                                          | Customer                                   | 5a    | planned  |
| GET    | /api/orders/[id]                                | Order detail and status                                                | Owner or guest token                       | 5a    | planned  |
| POST   | /api/contact                                    | Save a support message                                                 | Public, rate limited                       | 5a    | planned  |
| POST   | /api/quote-requests                             | Submit a quote request (name, email, phone, productSlug, requirements) | Public, rate limited                       | 5a    | planned  |
| GET    | /api/admin/orders                               | List orders by status                                                  | Staff, admin                               | 5a    | planned  |
| GET    | /api/admin/orders/[id]                          | Order detail with address and print-file link                          | Staff, admin                               | 5a    | planned  |
| PATCH  | /api/admin/orders/[id]                          | Update status, CanvasChamp reference, tracking, notes                  | Staff, admin                               | 5a    | planned  |
| GET    | /api/admin/categories                           | List categories, including archived records                            | Staff, admin                               | 2a    | live     |
| POST   | /api/admin/categories                           | Create a category                                                      | Admin                                      | 2a    | deferred |
| PATCH  | /api/admin/categories/[id]                      | Edit or archive a category                                             | Admin                                      | 2a    | live     |
| GET    | /api/admin/products                             | List products, including archived records                              | Staff, admin                               | 2a    | live     |
| POST   | /api/admin/products                             | Create an inactive product                                             | Admin                                      | 2a    | live     |
| GET    | /api/admin/products/[id]                        | Get one product, including archived records                            | Staff, admin                               | 2a    | live     |
| PATCH  | /api/admin/products/[id]                        | Edit or archive a product                                              | Admin                                      | 2a    | live     |
| POST   | /api/admin/products/[id]/sizes                  | Create a product size                                                  | Admin                                      | 2a    | live     |
| PATCH  | /api/admin/products/[id]/sizes/[sizeId]         | Edit or archive a product size                                         | Admin                                      | 2a    | live     |
| POST   | /api/admin/products/[id]/templates              | Create a product template                                              | Admin                                      | 2a    | live     |
| PATCH  | /api/admin/products/[id]/templates/[templateId] | Edit or archive a product template                                     | Admin                                      | 2a    | live     |
| POST   | /api/admin/products/[id]/images                 | Upload a gallery or template image                                     | Admin                                      | 2a    | live     |
| POST   | /api/admin/mfa/enroll                           | Start two-factor enrolment                                             | Staff, admin (pre-MFA or verified session) | 2a    | live     |
| POST   | /api/admin/mfa/confirm                          | Confirm enrolment, enable MFA and verify the session                   | Staff, admin (pre-MFA or verified session) | 2a    | live     |
| POST   | /api/admin/mfa/verify                           | Verify a TOTP or recovery code for the session                         | Staff, admin (pre-MFA or verified session) | 2a    | live     |
| POST   | /api/admin/mfa/reset                            | Turn off the caller's own MFA                                          | Admin (MFA-verified)                       | 2a    | live     |

## Shapes

### Phase 2a public endpoints

These endpoints have no authentication or authorization guard. Archived or unknown products and categories
return HTTP 404 with error code `not_found`. Public output never includes `active`, timestamps or raw storage
keys. `attributes` is always present on every public size and is `{}` when empty.

#### GET /api/categories

Response:

```
{
  "categories": [
    {
      "slug": "canvas-wall-art",
      "name": "string",
      "description": "string",
      "products": [
        {
          "slug": "string",
          "name": "string",
          "purchaseMode": "buy | quote",
          "imageUrl": "string | null",
          "fromPriceUsdCents": "number | null",
          "fromCompareAtUsdCents": 9800,
          "fromDiscountPercent": 50,
          "currency": "USD"
        }
      ]
    }
  ]
}
```

`fromPriceUsdCents` is the lowest active size price for `buy` products, and `null` for `quote` products.

`fromCompareAtUsdCents` and `fromDiscountPercent` describe the same size that sets `fromPriceUsdCents` (the
cheapest active one, not the one with the largest discount). Both keys are present together, or both are
absent: they appear only when the product's `compareAtEnabled` is `true` and that cheapest size has a
compare-at price. They are never `null`, and a `quote` product never carries them.

#### GET /api/products?category=&lt;slug&gt;

The `category` query parameter is required and must be one of the fixed category slugs. A request with no
`category`, or with a value outside those four slugs, returns HTTP 400 with error code `invalid_input`.

Response:

```
{
  "products": [
    {
      "id": "uuid",
      "slug": "string",
      "name": "string",
      "description": "string",
      "productType": "string",
      "purchaseMode": "buy | quote",
      "category": { "slug": "string", "name": "string" },
      "images": [ { "url": "string", "alt": "string" } ],
      "sizes": [
        {
          "id": "uuid",
          "label": "12 x 16 in, black frame",
          "attributes": { "<name>": "string" },
          "widthIn": 12,
          "heightIn": 16,
          "priceUsdCents": 4900,
          "compareAtUsdCents": 9800,
          "discountPercent": 50,
          "currency": "USD"
        }
      ],
      "variants": [
        {
          "label": "string",
          "thicknessMm": "number | null",
          "material": "string | null",
          "sizeId": "uuid | null"
        }
      ]
    }
  ]
}
```

`sizes` is `[]` for `quote` products.

#### GET /api/products/[slug]

A slug that does not exist, is archived, or is malformed returns HTTP 404 with error code `not_found`.

Response is one product list item, not wrapped in `products`, plus `templates`:

```
{
  "id": "uuid",
  "slug": "string",
  "name": "string",
  "description": "string",
  "productType": "string",
  "purchaseMode": "buy | quote",
  "category": { "slug": "string", "name": "string" },
  "images": [ { "url": "string", "alt": "string" } ],
  "sizes": [
    {
      "id": "uuid",
      "label": "12 x 16 in, black frame",
      "attributes": { "<name>": "string" },
      "widthIn": 12,
      "heightIn": 16,
      "priceUsdCents": 4900,
      "compareAtUsdCents": 9800,
      "discountPercent": 50,
      "currency": "USD"
    }
  ],
  "variants": [
    {
      "label": "string",
      "thicknessMm": "number | null",
      "material": "string | null",
      "sizeId": "uuid | null"
    }
  ],
  "templates": [
    {
      "id": "uuid",
      "sizeId": "uuid | null",
      "variantLabel": "string",
      "templateImageUrl": "string",
      "printArea": { "x": 0, "y": 0, "width": 1200, "height": 1600 },
      "bleedPx": 30,
      "edgeMode": "none | wrap | mirror",
      "thicknessMm": "number | null",
      "material": "string | null"
    }
  ]
}
```

`sizes` is `[]` for `quote` products.

#### Rules for the frontend

1. Attribute names are stable lowercase keys. The frontend generates display labels and decides selector order.
   The API does not guarantee JSON key order. Sizes are returned in `sortOrder`.
2. Price-affecting choices are sizes; their options appear in size `attributes`. Build selectors from size
   attributes only. `variants` describe the physical build (`material`, `thicknessMm`) for the customizer and
   print file, one per template configuration. They are not a pricing dimension. A customer-selectable material
   or thickness must also be a size attribute.
3. `templates[].printArea` values `x`, `y`, `width` and `height`, plus `bleedPx`, are pixels of the original
   `templateImageUrl` image at natural size. The origin is the top-left.
4. Every template's `variantLabel` exactly matches the `label` of one `variants` entry with the same `sizeId`.
   The match is case-sensitive. `sizeId: null` means the template applies to every size of the product.
5. A `buy` product with no active size is not listed (it has no price), and its own detail page returns HTTP 404
   with error code `not_found`. `quote` products have no sizes (`sizes` is `[]` and `fromPriceUsdCents` is
   `null`) and ARE listed publicly when the product and its category are active.
6. If one product has corrupt data, the list endpoints skip it and still return HTTP 200. That product's own
   detail page returns HTTP 500 with error code `internal_error`.
7. On `GET /api/products`, send only `category`; any other query parameter returns HTTP 400 with error code
   `invalid_input`. `GET /api/categories` and `GET /api/products/[slug]` ignore unknown parameters.

### Phase 2a admin endpoints

These endpoints serve the admin screens. They return records including archived ones, internal fields
(`active`, `sortOrder`, timestamps) and raw storage keys. Raw storage keys never appear in a public response.

#### Access and request handling

- `GET /api/admin/categories`, `GET /api/admin/products` and `GET /api/admin/products/[id]` use
  `requireStaffOrAdmin`. Archived records are included. Staff also receive raw storage keys on
  `GET /api/admin/products/[id]`.
- Every Phase 2a admin `POST` and `PATCH` uses `requireAdmin`.
- Admin catalogue resources never support `DELETE`. Archiving sets `active` to `false`; restoring sets it to
  `true`. Nothing is ever deleted.

Every admin request is checked in this order. The first failing step answers:

1. Guard: `unauthenticated` (401), `forbidden` (403) or, for staff and admins without a fresh MFA verification, `mfa_required` (403). The request body is never read before this step.
2. Writes only: same-origin check. The `Origin` header must equal the origin of `APP_URL` exactly, as a string (for
   example `https://store.example`). A missing, `null`, malformed or different `Origin` returns `forbidden`
   (403), and so does one that differs in case or carries a trailing slash, a path, userinfo or an explicit
   default port such as `:443`.
3. Path ids: a malformed UUID in the URL returns `not_found` (404). A `sizeId` or `templateId` that does not
   belong to the product `id` in the same URL also returns `not_found` (404).
4. Writes only: check `Content-Type` before body size. The `Content-Type` media type must be
   `application/json` (parameters such as `charset` are allowed); otherwise `unsupported_media_type`
   (415). A body larger than 64 KB (65,536 bytes) returns `payload_too_large` (413). Invalid JSON
   returns `invalid_input` (400). The image upload endpoint uses `multipart/form-data` and its own size limits
   instead (see [Image uploads](#image-uploads)).
5. The body is validated with a strict schema. Unknown keys (for example `id`, `createdAt`, `updatedAt`,
   `currency`, `productId`, or `slug` on a category) and values outside the limits below return
   `invalid_input` (400).

#### Concurrency, responses and audit

- Every `PATCH` body includes `expectedUpdatedAt`, the record's current `updatedAt` as an ISO 8601 UTC string
  (ending in `Z`), and at least one other field. The server compares it at millisecond precision. A stale value
  returns HTTP 409 with error code `stale_write` and writes nothing.
- `POST` returns HTTP 201 with the created resource. `PATCH` returns HTTP 200 with the updated resource.
  Every write response includes the new `updatedAt`, which the client sends back as `expectedUpdatedAt`.
- A `PATCH` that changes nothing returns HTTP 200 with the current resource and an unchanged `updatedAt`.
- An update records `{ "<field>": { "from": ..., "to": ... } }` for the changed fields and a create
  records `{ "after": { ... } }`. An audit entry is limited to 16 KiB: if an entry would be too large,
  every text longer than 200 bytes in it is recorded as `{ "length": n, "sha256": "..." }` instead.
- Every write that changes data inserts an `admin_audit_log` row in the same database transaction. A
  `PATCH` that changes nothing writes no audit row.

#### Field limits

| Field                             | Rule                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `name` (category, product)        | Text, 1 to 120 characters                                                                                                       |
| `description` (category, product) | Text (may include `\n` line breaks), 0 to 2000 characters and at most 6000 UTF-8 bytes; empty allowed                           |
| `slug` (product)                  | 1 to 200 characters, lowercase letters and digits in hyphen-separated groups                                                    |
| `productType`                     | Matches `^[a-z0-9_-]{1,40}$`                                                                                                    |
| `purchaseMode`                    | `"buy"` or `"quote"`; optional on create, default `"buy"`                                                                       |
| `sortOrder`                       | Integer from 0 through 10000; optional on create, default 0                                                                     |
| `label` (size)                    | Text, 1 to 120 characters, unique per product                                                                                   |
| `widthIn`, `heightIn`             | Number greater than 0, at most 9999.99, at most 2 decimal places                                                                |
| `priceUsdCents`                   | Integer from 1 through 1000000                                                                                                  |
| `compareAtPriceUsdCents`          | Integer from 2 through 1000000, or `null`; optional on create and PATCH. Must be above `priceUsdCents`                          |
| `compareAtEnabled` (product)      | Boolean; PATCH only. A product is always created switched off                                                                   |
| `variantLabel`                    | Text, 1 to 80 characters                                                                                                        |
| `material`                        | Text, 1 to 60 characters, or `null`                                                                                             |
| `thicknessMm`                     | Number greater than 0, at most 9999.99, at most 2 decimal places, or `null`                                                     |
| `printArea`                       | `{ x, y, width, height }` integers; `x, y >= 0`; `width, height >= 1`; `x + width <= 2400`; `y + height <= 2400`; no other keys |
| `bleedPx`                         | Integer from 0 through 300                                                                                                      |
| `edgeMode`                        | Required: `none`, `wrap` or `mirror`                                                                                            |
| `templateImageKey`                | Exactly `templates/{productId}/{uuid}.png`, `productId` being the URL product                                                   |
| `categoryId`, `sizeId`            | UUID                                                                                                                            |
| `active`                          | Boolean                                                                                                                         |

"Text" means a string that contains no `<`, no `>` and none of these characters: control characters
(U+0000 to U+001F, U+007F and the C1 controls U+0080 to U+009F), the line and paragraph separators U+2028
and U+2029, and the bidirectional override and isolate characters (U+202A to U+202E and U+2066 to U+2069).
`description` may include `\n` (U+000A) line breaks; `\r` and every other refused character are still
refused. All other text fields (`name`, `label`, `variantLabel`, `material` and size `attributes` values)
stay single-line, so line breaks are refused there.

#### Shapes

All money is integer cents with `currency: "USD"`. All dates are ISO 8601 UTC strings.

`AdminCategory`:

```
{ "id": "uuid", "slug": "string", "name": "string", "description": "string", "sortOrder": 0,
  "active": true, "createdAt": "date", "updatedAt": "date" }
```

`ProductSummary`:

```
{ "id": "uuid", "slug": "string", "name": "string", "productType": "string", "purchaseMode": "buy | quote",
  "category": { "id": "uuid", "slug": "string", "name": "string" },
  "sortOrder": 0, "active": false, "imageCount": 0, "activeSizeCount": 0,
  "fromPriceUsdCents": "number | null", "currency": "USD", "compareAtEnabled": false,
  "createdAt": "date", "updatedAt": "date" }
```

`fromPriceUsdCents` is the lowest active size price, or `null` when the product has no active size
(including all `quote` products).

`AdminSize`:

```
{ "id": "uuid", "label": "string", "widthIn": 12, "heightIn": 16, "priceUsdCents": 4900,
  "compareAtPriceUsdCents": "number | null",
  "currency": "USD", "attributes": { "<name>": "string" }, "sortOrder": 0, "active": true,
  "createdAt": "date", "updatedAt": "date" }
```

Unlike the public shapes, admin responses always carry `compareAtPriceUsdCents` and `compareAtEnabled`,
whichever way they are set, so an admin screen can edit a reference price while it is switched off.

`AdminTemplate`:

```
{ "id": "uuid", "sizeId": "uuid | null", "variantLabel": "string",
  "templateImageKey": "templates/<productId>/<uuid>.png", "templateImageUrl": "string",
  "printArea": { "x": 0, "y": 0, "width": 1200, "height": 1600 }, "bleedPx": 30,
  "edgeMode": "none | wrap | mirror", "thicknessMm": "number | null", "material": "string | null",
  "sortOrder": 0, "active": true, "createdAt": "date", "updatedAt": "date" }
```

`AdminProductDetail`:

```
{ "id": "uuid", "slug": "string", "name": "string", "description": "string", "productType": "string",
  "purchaseMode": "buy | quote",
  "category": { "id": "uuid", "slug": "string", "name": "string" },
  "sortOrder": 0, "active": false, "compareAtEnabled": false,
  "imageKeys": [ "products/<productId>/<uuid>.webp" ],
  "images": [ { "key": "string", "url": "string" } ],
  "sizes": [ AdminSize ], "templates": [ AdminTemplate ],
  "createdAt": "date", "updatedAt": "date" }
```

Archived sizes and templates are included. `images` follows the order of `imageKeys`. Staff callers
also receive raw storage keys on this endpoint.

#### Category endpoints

Category slugs are immutable. The four fixed categories are the only categories in Phase 2a.

- `GET /api/admin/categories` returns `{ "categories": [AdminCategory] }`, archived ones included.
- `POST /api/admin/categories` is deferred and not built in Phase 2a.
- `PATCH /api/admin/categories/[id]` accepts `name`, `description`, `sortOrder`, `active` and
  `expectedUpdatedAt`. It returns `AdminCategory`. A duplicate name returns HTTP 409 with `name_taken`.
  Archiving a category that has an active product returns HTTP 409 with `rule_violation`.

#### Product endpoints

- `GET /api/admin/products` accepts optional `category=<slug>` and `status=active|archived|all` (default
  `all`). It returns `{ "products": [ProductSummary] }`. It is not paginated and embeds no sizes. Any other
  query parameter, a repeated parameter, a malformed slug or an unknown `status` returns `invalid_input`
  (400). A well-formed slug with no matching category returns `{ "products": [] }`.
- `GET /api/admin/products/[id]` returns `AdminProductDetail`.
- `POST /api/admin/products` accepts `categoryId`, `slug`, `name`, `description`, `productType`, optional
  `purchaseMode` (default `"buy"`), and optional `sortOrder`. It always creates the product with
  `active: false` and no images, and returns `AdminProductDetail` with HTTP 201. A `categoryId` that does
  not exist returns `invalid_input` (400).
- `PATCH /api/admin/products/[id]` accepts `categoryId`, `slug`, `name`, `description`, `productType`,
  `purchaseMode`, `sortOrder`, `active`, `compareAtEnabled` and `imageKeys`, plus `expectedUpdatedAt`. It returns
  `AdminProductDetail`. `purchaseMode` may be changed only while the product has no active sizes; changing it
  while the product has an active size returns HTTP 409 with `rule_violation`. `imageKeys` has at most 10
  entries (more returns `invalid_input`) and can only reorder or remove keys already attached: a duplicate key returns `invalid_input` (400) and a key not already
  attached returns `rule_violation` (409).
- A duplicate product slug returns HTTP 409 with `slug_taken`.

Activation rule: an active `buy` product always has at least one active size, at least one image and an
active category; an active `quote` product always has at least one image and an active category. Every write
that would break this returns HTTP 409 with `rule_violation`:

- activating a `buy` product without an active size, an image or an active category;
- activating a `quote` product without an image or an active category;
- moving an active product to an archived category;
- removing the last image of an active product;
- archiving the last active size of an active `buy` product;
- changing `purchaseMode` while the product has an active size;
- archiving a category that has an active product.

#### Compare-at price

The compare-at price is a crossed-out reference only; the customer always pays `priceUsdCents`.

- `compareAtPriceUsdCents` is optional on a size `POST` and `PATCH`, and is an integer or `null`
  (`null` removes it). `GET` and write responses always include it.
- The reference price must stay strictly above the price the write leaves behind. A compare-at at or
  below the price, and a price change that would reach or pass the stored compare-at, both return
  HTTP 400 with `invalid_input`. Both may move in one `PATCH` as long as the result still holds.
- `compareAtEnabled` is switched per product with `PATCH /api/admin/products/[id]`. Switching it on is
  allowed only when every **active** size already has a compare-at price; otherwise HTTP 409 with
  `rule_violation`. Archived sizes and a product with no sizes never block it. Switching it off is
  always allowed.
- Switching it on for a `quote` product, or for a product with no active sizes, is allowed. It cannot
  leak anything, because the public fields appear only for a size that has a compare-at price. Any size
  added or restored later must carry a compare-at price while the product is switched on (HTTP 409
  `rule_violation` otherwise).
- While a product is switched on, a size write that would leave an active size without a reference
  price returns HTTP 409 with `rule_violation`: creating such a size, removing its compare-at price,
  or restoring it from the archive without one. The product is never silently switched off, so an
  admin either gives the size a reference price, archives it, or switches the product off first.
  Archiving such a size, and creating one that is already archived, stay allowed.
- The toggle and every size write take the same product row lock, so a size write that races a toggle
  waits for it and is then judged against the committed result.
- Both values are recorded in the audit entry like any other field, with their old and new values.

#### Size writes

`POST /api/admin/products/[id]/sizes` accepts `label`, `widthIn`, `heightIn`, `priceUsdCents`, and optional
`compareAtPriceUsdCents` (default `null`), `sortOrder`, `active` (default `true`) and `attributes`
(default `{}`). It returns `AdminSize` with HTTP 201.
Creating a size for a product whose `purchaseMode` is `"quote"` returns HTTP 409 with `rule_violation`.
A `quote` product may still hold archived sizes.
`PATCH /api/admin/products/[id]/sizes/[sizeId]` accepts the same fields, all optional, plus
`expectedUpdatedAt`, and returns `AdminSize`. A duplicate label in the same product returns HTTP 409 with
`label_taken`. Restoring an archived size (`active` from `false` to `true`) of a `quote` product returns
HTTP 409 with `rule_violation`.

A PATCH that sends `attributes` replaces the whole map. Attributes have these rules:

- At most 8 entries.
- Names contain only lowercase letters, digits and underscore, and are 1 to 32 characters long.
- The names `__proto__`, `constructor` and `prototype` are refused.
- Values are text (see Field limits), 1 to 64 characters long.
- Values are strings only, never prices or numbers that affect pricing.
- Invalid attributes return HTTP 400 with error code `invalid_input`.

#### Template writes

`POST /api/admin/products/[id]/templates` accepts optional `sizeId` (`null` or absent means every size),
`variantLabel`, `templateImageKey`, `printArea`, `bleedPx`, `edgeMode`, optional `thicknessMm`, optional
`material` and optional `sortOrder`. It returns `AdminTemplate` with HTTP 201.

`PATCH /api/admin/products/[id]/templates/[templateId]` accepts the same fields, all optional, plus `active`
(`false` archives the template) and `expectedUpdatedAt`, and returns `AdminTemplate`.

- Creating a template for a product whose `purchaseMode` is `"quote"` returns HTTP 409 with `rule_violation`.
  A `quote` product may still hold archived sizes.
- A `sizeId` in the body that is not a size of the same product returns `invalid_input` (400).
- A duplicate `variantLabel` for the same `sizeId` (or for "every size") returns HTTP 409 with `label_taken`.
- Phase 2a checks only the format of `templateImageKey`. Template image keys are issued by the image upload
  endpoint; a storage existence check is not part of Phase 2a.

#### Image uploads

`POST /api/admin/products/[id]/images` (admin only) accepts `multipart/form-data` with exactly two parts:

- `file`: one JPEG, PNG or WebP image, at most 8 MB (8,388,608 bytes). The filename and the part's
  Content-Type are ignored.
- `purpose`: either `"gallery"` or `"template"`.

Request order: guard (401/403, body never read), same-origin check (403), path id (404), rate limit, then the
body. Rate limit: 30 uploads per 10 minutes per admin; over the limit returns `rate_limited` (429), and if the
limiter cannot answer the upload is refused with `service_unavailable` (503). A `Content-Type` other than
`multipart/form-data` returns `unsupported_media_type` (415), checked before size. A request body over
8.5 MB (8,912,896 bytes, the file plus multipart framing), or a `file` over 8 MB, returns `payload_too_large`
(413); the body is read as a capped stream and aborted as soon as the cap is crossed. A missing, repeated or
extra part, an empty file, or an unknown `purpose` returns `invalid_input` (400).

The server decides the type from the file's magic bytes. Anything other than PNG, JPEG or WebP (SVG, GIF,
HEIC, PDF, text) returns `unsupported_media_type` (415). A PNG, JPEG or WebP that is corrupt or truncated, is
animated, carries data after its end marker (polyglot), has more than 40,000,000 pixels, or (gallery only) has
a shortest side under 1200 px returns `invalid_input` (400). Every accepted image is re-encoded: EXIF
orientation is applied, the longest side is reduced to at most 2400 px (never enlarged), and all metadata
(EXIF, GPS, XMP, comments) is dropped. The original bytes are never stored.

The server generates the storage key; the client never sends one.

- `gallery`: stored as WebP at `products/{productId}/{uuid}.webp` and appended to `imageKeys`. A product can
  have at most 10 gallery images; an 11th upload returns `rule_violation` (409). Returns `AdminProductDetail`
  with HTTP 201. Audit action `product.images_update` with
  `{ "imageKeys": { "from": [...], "to": [...] }, "upload": { "key": "string", "bytes": 0, "sha256": "hex" } }`.
- `template`: allowed for `buy` products only; a `quote` product returns `rule_violation` (409). Stored as PNG
  at `templates/{productId}/{uuid}.png`; no product column changes. Returns HTTP 201 with
  `{ "key": "templates/<productId>/<uuid>.png", "url": "string", "width": 2400, "height": 1600, "downscaled": true }`;
  pass `key` as `templateImageKey` in a template `POST` or `PATCH`. `width` and `height` are the pixel size of the
  stored PNG after re-encoding, and `downscaled` is `true` when the original's longest side was over 2400 px and
  was reduced to 2400 px. Measure `printArea` against the stored `width` and `height`, not the original file.
  Audit action `product.template_image_upload` with `{ "upload": { ... } }`.

`bytes` and `sha256` describe the stored (re-encoded) object. Audit rows and logs never contain file bytes or
the original filename. An unknown product returns `not_found` (404).

Archived (`active: false`) products accept uploads in the same way as active ones; an upload never changes
`active`. A gallery upload changes `imageKeys`, so it sets a new `updatedAt` on the product. An admin form that
was loaded before the upload and then sends the old `expectedUpdatedAt` in a `PATCH` gets `stale_write` (409) and
must reload. A template upload changes no product column and leaves `updatedAt` alone.

If the database write fails after the object was stored, the server deletes the object and answers with the
normal error. It writes one JSON log line per event, and each line carries only the fields listed here:

| Event                    | When                                                           | Fields             |
| ------------------------ | -------------------------------------------------------------- | ------------------ |
| `image_upload_db_failed` | The transaction failed after the object was uploaded           | `key`, `errorType` |
| `product_image_orphan`   | The cleanup delete also failed, so the object stays in storage | `key`              |

`key` is the server-generated storage key and `errorType` is the error class name. No log line contains file
bytes, the original filename, a message or a stack trace.

There is no `DELETE`. Removing an image is a `PATCH /api/admin/products/[id]` of `imageKeys` (removing the
last image of an active product returns `rule_violation`). Removed or orphaned objects stay in storage until a
later cleanup job. Template writes still check only the format of `templateImageKey`, not that the object exists.

#### Error codes

All errors use the envelope in [Conventions](#conventions).

| Error code               | HTTP status |
| ------------------------ | ----------- |
| `invalid_input`          | 400         |
| `unauthenticated`        | 401         |
| `forbidden`              | 403         |
| `mfa_required`           | 403         |
| `mfa_invalid_code`       | 403         |
| `not_found`              | 404         |
| `mfa_already_enabled`    | 409         |
| `mfa_not_enrolled`       | 409         |
| `mfa_enrollment_expired` | 409         |
| `slug_taken`             | 409         |
| `label_taken`            | 409         |
| `name_taken`             | 409         |
| `stale_write`            | 409         |
| `rule_violation`         | 409         |
| `payload_too_large`      | 413         |
| `unsupported_media_type` | 415         |
| `rate_limited`           | 429         |
| `internal_error`         | 500         |
| `service_unavailable`    | 503         |

`internal_error` is the only code whose message this contract fixes: `"Something went wrong."`. It never
carries database errors, causes or request data.

### Admin MFA endpoints

These four endpoints enrol, verify and reset two-factor authentication for the signed-in staff member or
admin. They are not part of the catalogue model. All are `POST`, take and return JSON, and use the error
envelope in [Conventions](#conventions). Every response, success or error, carries
`Cache-Control: no-store` and `Pragma: no-cache`.

Access:

- `enroll`, `confirm` and `verify` use `requirePrivilegedIdentity`. It accepts a signed-in **staff or admin**
  session in **either** MFA state: one that has not passed MFA, and one that already holds a fresh MFA
  verification. The guard never checks MFA itself, and it does not grant access to any other admin endpoint.
  The session must have been created after the admin row last changed and be under 12 hours old; otherwise
  `unauthenticated` (401). A signed-in user with no enabled admin or staff row gets `forbidden` (403).
  What the service then does depends on enrolment, not on the session state:
  - `enroll` and `confirm` return `mfa_already_enabled` (409) once MFA is enabled for the account, so an
    already-verified session gets that error.
  - `verify` returns `mfa_not_enrolled` (409) before enrolment. Once enrolled it checks the code whether or
    not the session was already verified.
- `reset` accepts only an **admin** session that has already passed MFA (`requireVerifiedAdminIdentity`).
  No session returns `unauthenticated` (401), staff or a non-admin returns `forbidden` (403), and an admin
  session without a fresh MFA verification returns `mfa_required` (403).

Request order, same as the other admin writes: guard, then the same-origin check (a missing or different
`Origin` returns `forbidden` 403), then `Content-Type` must be `application/json` (`unsupported_media_type`
415), then the 64 KB limit (`payload_too_large` 413), then JSON parse and strict schema (`invalid_input` 400;
unknown keys are refused). Only then are the rate limits checked.

Rate limits (per admin and per client IP, both must pass; `confirm` and `verify` share one budget):

| Endpoint group         | Per admin  | Per IP      |
| ---------------------- | ---------- | ----------- |
| `enroll`               | 5 / 15 min | 15 / 15 min |
| `confirm` and `verify` | 5 / 15 min | 20 / 15 min |
| `reset`                | 3 / 1 hour | 10 / 1 hour |

Over a limit returns `rate_limited` (429). If the limiter cannot answer, the endpoint returns
`service_unavailable` (503) and does nothing. Any other unexpected failure returns `internal_error` (500).

#### POST /api/admin/mfa/enroll

Starts enrolment and stores a pending secret that expires after 15 minutes. Request body: `{}` (no keys).

Response 200:

```json
{
  "secret": "<base32 secret>",
  "otpauthUri": "otpauth://totp/...",
  "expiresAt": "2030-01-01T00:15:00.000Z"
}
```

Errors: `mfa_already_enabled` (409, MFA is already on), `mfa_invalid_code` (403, the admin's credentials could
not be loaded for this session), plus the common errors above.

#### POST /api/admin/mfa/confirm

Confirms enrolment with a code from the authenticator app, enables MFA, marks the current session verified and
returns the recovery codes. The codes are shown only in this response. Request body:
`{ "code": "123456" }` (exactly six digits).

Response 200:

```json
{ "verified": true, "recoveryCodes": ["XXXX-XXXX-XXXX-XXXX", "..."] }
```

`recoveryCodes` holds 10 single-use codes.

Errors: `mfa_invalid_code` (403, wrong or replayed code, or credentials not found), `mfa_enrollment_expired`
(409, no pending enrolment or it expired; call `enroll` again), `mfa_already_enabled` (409), plus the common
errors above.

#### POST /api/admin/mfa/verify

Step-up verification for an enrolled staff member or admin. Request body is exactly one of
`{ "code": "123456" }` (six digits) or `{ "recoveryCode": "XXXX-XXXX-XXXX-XXXX" }` (16 to 32 characters after
trimming; hyphens, spaces and case are ignored). A recovery code works once.

Response 200: `{ "verified": true, "method": "totp" }` or `{ "verified": true, "method": "recovery" }`.

Errors: `mfa_invalid_code` (403, wrong, replayed or already used code, or a malformed recovery code),
`mfa_not_enrolled` (409, MFA is not enabled for this account), plus the common errors above.

#### POST /api/admin/mfa/reset

Turns off the signed-in admin's own MFA so they can enrol again. It needs a fresh code as proof. It invalidates
the admin's existing sessions. Request body: same as `verify`.

Response 200: `{ "reset": true }`.

Errors: `forbidden` (403, not an admin), `mfa_required` (403, session not MFA-verified),
`mfa_invalid_code` (403, wrong code, or the database refused the proof), `mfa_not_enrolled` (409), plus the
common errors above.

### POST /api/checkout

Request (no prices, ever):

```
{ "items": [ { "productSizeId": "uuid", "designId": "uuid", "quantity": 1 } ],
  "shippingAddress": { "name": "", "line1": "", "line2": "", "city": "", "state": "", "postalCode": "", "country": "US", "phone": "" },
  "email": "string" }
```

Response: `{ "orderId": "uuid", "orderNumber": "string", "razorpayOrderId": "string", "amountUsdCents": 0, "currency": "USD", "guestOrderToken": "string?" }`

(Add the remaining shapes here, one section per endpoint, before the frontend starts that screen.)

## Change process

1. Propose the change in a pull request that edits this file only.
2. The other developer approves it.
3. Then build both sides against it.
