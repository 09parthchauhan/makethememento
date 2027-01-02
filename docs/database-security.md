# Database security

How the application reaches Postgres, who it acts as, and what each role may
do. The rules here are enforced by the migrations and proven by the
integration tests in `tests/integration`.

## Two connections, two roles

| Connection             | Role                                                | Used by                                         |
| ---------------------- | --------------------------------------------------- | ----------------------------------------------- |
| Migration (owner)      | The database owner from `DATABASE_URL`              | `drizzle-kit migrate`, integration global setup |
| Application (`mm_app`) | Nologin group role, granted to a login role by hand | All application queries through `withDbActor()` |

`mm_app` is created by migration `0000_mm_app_role.sql`. It cannot log in,
owns nothing, and has no elevated attributes. Each environment's login role
gets membership by hand (`grant mm_app to <login_role>`); no login role or
password is stored in this repository. The application must never connect as
the owner.

### Runtime role gate

`withDbActor()` enforces this on every transaction, before actor settings or
any application query run (`src/server/db/role.ts`). It reads the effective
role (`current_user`) from `pg_roles` and `pg_has_role(current_user, 'mm_app',
'USAGE')` and refuses the transaction with `DatabaseRoleError` ("Database role
is not permitted.") when the role:

- is a superuser or has BYPASSRLS, which would skip row-level security;
- cannot use `mm_app`'s privileges (not a member, or a member without
  INHERIT), so `mm_app` policies and grants would not apply.

A failing check query or any unexpected result is also refused, and the error
never repeats database output. There is no environment switch to skip the
check. Nothing connects at import time, so offline builds are unaffected.
Integration fixtures connect as the owner and `set local role mm_app` inside
each transaction, which satisfies the same check. The gate inspects the
effective role only: a superuser login that switches role at session level
could still `reset role` from raw SQL, so production `DATABASE_URL` must name
the dedicated non-superuser login role itself.

Supabase's `anon` and `authenticated` roles are revoked from every table and
sequence, including default grants, so the Data API cannot reach the schema.

## Actor settings and row-level security

Every table has row-level security enabled and forced, so even the table
owner is subject to policies. All policies apply to `mm_app` only and read
five transaction-local settings:

| Setting                | Meaning                                                     |
| ---------------------- | ----------------------------------------------------------- |
| `app.actor`            | `public`, `customer`, `guest`, `staff`, `admin` or `system` |
| `app.customer_id`      | The customer's own id, when the actor is a customer         |
| `app.guest_session_id` | SHA-256 hex of the guest session cookie, never the cookie   |
| `app.guest_token_hash` | SHA-256 hex of a guest order-link token                     |
| `app.admin_user_id`    | The admin user id, when the actor is staff or admin         |

`withDbActor(actor, fn)` (`src/server/db/client.ts`) is the only way
application code reaches the database. It validates the actor with Zod, opens
one transaction, applies the settings with `set_config(..., true)` so they
die with the transaction, and runs the callback. Callers build the actor only
from verified identity: a session, a hashed cookie or link token, or a
role-checked admin user. With no settings, every policy fails and the
database returns nothing.

Actor summary:

- **public**: reads active categories, and active products in an active
  category with their active sizes and templates (a template tied to an
  archived size is hidden too; a template with no size stays visible); may
  send a contact message. Guests and customers see the same catalogue.
- **customer**: reads and manages their own profile (read-only), addresses,
  designs; opens pending orders and adds items to them; sees a guest order
  when they also hold its link token.
- **guest**: manages the designs of their own session; sees the guest order
  matching their link token, and only that order.
- **staff**: reads all orders, items, payments, designs and customers;
  updates order status and fulfilment details; writes status history and
  notes under their own id; reads and replies to contact messages; reads the
  whole catalogue including archived rows; may append admin audit entries
  under their own id with `actor_role` staff but never read the log. Cannot
  change categories, products, sizes, templates, prices, roles or payments.
- **admin**: everything staff can do, plus category, product, size, template
  and admin-user management, and reading the admin audit log. Audit entries
  must carry the admin's own id and `actor_role` admin.
