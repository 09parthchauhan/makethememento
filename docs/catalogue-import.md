# Catalogue import runbook

Loads `data/catalogue/launch-catalogue-part1.csv` (15 products, 357 sizes, two quote products with no
sizes) into the catalogue. It calls the same admin catalogue services as the admin API, so every rule and
every audit row of the admin API applies. **Agents must never run this against Supabase.** Only a human
runs the write commands below.

## What it does

- Dry run is the default: it parses the CSV, validates every row with the admin validators
  (`src/server/validators/catalog.ts`), prints per-product counts and exits. It opens no database
  connection, so its counts assume an empty catalogue.
- `--confirm` writes. Products are matched by slug and sizes by (product, `size_label`). Re-running with
  the same CSV changes nothing and writes no audit row.
- New products are created **inactive** with no images (a `buy` product cannot be active without one), in
  the category named by `category_slug`. `compare_at_enabled` stays `false`. Quote products get no sizes.
- A changed `price_cents` (or compare-at, size, attributes, sort order) on an existing active size updates
  it through the admin size update; the audit row records the old and new cents.
- Never deleted or archived: sizes that are not in the CSV, archived sizes (left as they are), and any
  existing product field (an existing product is never edited, only its sizes). The script never deletes.
- Audit rows: the admin services write the usual `product.create`, `size.create` and `size.update` rows
  for the import admin. The import adds one `product.catalogue_import` row per product it created or
  changed, so import writes can be found with
  `select * from admin_audit_log where action = 'product.catalogue_import'`.
- Money is whole cents read as digits only; there is no floating point in any price. `height_in` and
  `width_in` are nominal sizes (real print specs come in Phase 3).

### Product descriptions need real text

The description is optional (empty is allowed), so the import leaves it **empty** and invents no text.
Every one of the 15 products needs a real description written in the admin screens before launch:
`3d-crystal-cubes`, `acrylic-prints`, `blankets`, `canvas-prints`, `framed-posters`, `lyrics-on-canvas`,
`mounted-posters`, `playing-cards`, `poster-prints`, `sculptures`, `shaped-canvas`, `split-canvas`,
`statues`, `umbrellas`, `wall-display`. They also need images before they can be activated.

## Safety rules the script enforces

- The target comes only from `IMPORT_DATABASE_URL`. `DATABASE_URL`, `.env` and `.env.local` are never read.
  Without it, `--confirm` refuses.
- The script prints only the masked host and database name, never the URL or any part of the password.
- A database whose name does not end in `_test` is refused unless `--target=remote` is also given.
- The connection must be the app login role (a member of `mm_app`, not the owner, not a superuser). The
  database role gate refuses anything else.
- `IMPORT_ADMIN_USER_ID` must be the id of an existing, enabled `admin_users` row with role `admin`
  (not `staff`). Audit rows carry that id.
- Any problem in the CSV, or a category slug missing from the database, fails the whole run before anything
  is written. Errors name a product slug and a row number only (the header is row 1).
- The services each use their own transaction, so there is no single transaction per product. A failure
  stops the run with a nonzero exit and leaves what was already written. Fix the cause and run the same
  command again: it plans from the database, skips what exists and finishes the job.
- Every environment value other than the database URL is an explicit fake (from
  `scripts/verification-env.mjs`) and is never contacted.

## 1. Dry run (anyone, no database)

```sh
node scripts/import-catalogue.ts
```

Expect `Products: create 15`, `Sizes: create 357`, and the "no database connection" line.

## 2. Local rehearsal (disposable `_test` database only)

Use a local database whose name ends in `_test`, migrated, with a login role that is a member of
`mm_app` (see `docs/database-security.md`) and one enabled admin row. Then run the two commands in
step 3 with that URL and no `--target=remote`.

## 3. Supabase dev (a human, on their own machine)

One-time setup, as the database owner, if the importing admin row does not exist yet. This is data, not a
migration. Use your own admin email; the owner connection must be allowed to write `admin_users` (the
Supabase `postgres` role bypasses row-level security):

```sql
insert into admin_users (email, role) values ('<your admin email>', 'admin') returning id;
```

Then, with the app login role's URL (the role granted `mm_app`, never the owner or the migration URL):

```sh
read -s IMPORT_DATABASE_URL        # paste the app-role URL, press Enter (nothing is echoed)
export IMPORT_DATABASE_URL
export IMPORT_ADMIN_USER_ID='<id returned above>'

node scripts/import-catalogue.ts                              # dry run first
node scripts/import-catalogue.ts --confirm --target=remote    # write (dev database name does not end in _test)

unset IMPORT_DATABASE_URL IMPORT_ADMIN_USER_ID                # always, even after a failure
```

The output ends with `Done. Products: created 15 ... Sizes: created 357, updated 0, unchanged 0.`
Run the write command a second time: it must report `created 0, updated 0, unchanged 357`.

## 4. Verify with SQL (read-only)

```sql
select count(*) as products,
       count(*) filter (where purchase_mode = 'quote') as quote_products,
       count(*) filter (where active) as active_products,
       count(*) filter (where compare_at_enabled) as compare_at_on
from products;                                  -- 15, 2, 0, 0

select count(*) from product_sizes;             -- 357
select p.slug, count(s.id) from products p
  left join product_sizes s on s.product_id = p.id
  group by p.slug order by p.slug;              -- statues and sculptures: 0

select action, count(*) from admin_audit_log
  where action in ('product.create','size.create','product.catalogue_import')
  group by action;                              -- 15, 357, 15 after a clean first run
```

## Changing a price later

Edit `price_cents` (and `compare_at_price_cents` if needed) for the row in the CSV and run the same
commands. Only that size is updated, with an audit row recording the old and new cents. Prices can still be
edited in the admin screens; an import run will set them back to the CSV values, so keep the CSV current.

## Adding part 2

1. Add `data/catalogue/launch-catalogue-part2.csv` with the same twelve columns, in this order:
   `product_slug, product_name, category_slug, purchase_mode, product_type_hint, size_label, height_in,
width_in, price_cents, compare_at_price_cents, attributes_json, sort_order`.
2. Dry run it: `node scripts/import-catalogue.ts --file=data/catalogue/launch-catalogue-part2.csv`.
3. Add a test beside `src/server/services/catalogue-import/real-catalogue.test.ts` that loads the file and
   asserts its product and size counts.
4. Run step 3 with `--file=data/catalogue/launch-catalogue-part2.csv`. Part 1 and part 2 do not overlap
   unless they share a product slug; a shared slug adds only the new sizes.
