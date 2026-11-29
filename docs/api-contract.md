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

## Endpoints

| Method | Path                     | Purpose                                               | Who                  | Phase | Status  |
| ------ | ------------------------ | ----------------------------------------------------- | -------------------- | ----- | ------- |
| GET    | /api/products            | List active products with sizes and sub-products      | Public               | 2a    | planned |
| GET    | /api/products/[slug]     | One product: sizes, prices, template settings         | Public               | 2a    | planned |
| POST   | /api/uploads             | Issue a signed upload link for a photo                | Customer or guest    | 3a    | planned |
| POST   | /api/designs             | Save a design (settings and file keys)                | Customer or guest    | 3b    | planned |
| GET    | /api/designs/[id]        | Load a saved design and a short-lived preview link    | Owner                | 3b    | planned |
| POST   | /api/checkout            | Create a pending order and Razorpay order             | Customer or guest    | 4a    | planned |
| POST   | /api/webhooks/razorpay   | Confirm payment (server to server)                    | Razorpay             | 4b    | planned |
| GET    | /api/orders              | Order history                                         | Customer             | 5a    | planned |
| GET    | /api/orders/[id]         | Order detail and status                               | Owner or guest token | 5a    | planned |
| POST   | /api/contact             | Save a support message                                | Public, rate limited | 5a    | planned |
| GET    | /api/admin/orders        | List orders by status                                 | Staff, admin         | 5a    | planned |
| GET    | /api/admin/orders/[id]   | Order detail with address and print-file link         | Staff, admin         | 5a    | planned |
| PATCH  | /api/admin/orders/[id]   | Update status, CanvasChamp reference, tracking, notes | Staff, admin         | 5a    | planned |
| PUT    | /api/admin/products/[id] | Create or edit a product and its sizes                | Admin                | 2a    | planned |

## Shapes (fill in as each endpoint is agreed)

### GET /api/products

Response:

```
{ "products": [ {
  "id": "uuid", "slug": "string", "name": "string", "description": "string",
  "productType": "canvas | acrylic | ...", "imageKeys": ["string"],
  "sizes": [ { "id": "uuid", "label": "12 x 16 in", "widthIn": 12, "heightIn": 16,
               "priceUsdCents": 4900, "currency": "USD" } ],
  "variants": [ { "label": "Wall canvas", "thicknessMm": 38, "material": "canvas" } ]
} ] }
```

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
