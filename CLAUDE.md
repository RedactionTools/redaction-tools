# redaction-tools

Catalog/directory of redaction tools with benchmarks and a leaderboard.
`backend/` is Django + django-ninja; `frontend/` is Next.js on bun.

`DEVELOPMENT.md` covers setup, the auth flow and the schema pipeline.

## Use `make`, not the underlying tools

`make help` lists every target. Targets are namespaced per component
(`backend-*`, `frontend-*`) and the unprefixed aggregates run the task
everywhere: `make test`, `lint`, `fmt`, `check`, `schema`, `install`.

Run `make backend` / `make frontend` rather than `uv run manage.py runserver` or
`bun run dev`, so the ports stay consistent.

| Service | URL |
| --- | --- |
| Backend | http://localhost:8007 (`/admin/`, `/api/v1/docs`, `/api/v1/health`) |
| Frontend | http://localhost:3007 |
| Postgres | 5432 by default; **5433 on this machine** (5432 is taken) |
| Mailpit | http://localhost:8025 (dev inbox; SMTP on 1025) |

## The API contract is generated, in two steps

The chain is: Python routers → `backend/openapi.json` → `frontend/src/lib/api/generated/`.
Both generated artifacts are **committed**, and CI fails if either is stale.

After changing any endpoint:

```bash
make schema   # regenerates openapi.json AND the TypeScript client
```

- **Never hand-edit** `backend/openapi.json` or anything under
  `frontend/src/lib/api/generated/`.
- Operation ids come from the **view function name** (`RedactionAPI` in
  `config/api.py` overrides ninja's dotted-path default). `def get_me` becomes a
  `useGetMe()` hook, so view names must be unique across the whole API —
  `backend/tests/test_openapi_schema.py` enforces that.
- The spec declares no 4xx responses, so generated hooks are typed with
  `ApiError` via the `Register` augmentation in `src/types/react-query.d.ts`.

## Auth

The frontend never uses session cookies against `/api/`. It gets a Google ID
token (or an emailed code - below), trades it at `/_allauth/app/v1/auth/provider/token` for our own JWT pair,
and sends the access token as a bearer. Refresh tokens **rotate** — the new one
must replace the old. Access tokens live 15 minutes.

Session cookies still exist, but only for the Django admin and the
server-rendered `/accounts/` allauth views.

**Email sign-in is ours, not allauth's** (`apps/accounts/email_login.py`, next-auth provider
`email`). One mail carries a code and a link that share one row, so using either spends both. It
is sent in the request, never queued, because it carries the raw secrets. Requesting answers 204
for every address. The verify page acts on a button, never on load.

Google credentials come from environment variables, **not** a `SocialApp` row in
the admin — configuring both raises `MultipleObjectsReturned`.

## The catalog lives in `apps/catalog/`

The parts that bite if you miss them:

- **`Tool.is_listable()` is the public gate.** It reads related rows, so it runs in Python, not
  SQL - which is why `ToolQuerySet.listable()` returns a list. Every public route filters
  through it; a tool that fails it is a row, not a page.
- **Filtering is OR within a dimension, AND across.** That means one chained `.filter()` per
  dimension in `apps/catalog/filters.py`; a single combined `__in` would OR everything and turn
  each added filter into a widening one.
- **`PlanPrice.save()` pins anything non-crawler.** Staff and vendor figures are authoritative
  by default, so the crawler (phase 2) can never overwrite one.
- **Owners never write a price.** `PriceProposal` is the only path, and it publishes through the
  admin as `source=VENDOR`, pinned and badged.
- **Every screenshot upload goes through `apps/catalog/screenshots.py`**, from all three surfaces
  (admin, owner API, MCP). It renders the WebP widths in `images.py` and names every file after the
  SHA-256 of its source - which is what lets `/media/` be served `immutable`, and why files are
  deleted only when the last row sharing that digest goes. A vendor upload lands `pending`; only an
  editor publishes it. Adding a width is `manage.py rerender_screenshots`, not a re-collection.
- **Cost tables convert currencies at the ECB's daily reference rates** (`exchange_rates.py`,
  refreshed daily by a qcluster schedule, served at `/catalog/exchange-rates`). Only the
  Total and Per page cells are converted, marked `≈`; the published price stays the vendor's.
  With no rates yet, tables fall back to ranking only plans that share a currency.
- **Seed migrations are idempotent** and guarded by an existence check. They put 7 tools in every
  test database, so a test asserting "the catalog is empty" will not hold.