- **system**: background jobs, the verified webhook and the Auth.js adapter.
  Records payments and webhook events, confirms orders, manages Auth.js
  tables. Reads the whole catalogue. Cannot write the catalogue or the admin
  audit log, or pose as staff in status history.
  Authentication also uses it: the Auth.js adapter and the sign-in flag lookup
  (`loadSignInFlags`) run as `system`, and the request guards in
  `src/server/auth/guards.ts` load the session as `system` before returning
  a narrower customer, staff or admin actor for the actual work. Staff and
  admin roles resolve only from an enabled `admin_users` row whose email
  matches the customer's (ignoring case) and whose `customer_id`, when set,
  is that customer; a linked Google account grants no role by itself.

## Grants worth knowing

- `orders`: SELECT, and INSERT on the data columns only: `order_number`,
  `created_at` and `updated_at` always come from their database defaults, so
  a caller-supplied order number or timestamp fails. UPDATE only on
  `status`, `canvaschamp_ref`, `carrier`, `tracking_number` and `updated_at`.
  Totals, owner, email, shipping address and the guest lookup token are
  fixed at creation for every actor, including the system. A customer or
  guest may only insert a `pending_payment` order.
- `webhook_events`: INSERT, SELECT on metadata columns only, UPDATE only on
  `processed_at`. The raw payload is kept for replay and debugging but is
  never readable by the application. `received_at` is indexed for the 90-day
  purge in Phase 6.
- `contact_messages`: INSERT without `order_id` (a message can never carry
  an order link), with status `new`; staff and admin may UPDATE only
  `status` and `updated_at`.
