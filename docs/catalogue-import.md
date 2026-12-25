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
  is written. Errors name a row number and a message only, in the same `Row N: message` form in a dry run and with `--confirm` (the header is row 1). They never include a connection detail.
- The services each use their own transaction, so there is no single transaction per product. A failure
  stops the run with a nonzero exit and leaves what was already written. Fix the cause and run the same
  command again: it plans from the database, skips what exists and finishes the job.
- Every environment value other than the database URL is an explicit fake (from
  `scripts/verification-env.mjs`) and is never contacted.

## 1. Dry run (anyone, no database)

Run this on its own, in a shell with no import variables set. It opens no database connection:

```sh
node scripts/import-catalogue.ts
```

Expect `Products: create 15`, `Sizes: create 357`, and the "no database connection" line. Any
`Row N: ...` line means the CSV has a problem; fix it before going further.

## 2. Local rehearsal (disposable `_test` database only)

Use a local database whose name ends in `_test`, migrated, with a login role that is a member of
`mm_app` (see `docs/database-security.md`) and one enabled admin row. Then run the write command from
section 3 with that URL and no `--target=remote`.

## 3. Supabase dev (a human, on their own machine)

Do each step as its own paste. Do not combine steps, and never paste a whole connection string.

### Step 1: dry run first

Run the dry run from section 1 and read its output (`create 15`, `create 357`). Do not continue until
it looks right.

### Step 2: create the admin row (once)

Skip this if the importing admin row already exists; select its `id` instead
(`select id, role, disabled_at from admin_users where email = '<your admin email>';`). The row must have
role `admin` (not `staff`) and no `disabled_at`.

Run this as the database owner, in the Supabase SQL editor, by hand. It is data, not a migration. The
Supabase `postgres` role bypasses row-level security, so the owner connection can write `admin_users`.
Use your own admin email:

```sql
insert into admin_users (email, role) values ('<your admin email>', 'admin') returning id;
```

Copy the `id` it returns. It is the value for `IMPORT_ADMIN_USER_ID` in step 4.

### Step 3: ask for the password (run this on its own)

The import connects as the **app login role**, `mm_app_login`, which is a member of `mm_app`. Never use
the owner, the `postgres` role or the migration URL. Through the Supabase session pooler the username
form is `mm_app_login.<project-ref>`. For the dev project the project ref is `huunhzljtegvklxuzzog`, the
host is `aws-0-us-east-1.pooler.supabase.com`, the port is `5432` and the database is `postgres`.

Run this on its own:

```sh
unset IMPORT_DATABASE_URL IMPORT_ADMIN_USER_ID; read -s -p "mm_app_login password: " PW; echo
```

Paste the password and press Enter. Nothing is echoed.

> **Warning:** paste this line alone. If the `read -s` line is pasted together with the lines of step 4,
> the silent prompt swallows the next pasted line as the password, and the next step then runs without it.

### Step 4: build the URL and set the admin id (run this on its own)

Run this on its own, after step 3 has returned to a normal prompt. Replace `<uuid of the admin_users row>`
with the id from step 2:

```sh
export IMPORT_DATABASE_URL="postgresql://mm_app_login.huunhzljtegvklxuzzog:${PW}@aws-0-us-east-1.pooler.supabase.com:5432/postgres"; unset PW
export IMPORT_ADMIN_USER_ID=<uuid of the admin_users row>
```

The password never appears in a pasted command. If it contains URL special characters (`@ : / ? #`),
percent-encode them or set a password without them.

### Step 5: write (run this on its own, after reading the step 1 dry run)

The database name is `postgres`, which does not end in `_test`, so `--target=remote` is required:

```sh
node scripts/import-catalogue.ts --confirm --target=remote
unset IMPORT_DATABASE_URL IMPORT_ADMIN_USER_ID
```

The `unset` line runs even after a failure, so the variables never stay in the shell. The output ends
with `Done. Products: created 15 ... Sizes: created 357, updated 0, unchanged 0.` A CSV or plan problem
prints `Row N: message` lines (and nothing about the connection) and writes nothing. To run the write
command a second time, repeat steps 3 and 4 first, because step 5 unset the variables. The second run
must report `created 0, updated 0, unchanged 357`.

### Step 6: verify with SQL (read-only)

Run this in the Supabase SQL editor after step 5. The audit counts assume an empty audit log before the
first run: earlier product or size changes (for example from the admin screens) add to them.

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
commands (section 3). Only that size is updated, with an audit row recording the old and new cents. Prices can still be
edited in the admin screens; an import run will set them back to the CSV values, so keep the CSV current.

## Adding part 2

1. Add `data/catalogue/launch-catalogue-part2.csv` with the same twelve columns, in this order:
   `product_slug, product_name, category_slug, purchase_mode, product_type_hint, size_label, height_in,
width_in, price_cents, compare_at_price_cents, attributes_json, sort_order`.
2. Dry run it: `node scripts/import-catalogue.ts --file=data/catalogue/launch-catalogue-part2.csv`.
3. Add a test beside `src/server/services/catalogue-import/real-catalogue.test.ts` that loads the file and
   asserts its product and size counts.
4. Run section 3 (steps 1 to 6) with `--file=data/catalogue/launch-catalogue-part2.csv` added to the
   dry run and write commands. Part 1 and part 2 do not overlap unless they share a product slug; a
   shared slug adds only the new sizes.

Things to know when preparing the file:

- **No blank lines.** The file must end right after the last row's line break. A blank line anywhere,
  including a trailing blank line at the end, rejects the whole file.
- **Leading zeros are accepted.** A number such as `0100` is read as `100`, so a typo like that is not
  caught.
- **Height and width order differs between product families.** `3d-crystal-cubes` reads the first number
  of its size text as the width, and `lyrics-on-canvas` reads it as the height. That is fine: `height_in`
  and `width_in` are nominal until Phase 3 (real print specs), so do not "fix" the order.