- Catalog routes and `sitemap.ts` are `force-dynamic`: `next build` runs with no backend (CI
  builds the image), so anything prerendered would bake an empty catalog into the bundle.
- `orval.config.ts` sets neither `useQuery` nor `useMutation` on purpose - each applies to every
  operation, so setting either gives POSTs query hooks or GETs mutation hooks.

## The staff MCP server lives at `/mcp`

`DEVELOPMENT.md` has the full picture. What bites:

- **It is outside the generated contract.** `make backend-schema` exports `config.api.api`
  only, so an MCP change must leave `openapi.json` and the Orval client untouched -
  `make schema && git diff --exit-code` is the check.
- **Writes go through `apps/catalog/staff.py`, never straight to the ORM.** That module
  imports neither ninja nor MCP and takes `user` explicitly, which is what keeps the price
  rules in one place and every write attributable. Refusals are `StaffError`; the MCP layer
  turns them into an in-band `isError` a model can correct from.
- **Its OAuth consent page is the frontend's `/mcp/authorize`**, not django-mcpz's. The backend
  metadata points there (`apps/accounts/mcp_oauth.py`), the page uses the ordinary Google sign-in
  and calls `/api/v1/auth/mcp-authorizations`, which *is* in the generated contract. Token,
  register and revoke stay django-mcpz's.
- **`Tool.is_listable()` delegates to `listability_blockers()`** in `models.py`. Change the
  bar there. It is a generator so `is_listable()` still short-circuits, which matters
  because the public list runs it over every published tool on every request.
- **`set_plan_price` closes only the matching (currency, billing period, overage) slot.**
  `PriceProposalAdmin.approve_proposals` closes every current row, which retires a metered
  plan's overage rate along with its monthly fee - copy the service, not the admin.
- **A credit pack is a `PlanPrice` with `pack_quantity` set** (one-time, never overage), and each
  pack size is its own slot (`uniq_current_plan_pack`). Past a plan's allowance the calculator buys
  the least costly set of whole packs, ahead of any overage rate. `entry_price` never treats a pack
  as the "from" figure. `remove_plan_price` retires a figure without a replacement.
- Optional MCP parameters are `msgspec.UNSET`, and a numeric constraint goes on the inner
  type: `Annotated[int, Meta(ge=0)] | UnsetType`.
- **`catalog_add_screenshot` fetches a URL**, because MCP carries no files. That makes it a
  server-side fetch from inside the compose network, so it runs through `validate_external_url`
  and re-checks every redirect hop - a 302 into 169.254.169.254 is the whole attack.
- **One MCP tool per table.** A plan, its caps and each of its prices are written by
  separate tools, because a single call that creates all four can half-succeed and because
  a price carries provenance a plan does not. `create_plan` reports
  `has_pricing_position` so a caller can tell it has not finished.
- **The `benchmarks_*` tools read and decide; they never upload.** Cases and runs still come
  from the pdfredeval CLI. `apps/benchmarks/staff.py` wraps `services.review` and
  `services.publish_screenshots` - the functions the admin calls - so a review from Claude
  follows the same rules and sends the same emails. Unlike the public API, it shows holdout
  runs whole.

## Staff edit the tool page in place

`/api/v1/catalog/staff/` (`apps/catalog/staff_api.py`) serves the tool page's inline editors.
`DEVELOPMENT.md` has the details. What bites:

- **Unlike the MCP, it is in the generated contract.** Change a route and run `make schema`. View
  names carry a `staff_` prefix to stay unique.
- **Same rule as the MCP: every write goes through `staff.py`.** The routes only translate, and
  `StaffError` becomes a 422 `detail` through the handler in `config/api.py`.
- **`StaffJWTAuth` returns 403, not 401, for a non-staff account.** A 401 would send the
  frontend off to refresh a token that was never the problem.
- The frontend check (`useIsStaff`) is only cosmetic. The page is public and cached, so the API
  is what actually refuses writes.
- **A staff claim link grants a listing with no review** (`ToolClaimInvite`, `/claim/<token>`).
  Only its hash is stored, it never expires and it redeems once. The off switch is the admin's
  revoke action, not a TTL. It is emailed **in the request, never queued** - django-q keeps task
  arguments in the database, which would store the raw link.

## Owner badges

`DEVELOPMENT.md` has the details. What bites:

- **`apps/catalog/badges.py` decides what a badge claims**, and every badge needs a listable
  tool. Reviewed is the `editorial_reviewed_at` stamp, written only by
  `staff.set_editorial_review`. It is never set in `update_tool`, never by owners.