- `admin_users`: SELECT excludes `two_factor_secret_encrypted`,
  `two_factor_pending_secret_encrypted`, `two_factor_pending_expires_at` and
  `two_factor_last_step`, so `mm_app` cannot select them directly. The
  ciphertext is still reachable through the SECURITY DEFINER function
  `mfa_get_credentials(uuid, text)` when the caller acts as the system actor
  and presents a live session token hash of the target admin (see "Admin MFA
  SECURITY DEFINER functions" below). INSERT and UPDATE are column-level
  grants on non-MFA columns only (see "Inserts go through explicit-column
  helpers").
- `designs`: SELECT, INSERT and DELETE, but UPDATE only on `customer_id`,
  `guest_session_id`, `product_template_id`, `edit_settings` and
  `updated_at` (migration `0003_designs_update_columns.sql`). The original,
  preview and print file keys, `product_size_id`, `id` and `created_at` are
  fixed at creation for every actor, including the system, so a design can
  never be repointed at another design's storage objects.
- `order_items`, `order_status_history`, `order_notes`: SELECT and INSERT
  only. History and notes are never updated or deleted.
- Catalogue (migration `0005_catalogue_privileges.sql`): SELECT and INSERT on
  `categories`, `products`, `product_sizes` and `product_templates`, and
  column-level UPDATE only (UPDATE was revoked first):
  - `categories`: `slug`, `name`, `description`, `sort_order`, `active`,
    `updated_at`.
  - `products`: `category_id`, `slug`, `name`, `description`,
    `product_type`, `image_keys`, `active`, `sort_order`, `updated_at`,
    `purchase_mode` (added by migration
    `0006_products_purchase_mode.sql`, which revokes UPDATE and grants
    the full list again), and `compare_at_enabled` (added the same way by
    `0007_sizes_compare_at_price.sql`).
  - `product_sizes`: `label`, `width_in`, `height_in`, `price_usd_cents`,
    `compare_at_price_usd_cents` (added by migration
    `0007_sizes_compare_at_price.sql`, which revokes UPDATE and grants
    the full list again), `attributes`, `active`, `sort_order`,
    `updated_at`.
  - `product_templates`: `product_size_id`, `variant_label`,
    `template_image_key`, `print_area`, `bleed_px`, `edge_mode`,
    `thickness_mm`, `material`, `active`, `sort_order`, `updated_at`.

  `id`, `created_at`, `currency` and a size's or template's `product_id`
  never change. Policies still limit every write to the admin actor; staff
  and every other actor are refused. Archiving sets `active = false`.
  A template's `(product_id, product_size_id)` is a composite foreign key to
  `product_sizes(product_id, id)`, so a template can never point at another
  product's size; a null size means every size.

- `products.purchase_mode` is `text`, never null, defaults to `buy` and
  is checked to be `buy` or `quote` (`products_purchase_mode_check`).
  Products that existed before migration 0006 became `buy`. Two AFTER ROW
  triggers keep the rule "a quote product never has an active size" for
  every role, the table owner included, and raise `check_violation`
  (23514) with the guard's name as the constraint:
  - `product_sizes_buy_product_only`: inserting an active size, or
    updating a size's `active` or `product_id` so that it is active, is
    refused unless its product is `buy`.
  - `products_quote_without_active_sizes`: changing `purchase_mode` to
    `quote` is refused while the product has an active size.

  Concurrency: the size guard locks the product row `FOR SHARE`, which
  conflicts with the row lock a `purchase_mode` UPDATE takes, so a size
  write and a mode switch on the same product wait for each other. Under
  READ COMMITTED (the application default) the later one then sees the
  earlier one's committed result and is refused; under SERIALIZABLE one of
  them fails with a serialization error (40001). A REPEATABLE READ snapshot
  cannot see a change committed while it waited, so both could commit;
  therefore both guards refuse every write they cover (inserting or
  activating a size, switching to `quote`) whenever
  `transaction_isolation` is `repeatable read`, with the same 23514 guard
  error. Other catalogue writes are unaffected.

  A quote product may hold archived sizes: they stay when a product
  switches to `quote`, remain editable while archived, and are never shown
  publicly. The database allows inserting an archived size on a quote
  product, but the admin API (PR 4b) must refuse creating a size or a
  template for a `quote` product with HTTP 409 `rule_violation`.

  The triggers run after row-level security has allowed the write, so a
  refused actor still gets its permission error; only the admin actor or an
  owner that bypasses RLS reaches them, and both can see every product and
  size. Like the audit-log trigger, they stop mistakes, not a determined
  owner (who can disable them, drop or replace the triggers or functions,
  or skip them with `session_replication_role = replica` as a superuser).
  `mm_app` can do none of these, and cannot call the functions: they are
  SECURITY INVOKER with an empty `search_path` and revoked from PUBLIC. Row-level security policies are unchanged: an active
  quote product in an active category is publicly visible without any size.

- `product_sizes.compare_at_price_usd_cents` is the optional crossed-out
  reference price. It is nullable, and `product_sizes_compare_at_check`
  requires it to be null or both strictly above `price_usd_cents` and at
  most 1,000,000 cents. The check is re-evaluated on every insert and
  update, so raising a price to or above its own reference price is
  refused for every role, the table owner included. The customer always
  pays `price_usd_cents`; the discount percentage is calculated on read
  and never stored.
- `products.compare_at_enabled` is `boolean`, never null and defaults to
  `false`, so products that existed before migration 0007 show no
  reference price. The rule "an enabled product has a compare-at price on
  every active size" is deliberately **not** a database guard trigger: it
  spans two tables in both directions, and an archived size is exempt, so
  the admin service enforces it inside the one transaction that already
  holds the product row with `FOR UPDATE`. Switching the flag on while an
  active size has no reference price, and any size write (create, price
  change, removal of the reference price, restore from archive) that would
  leave an enabled product with such a size, both answer HTTP 409
  `rule_violation`; the product is never silently switched off. Both
  writes take the same product row lock, so a size write and a toggle
  cannot race past each other. A compare-at price that is not above the
  price answers HTTP 400 `invalid_input`, with the check constraint as the
  backstop. Row-level security is unchanged: the two columns are additions
  to tables that already have it enabled and forced, and no policy, table
  or DELETE grant changed.
- `product_sizes.attributes` is `jsonb`, never null, defaults to `{}` and
  must be a JSON object (check constraint). Entry count and name and value
  limits are enforced by the Zod validators, not the database.
- Catalogue check constraints: `product_sizes.price_usd_cents` is between
  1 and 1,000,000 (one cent to $10,000), and `sort_order` is zero or more
  on `categories`, `products`, `product_sizes` and `product_templates`.
- `admin_audit_log`: SELECT (policy: admin only), and INSERT only on
  `admin_user_id`, `actor_role`, `action`, `entity_type`, `entity_id` and
  `changes`; `id` and `created_at` always come from their defaults. There is
  no UPDATE or DELETE grant, and a statement-level BEFORE UPDATE OR DELETE
  trigger raises an exception for every UPDATE, DELETE, `MERGE` and
  `INSERT ... ON CONFLICT DO UPDATE`, by the app role or the table owner.
  The trigger stops mistakes, not a determined owner: the owner can still
  TRUNCATE the table (there is deliberately no TRUNCATE trigger, because the
  integration test reset truncates as the owner), disable the trigger, or
  drop the table, and a superuser can skip it with
  `session_replication_role = replica`. `mm_app` can do none of these. `action` is checked as `entity.verb`, `entity_type` as
  lowercase words, and `changes` must be a JSON object of at most 16 KiB.
  Entries are kept indefinitely and never hold personal data.
- DELETE exists only on `accounts`, `sessions`, `verification_tokens`,
  `addresses` and `designs`. Orders, payments, history, the catalogue and
  the audit log are never deleted.

## Admin MFA SECURITY DEFINER functions (0008–0009)

`mm_app` cannot select `admin_users.two_factor_secret_encrypted` or the
`admin_two_factor_recovery_codes` table directly: column grants exclude the
MFA columns, and the recovery-codes table has forced RLS with a deny-all policy
and zero privileges. The ciphertext is not unreachable, though:
`mfa_get_credentials(uuid, text)` returns it to `mm_app` when the caller acts
as the system actor and supplies a live session token hash of the target admin
(details below). Every MFA credential read and write runs through
`SECURITY DEFINER` functions in `public` (`SET search_path = ''`, no PUBLIC or
`anon`/`authenticated` EXECUTE, granted to `mm_app` only), each refusing any
caller where `current_setting('app.actor', true)` is not `system`. The one MFA
write that does not go through a function is `sessions.two_factor_verified_at`,
which `mm_app` can write directly as the system actor (see the threat model
below):

- `mfa_get_credentials(admin_user_id, session_token_hash)` (0009) also
  requires the session hash to resolve to a live session of the target
  admin's own customer, created after the admin row last changed. Narrowing
  a SECURITY DEFINER function to the invoking request is not possible in SQL
  alone, because the function cannot see who called it; binding the read to
  a secret the caller must already hold — the session token hash — is the
  strongest check SQL can make. **Remaining exposure, stated honestly:** a
  caller that sets `app.actor='system'` AND already possesses a valid session
  token hash of the target admin can still read that admin's ciphertext.
  Session token hashes are SHA-256 digests of 256-bit tokens, stored only in
  `sessions` and never sent to any client, so this requires reading the
  `sessions` table or compromising the server-side session lookup — either of
  which is already a full compromise.
- `mfa_set_pending_secret(admin_user_id, secret_encrypted, expires_at)`
  (0008) requires the system actor but takes no session token hash. It writes
  the pending secret and expiry for any admin who is not disabled and has
  not finished enrolment (`two_factor_enabled_at IS NULL`) and returns
  whether one row changed. The service calls `mfa_get_credentials` first in
  the same transaction, which is what ties enrolment to the admin's own
  session; the function itself does not, and it writes no audit row (the
  service records `mfa.enroll_started` separately).
- `mfa_confirm_enrollment`, `mfa_record_totp_verification`,
  `mfa_consume_recovery_code` and `mfa_self_reset_account` (0008) mutate MFA
  state only for the admin whose own live session token hash is supplied, and
  write their audit row inside the same transaction; no suppression flag
  exists.
- `mfa_reencrypt_secret` (0009) rewrites the stored envelope during a
  `TWO_FACTOR_ENCRYPTION_KEY` rotation, only for that admin's own
  MFA-verified session, preserves `updated_at`, and audits
  `mfa.secret_reencrypted` atomically.
- Trigger `admin_users_access_change_clears_mfa` (0009, `AFTER UPDATE OR
DELETE`, SECURITY DEFINER) clears `sessions.two_factor_verified_at` for every
  session of an admin whose role or `disabled_at` actually changed, or whose
  row was deleted, including when `mm_app` performs the UPDATE and when
  `updated_at` is not touched. Other updates clear nothing. EXECUTE on the
  trigger function is revoked from PUBLIC, `anon`, `authenticated` and
  `mm_app`.

The migration owner must hold SUPERUSER or BYPASSRLS (MFA-003) so these
functions and the trigger work under forced RLS; with a lesser owner they
fail closed instead of widening `mm_app` privileges.

**Threat model.** MFA protects against a stolen Google session; it does not
protect against an attacker who controls the application's SQL connection,
because `mm_app` can write `sessions.two_factor_verified_at` (it holds
SELECT, INSERT, UPDATE and DELETE on `sessions`, and the `sessions_system_all`
policy allows the system actor) and can read the ciphertext by acting as the
system actor. Such an attacker can mark a session verified without a code, or
call `mfa_get_credentials` with a session token hash read from `sessions`.
The database functions narrow what the application code can do by accident or
through a request-level bug; they are not a boundary against a compromised
connection.

## What the database does not enforce

- **Status transitions and history.** Any actor with UPDATE on `orders` can
  set any status value, and writing `order_status_history` is not coupled to
  the change. For now the service layer enforces the allowed transitions and
  writes history for every change (rule 9 in `AGENTS.md`). Phase 5a moves
  this into a single database function that validates the transition and
  writes history together (see `ROADMAP.md`).
- **Totals consistency.** The `orders_total_check` constraint ties the total
  to subtotal + shipping + tax, but nothing yet ties the total to the sum of
  the order items. Phase 4a adds that check and the checkout service
  recalculates every price server-side (see `ROADMAP.md`).

## Inserts go through explicit-column helpers

Drizzle's insert builder always lists every column, using `default` for the
omitted ones, and Postgres requires INSERT privilege on every listed column.
That makes `db.insert(orders)`, `db.insert(contactMessages)` and
`db.insert(adminAuditLog)` fail for `mm_app` by design. `admin_users` also
has column-level INSERT grants for `mm_app` (`email`, `role`, `customer_id`,
`disabled_at`, migration 0008), so a Drizzle insert that lists the MFA columns
or `id`/timestamps fails the same way; list only the granted columns. Always use
`insertOrder()`, `insertContactMessage()` and `insertAdminAuditEntry()` from
`src/server/db/insert.ts`, which list exactly the granted columns.
`insertOrder()` returns the generated `id`, `order_number`, `status` and
timestamps (owners may read their own order back); `insertContactMessage()`
returns nothing because senders may not read messages back, and
`insertAdminAuditEntry()` returns nothing because staff may not read the log.

Money is integer USD cents (`currency` is checked to be exactly `USD`), and
guest session ids, order lookup tokens and Auth.js session tokens are stored
only as SHA-256 hex digests, enforced by check constraints.

## Running things

- Migrations run as the owner: export `DATABASE_URL` and use
  `pnpm db:generate` / `pnpm db:migrate`. Review generated SQL before
  applying it. New tables must get policies and FORCE ROW LEVEL SECURITY;
  extend migration `0002`'s pattern.
- Migration `0004_catalogue_categories.sql` inserts the four launch
  categories with fixed ids and assigns existing `canvas` and `acrylic`
  products to `canvas-wall-art`. Any other `product_type` makes the whole
  migration fail and change nothing, so check the product count read-only
  before applying it to a shared database. The backfill lifts FORCE ROW LEVEL
  SECURITY on `products` for its own statements only, inside the migration
  transaction.
- The development seed is `pnpm db:seed` with a localhost `DATABASE_URL`. It
  inserts six synthetic products, at least one per category: five `buy`
  products with sizes and one `quote` statue with an image and no sizes. It
  refuses remote databases.
- Migration `0006_products_purchase_mode.sql` adds the column with its
  default, so existing products become `buy` without any row-level backfill;
  it needs no change to forced row-level security.
- Migration `0007_sizes_compare_at_price.sql` adds one nullable column and
  one column with a default, so it runs no row-level DML either and needs
  no change to forced row-level security. Existing sizes keep no reference
  price and existing products stay switched off, so the migration changes
  nothing a customer sees.
- Integration tests rebuild a disposable database whose name must end in
  `_test`, set only by an exported `TEST_DATABASE_URL` (`.env.local` is never
  read): `pnpm test:integration`. The host must be `localhost` or `127.0.0.1`
  (or the `postgres` service host when `CI=true`), because setup runs
  `CREATE ROLE ... BYPASSRLS` and must never reach a remote server. CI runs
  the same suite against a `postgres:17` service.
