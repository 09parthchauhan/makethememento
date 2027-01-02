# Personalized gifts store

Setup-only Next.js repository for the store described in
[`docs/architecture.md`](docs/architecture.md). No store features are implemented.
Phase 1 requires explicit approval.

Read [`AGENTS.md`](AGENTS.md) for project rules and commands, and
[`docs/setup.md`](docs/setup.md) for configuration, verification, and deferred work.
Community skill audit results are in
[`docs/skill-audit.md`](docs/skill-audit.md).

## Prerequisites

- Node 24 LTS, pinned in `.node-version` (mirrored in `.nvmrc` for `nvm use`).
- pnpm 12.21.0, pinned in `package.json`. If `pnpm` is not on your path, use
  `corepack pnpm` in the commands below. No global skill installation is needed.

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
```

For local application startup, copy `.env.example` to `.env.local` and configure
all 18 required variables privately. Do not paste credentials into chat or commit them.
`pnpm dev`, `pnpm build`, and `pnpm start` validate the server environment;
configuration errors name the variables, never their values.

Phase 1a added the database schema, migrations and row-level security; see
[`docs/database-security.md`](docs/database-security.md). Integration tests
rebuild a disposable local `*_test` database and need an exported
`TEST_DATABASE_URL` on `localhost` or `127.0.0.1` (see `.env.example`;
`.env.local` is not read): `pnpm test:integration`. `pnpm db:seed` seeds a local
development database with two sample products.

An offline setup build can use the explicitly fake verification configuration:

```sh
node scripts/verification-env.mjs pnpm build
```

This does not configure any real integration. Never use that wrapper for
deployment, real database commands, or live payments.