- **A badge never 404s or breaks.** Anything not earned, or not reachable, draws grey: the image
  sits on someone else's site.
- **`/badge/` must stay outside the `src/proxy.ts` matcher**, like the other publicly cached
  routes, and `color` stays strictly six hex digits - it lands inside the SVG.

## Comments live in `apps/comments/`

`DEVELOPMENT.md` has the details. What bites:

- **A blog target is just a slug.** Posts are frontend MDX, so the backend checks the format and
  nothing else. Tool targets go through `Tool.is_listable()` like every public route.
- **`services.initial_status()` is the only place that decides whether a comment skips review**
  (staff, auto-approve, or `trusted_after` published comments). Edits run it again on purpose.
- **Auto-approve is a `CommentSettings` row, not an env var**, so staff can switch it at runtime.
- **Same rule as the catalog: moderation writes go through `apps/comments/staff.py`.** The staff
  routes (`/comments/staff/`, in the generated contract) and the MCP tools (`comments_*`, not in
  it) only translate. The emails are queued from the services, so every surface sends them.
- **Never serialise `str(user)` on a comment** - it is the email. Use `services.serialize()`.

## The newsletter lives in `apps/newsletter/`

`DEVELOPMENT.md` has the details. What bites:

- **Double opt-in.** Subscribing stores `pending` and mails a link; only the confirm click makes a
  row `active`, and only `active` rows may ever be mailed. Both landing pages act on a button,
  never on load, because mail scanners open links.
- **Subscribing answers 204 whatever the address's state** - never reveal who is on the list. An
  active address keeps its topics until the owner confirms new ones (they ride in the token).
- **Links are `django.core.signing` tokens, nothing stored**, and the email tasks take the row,
  never a link, since django-q keeps task arguments in the database.

## Guest posts live in `apps/blog/`

`DEVELOPMENT.md` has the details. What bites:

- **A `PostSubmission` is a queue row, never a page.** Posts are frontend MDX, so accepting one
  publishes nothing; the admin's `.mdx` download is the editor's starting file.
- **`body_md` is never rendered as HTML on the backend.** Writes go through
  `apps/blog/services.py`, and accept/reject are admin actions over `services.review`.

## Email

Templates live in `backend/apps/core/templates/email/<name>/`; `DEVELOPMENT.md` has the
details. What bites:

- **`body.html` is generated from `body.mjml`** by `make backend-emails` and committed; CI
  fails if it is stale. Never hand-edit it. The compiler is the frontend's pinned `mjml`.
- **Every email needs a `preview.json`** that fills all its variables - a test renders each
  one with it. `make backend-email NAME=<name>` sends it to Mailpit.
- **`subject.txt` and `body.txt` need `{% autoescape off %}`**, or `&` arrives as `&amp;`.
- **Event mail is queued on django-q2 inside `transaction.on_commit`** (`apps/accounts/emails.py`,
  `apps/catalog/emails.py`, `apps/benchmarks/emails.py`), one task per email so a retry cannot resend a sibling. Tests
  need `django_capture_on_commit_callbacks(execute=True)` to see it in `mail.outbox`.
- **Brevo wins whenever `BREVO_API_KEY` is set** (`config/mail.py`), in any environment
  except tests.

## Conventions

- Tests come first; the repo carries tdd-guard's rulebook in
  `.claude/tdd-guard/data/`. One failing test at a time, then minimal code.
  The guard reads `test.json` there, written by `tdd-guard-pytest` (pointed at
  the repo root by `backend/conftest.py`) and `tdd-guard-vitest` (by
  `vitest.config.ts`) - without those it sees no test run and refuses every
  implementation edit. One file serves both suites and the last run wins, so
  run the component's own suite mid-cycle, not `make test`. `DEVELOPMENT.md`
  has the symptom and the check.
- Backend: ruff, line length 100, tests in `backend/tests/`, pytest fixtures in
  `backend/conftest.py`.
- **CI skips the benchmark tests** (marker `benchmark`, applied in `conftest.py`) except the
  one marked `benchmark_smoke`. `benchmarks.yml` runs them all, but only when a change
  touches `apps/benchmarks/`, the scorer submodule or the benchmark tests - a change
  elsewhere that breaks one goes unnoticed, so run `make backend-test` when in doubt.
- Frontend: see `frontend/CLAUDE.md`.
- `.env` files are gitignored; `.env.example` files are the documented contract
  and must stay in sync when a variable is added.
