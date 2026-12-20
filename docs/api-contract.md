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

`planned` (agreed, not built) / `mock` (mock data exists) / `live` (merged and working)

## Catalogue model

`Category -> Product -> Sizes`. Each size is still one priced option. Its `label` is the display text and
must be unique per product. Combinations go in the size label, for example `"12 x 16 in, black frame"`.
A size may also carry `attributes`, a flat map of option name to option value, so the storefront can build
option selectors instead of parsing the label. For example:
`{ "shape": "Circle", "pack": "3", "hardware": "With Base" }`.

Price comes only from `priceUsdCents`. The server never calculates a price from `attributes`.

Optional templates hold customizer settings. A template with `sizeId: null` applies to every size of its
product.

The fixed category slugs are:

- `canvas-wall-art`
- `posters-framed-prints`
- `home-lifestyle`
- `personalized-gifts`

## Endpoints

| Method | Path                                            | Purpose                                               | Who                  | Phase | Status  |
| ------ | ----------------------------------------------- | ----------------------------------------------------- | -------------------- | ----- | ------- |
| GET    | /api/categories                                 | List categories and their active products             | Public               | 2a    | live    |
| GET    | `/api/products?category=<slug>`                 | List active products in a category                    | Public               | 2a    | live    |
| GET    | /api/products/[slug]                            | One product: sizes, prices, variants and templates    | Public               | 2a    | live    |
| POST   | /api/uploads                                    | Issue a signed upload link for a photo                | Customer or guest    | 3a    | planned |
| POST   | /api/designs                                    | Save a design (settings and file keys)                | Customer or guest    | 3b    | planned |
| GET    | /api/designs/[id]                               | Load a saved design and a short-lived preview link    | Owner                | 3b    | planned |
| POST   | /api/checkout                                   | Create a pending order and Razorpay order             | Customer or guest    | 4a    | planned |
| POST   | /api/webhooks/razorpay                          | Confirm payment (server to server)                    | Razorpay             | 4b    | planned |
| GET    | /api/orders                                     | Order history                                         | Customer             | 5a    | planned |
| GET    | /api/orders/[id]                                | Order detail and status                               | Owner or guest token | 5a    | planned |
| POST   | /api/contact                                    | Save a support message                                | Public, rate limited | 5a    | planned |
| GET    | /api/admin/orders                               | List orders by status                                 | Staff, admin         | 5a    | planned |
| GET    | /api/admin/orders/[id]                          | Order detail with address and print-file link         | Staff, admin         | 5a    | planned |
| PATCH  | /api/admin/orders/[id]                          | Update status, CanvasChamp reference, tracking, notes | Staff, admin         | 5a    | planned |
| GET    | /api/admin/categories                           | List categories, including archived records           | Staff, admin         | 2a    | planned |
| POST   | /api/admin/categories                           | Create a category                                     | Admin                | 2a    | planned |
| PATCH  | /api/admin/categories/[id]                      | Edit or archive a category                            | Admin                | 2a    | planned |
| GET    | /api/admin/products                             | List products, including archived records             | Staff, admin         | 2a    | planned |
| POST   | /api/admin/products                             | Create an inactive product                            | Admin                | 2a    | planned |
| GET    | /api/admin/products/[id]                        | Get one product, including archived records           | Staff, admin         | 2a    | planned |
| PATCH  | /api/admin/products/[id]                        | Edit or archive a product                             | Admin                | 2a    | planned |
| POST   | /api/admin/products/[id]/sizes                  | Create a product size                                 | Admin                | 2a    | planned |
| PATCH  | /api/admin/products/[id]/sizes/[sizeId]         | Edit or archive a product size                        | Admin                | 2a    | planned |
| POST   | /api/admin/products/[id]/templates              | Create a product template                             | Admin                | 2a    | planned |
| PATCH  | /api/admin/products/[id]/templates/[templateId] | Edit a product template                               | Admin                | 2a    | planned |
| POST   | /api/admin/products/[id]/images                 | Upload a gallery or template image                    | Admin                | 2a    | planned |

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
          "imageUrl": "string | null",
          "fromPriceUsdCents": 4900,
          "currency": "USD"
        }
      ]
    }
  ]
}
```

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
5. A product with no active size is not listed (it has no price), and its own detail page returns HTTP 404
   with error code `not_found`.
6. If one product has corrupt data, the list endpoints skip it and still return HTTP 200. That product's own
   detail page returns HTTP 500 with error code `internal_error`.
7. On `GET /api/products`, send only `category`; any other query parameter returns HTTP 400 with error code
   `invalid_input`. `GET /api/categories` and `GET /api/products/[slug]` ignore unknown parameters.

### Phase 2a admin endpoints

#### Access and concurrency

- `GET /api/admin/categories`, `GET /api/admin/products` and `GET /api/admin/products/[id]` use
  `requireStaffOrAdmin`. Archived records are included.
- Every Phase 2a admin `POST` and `PATCH` uses `requireAdmin`.
- Every admin endpoint returns `unauthenticated` (401) or `forbidden` (403) before reading the request body.
- Every admin write requires a same-origin `Origin` header.
- Every `PATCH` body includes `expectedUpdatedAt`, containing the record's current `updatedAt` as an ISO 8601
  UTC string. A stale value returns HTTP 409 with error code `stale_write`.
- Admin catalogue resources never support `DELETE`. Archiving sets `active` to `false`.
- Every write inserts an `admin_audit_log` row in the same database transaction.

#### Product writes

`POST /api/admin/products` always creates the product with `active: false`.

`PATCH /api/admin/products/[id]` accepts `categoryId`, `slug`, `name`, `description`, `productType`,
`sortOrder`, `active` and `imageKeys`, in addition to `expectedUpdatedAt`. `imageKeys` can only reorder or
remove existing images.

A product can become active only when it has at least one active size, at least one image and an active
category.

#### Size writes

`POST /api/admin/products/[id]/sizes` and `PATCH /api/admin/products/[id]/sizes/[sizeId]` accept `label`,
`widthIn`, `heightIn`, `priceUsdCents`, `sortOrder`, `active` and optional `attributes`. The PATCH body also
includes `expectedUpdatedAt`. `priceUsdCents` must be an integer from 1 through 1000000.

A PATCH that sends `attributes` replaces the whole map. Attributes have these rules:

- At most 8 entries.
- Names contain only lowercase letters, digits and underscore, and are 1 to 32 characters long.
- Values are plain text, 1 to 64 characters long, with no HTML.
- Values are strings only, never prices or numbers that affect pricing.
- Invalid attributes return HTTP 400 with error code `invalid_input`.

Archiving the last active size of an active product returns HTTP 409 with error code `rule_violation`.

#### Template writes

`POST /api/admin/products/[id]/templates` and
`PATCH /api/admin/products/[id]/templates/[templateId]` manage the optional customizer templates. The PATCH
body includes `expectedUpdatedAt`.

#### Image uploads

`POST /api/admin/products/[id]/images` accepts multipart form data with:

- `file`: one JPEG, PNG or WebP image, at most 8 MB. The server re-encodes the image before storing it.
- `purpose`: either `"gallery"` or `"template"`.

Gallery images must have a shortest side of at least 1200 px. A product can have at most 10 gallery images.

#### Error codes

All errors use the envelope in [Conventions](#conventions).

| Error code               | HTTP status |
| ------------------------ | ----------- |
| `invalid_input`          | 400         |
| `unauthenticated`        | 401         |
| `forbidden`              | 403         |
| `not_found`              | 404         |
| `slug_taken`             | 409         |
| `label_taken`            | 409         |
| `stale_write`            | 409         |
| `rule_violation`         | 409         |
| `payload_too_large`      | 413         |
| `unsupported_media_type` | 415         |
| `internal_error`         | 500         |

`internal_error` is the only code whose message this contract fixes: `"Something went wrong."`. It never
carries database errors, causes or request data.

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
