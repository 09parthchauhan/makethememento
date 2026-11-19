# Project skill review

Checked on 2026-11-19 against the
[skills.sh audits directory](https://skills.sh/audits) and each skill's detailed
Gen Agent Trust Hub, Socket, and Snyk audit pages.

## Installation and storage

The requested first command, `npx skills add --help`, exited 1 because source is a
required positional argument in this release. `npx skills --help` exposed the
correct flags. The actual downloaded `skills@1.5.18` agent mapping was inspected:
`droid` is supported and its project destination is `.factory/skills`.
Current repository main uses a newer `.agents/skills` compatibility convention;
the pinned installer version avoids that ambiguity.

Every installation used this project directory, no `--global`, and:

```sh
DO_NOT_TRACK=1 DISABLE_TELEMETRY=1 npx skills@1.5.18 add <repository> \
  --skill <names> --agent droid --copy --yes
```

Repository and skill names were shown before installation. `--copy` stores
regular files in `.factory/skills/<name>/`; no home-directory skill is installed.
`skills-lock.json` records upstream paths and computed content hashes.
Custom skills live in the same folder and have no upstream audit.

## Audit results

Each linked skill page links its three detailed audit reports. No failed-audit
skill was installed. The two warned skills were skipped by explicit user choice.

| Repository / skill                                                                                                                      | Gen  | Socket   | Snyk     | Decision                                    |
| --------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------- | -------- | ------------------------------------------- |
| [juliusbrussee/caveman: caveman](https://www.skills.sh/juliusbrussee/caveman/caveman)                                                   | Pass | Pass     | Pass     | Installed first; used in this setup session |
| [vercel-labs/agent-skills: vercel-react-best-practices](https://www.skills.sh/vercel-labs/agent-skills/vercel-react-best-practices)     | Pass | Pass     | Pass     | Installed                                   |
| [vercel-labs/agent-skills: vercel-composition-patterns](https://www.skills.sh/vercel-labs/agent-skills/vercel-composition-patterns)     | Pass | Pass     | Pass     | Installed                                   |
| [supabase/agent-skills: supabase-postgres-best-practices](https://www.skills.sh/supabase/agent-skills/supabase-postgres-best-practices) | Pass | Pass     | Pass     | Installed                                   |
| [obra/superpowers: test-driven-development](https://www.skills.sh/obra/superpowers/test-driven-development)                             | Pass | Pass     | Pass     | Installed with project safeguard            |
| [obra/superpowers: verification-before-completion](https://www.skills.sh/obra/superpowers/verification-before-completion)               | Pass | Pass     | Pass     | Installed                                   |
| [vercel-labs/agent-skills: web-design-guidelines](https://www.skills.sh/vercel-labs/agent-skills/web-design-guidelines)                 | Pass | **Warn** | Pass     | Not installed                               |
| [supabase/agent-skills: supabase](https://www.skills.sh/supabase/agent-skills/supabase)                                                 | Pass | Pass     | **Warn** | Not installed                               |

These are published historical assessments, not a guarantee about the mutable
repository head. Caveman, Postgres, TDD, and verification content hashes differ
from the snapshots shown by some audit reports. Every installed `SKILL.md` was
read in full locally. Do not claim every installed byte was independently
audited or auto-update skills without another review.

## Conflicts and unsafe instructions

- **Caveman:** communication style only. Its instructions explicitly exempt
  security warnings, approval questions, ordered steps needing clarity, and
  persisted code/docs from compression. No remote scripts, cloud routing,
  telemetry hooks, or extra Caveman skills were installed or activated.
  The session followed the skill after reading it; no host mode flag is claimed.
  Future sessions may require `/caveman` or a matching explicit request.
- **React best practices:** recommends libraries such as SWR, `better-all`, and
  LRU caching that are not approved here. Do not install them because a skill
  suggests them. Its `after()` guidance does not replace required Inngest jobs
  for print files and email. Do not cache customer/private data across requests
  or suppress warnings instead of fixing their cause.
- **Composition patterns:** examples mention other state libraries; these are
  not permission to add them. UI providers may hold UI state only; business
  rules still live in services. React 19 guidance applies to this runtime.
- **Postgres best practices:** SQL examples are educational. Implement queries
  with Drizzle parameterization and schema changes through reviewed Drizzle
  migrations. Do not assume Supabase Auth's `auth.uid()` identifies Auth.js
  users. No database command is authorized merely by invoking this skill.
- **TDD:** contains destructive instructions to delete implementation written
  before tests. Root `AGENTS.md` explicitly overrides this: never delete existing
  code or user work because of a skill instruction; add missing tests instead.
  Its Gen report still says Pass while describing this risk. Process rhetoric
  does not override repository or user instructions.
- **Verification:** requires fresh evidence before success claims. No remote
  execution, data transfer, disabled checks, or extra dependencies requested.
- **Skipped web design:** Socket Warn cites a possible prompt-extraction
  pattern in a historical snapshot. Current entry point fetches mutable
  public guidelines before reviewing local files, an external-instruction risk.
- **Skipped Supabase:** Snyk Warn flags third-party-content exposure. Its
  migration workflow calls for direct schema SQL before generating Supabase
  migrations, conflicting with this project's Drizzle-only migration rule.
  Its broader Supabase Auth/CLI/MCP guidance also exceeds this setup's scope.

None of the six installed entry points requests transmitting customer data,
running downloaded scripts, or disabling validation, lint, tests, or security
checks. Library recommendations and destructive TDD instructions remain subject
to the explicit overrides above.

## Local skills

- `.factory/skills/frontend-feature/SKILL.md`: approved UI slice checklist,
  tests first, Server Components, accessibility, mobile-first Tailwind, thin
  routes, and no client business rules.
- `.factory/skills/backend-feature/SKILL.md`: approved service/route checklist,
  Zod, authorization, transactions, idempotency, tests, and reviewed migrations.

Both checklists prohibit starting Phase 1 without approval and preserve user work.

## Preserved upstream formatting

The complete `git diff --cached --check` reports trailing whitespace in vendored
community Markdown, including some intentional Markdown hard line breaks.
Those files remain byte-for-byte installed copies so their provenance is not
silently changed. The same check passes for all project-authored files.
