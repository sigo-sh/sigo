---
name: deploy
description: Deploy the Sigo static Web workbench and Relay Worker to HTTPS hosting / Cloudflare, run post-deploy verification, and execute rollbacks. Use when deploying or updating the Web app or Relay Worker, configuring `SIGO_WEB_ORIGIN` / `SIGO_SERVICE_ORIGIN`, setting better-auth / OAuth / APNs secrets, troubleshooting cross-network 401/403/426 errors, or checking deploy readiness. Covers Web and Relay only; Companion, desktop/mobile packaging, and core ops are outside this skill.
---

# Deploy — Web & Relay Rollout, Verification, and Rollback

Authoritative sources: [README.md](../../../README.md), [docs/self-host.md](../../../docs/self-host.md), `apps/web`, `apps/relay`, `contexts/relay`, and `packages/relay-tunnel`. This skill covers deployment procedures, verification, and rollback.

## Hard Constraints

- **Never execute remote actions by default.** Only deploy or roll back remote resources when the operator explicitly asks in the current session; otherwise run local checks and report gaps.
- **Secrets belong to the operator.** Never generate-and-commit, read into logs/chat, or bundle secrets into build outputs. Keep secret files outside the repository with `chmod 600`.
- **No automated deploy workflow exists in CI.** `.github/workflows/ci.yml` runs quality checks only; green CI does not mean changes are deployed.
- **External services cannot be proven locally.** Report unexecuted remote checks explicitly as unverified with missing prerequisites and next steps per [docs/agents/acceptance.md](../../../docs/agents/acceptance.md).

## Architecture & Config Map

| Surface        | Facts                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web            | `@sigo/web`, Vite static build producing `apps/web/dist` (`index.html` + `assets/*`, including `ghostty-vt-*.wasm`). Optional build-time `VITE_SIGO_OFFICIAL_SERVICE` sets the default service origin; `?service=<origin>` lets one build target any Sigo service                                                                                                                                              |
| Routing        | Path routing ([ADR-0011](../../../docs/adr/0011-web-on-tanstack-start-spa.md)): `/` (`My computers`), `/login`, `/device?user_code=`, `/computers/$environmentId`, `/computers/$environmentId/terminals/$coreId/$terminalId`. Static host must fall back unknown paths to `index.html`                                                                                                                         |
| Relay          | `@sigo/relay-worker` (`sigo-relay`), entry `apps/relay/src/index.ts`, Wrangler `compatibility_date` `2026-02-01`, `send_metrics: false`                                                                                                                                                                                                                                                                        |
| Durable Object | Binding `ENVIRONMENT_RELAY` → `EnvironmentRelay` (one per environment); migrations `v1` → `v2`. Stores only `lastSeenAt`                                                                                                                                                                                                                                                                                       |
| D1             | Binding `DB` → `database_name: "sigo"` (`database_id` intentionally omitted for auto-provisioning); Drizzle migrations in `apps/relay/migrations`                                                                                                                                                                                                                                                              |
| Relay config   | `apps/relay/wrangler.jsonc` omits `routes`, `vars`, and static assets so self-host bundles stay domain-agnostic; custom domains and origins are supplied at deploy time                                                                                                                                                                                                                                        |
| Relay inputs   | Plaintext vars `SIGO_WEB_ORIGIN` (Origin gate + CORS) and `SIGO_SERVICE_ORIGIN` (JWT/grant `iss`); secrets `BETTER_AUTH_SECRET`, optional GitHub/Google/Apple OAuth credentials, optional `EXPO_ACCESS_TOKEN`, and optional APNs Live Activity keys (`APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY`; `APNS_BUNDLE_ID` defaults to `sh.sigo.app`). Cron trigger (`*/5 * * * *`) handles Live Activity expiry |
| Built-in caps  | `SIGO_ENVIRONMENT_QUOTA` (default 3 computers/account), `MAX_TUNNELS` (64/environment), per-IP rate limits via `cf-connecting-ip` (grant 20/min, environments 120/min, push gateway 600/min)                                                                                                                                                                                                                   |

If `BETTER_AUTH_SECRET` or either origin is missing, `readAccountServiceConfig` fails closed: account routes, grant issuance, and browser tunnels are disabled (returning 401) rather than degrading to anonymous access.

## Local Pre-Checks (Run First)

```sh
node --version                          # major version must match .nvmrc
pnpm install --frozen-lockfile
pnpm build                              # full workspace build is required before building web or relay
git status --porcelain                  # confirm you are deploying committed code
pnpm exec playwright install chromium   # first time only
pnpm check
```

Full `pnpm build` is mandatory because `apps/web` and `apps/relay` import compiled `dist` exports from `contexts/*` and `packages/*`.

## Deploying Web

1. Build and verify outputs:

   ```sh
   pnpm build
   test -f apps/web/dist/index.html
   ls apps/web/dist/assets/*.wasm
   grep -o '/assets/[^"]*' apps/web/dist/index.html | head
   ```

2. Hosting requirements:
   - **HTTPS origin** (required for `crypto.subtle`, IndexedDB device keys, and terminal Wasm).
   - **Separate origin from Relay Worker** ([ADR-0002](../../../docs/adr/0002-accounts-and-relay-replace-invites.md)): never serve frontend assets from the Relay Worker origin.
   - **SPA fallback**: rewrite non-file routes (`/login`, `/device`, `/computers/...`) to `index.html`, while serving `/assets/*.js` and `/assets/*.wasm` directly.
   - **Headers**: `Referrer-Policy: no-referrer` and CSP in `apps/web/public/_headers` (`script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`; `connect-src` stays open so users can point at self-hosted services).

3. Deploying to Cloudflare Workers Static Assets (`apps/web/wrangler.jsonc`):

   ```sh
   VITE_SIGO_OFFICIAL_SERVICE=https://<relay-domain> pnpm --filter @sigo/web build
   cd apps/web && pnpm exec wrangler deploy --domain <web-domain>
   ```

   Never place secrets or `.env*` files inside `public/` or `dist/`.

## Deploying Relay

Prerequisites: Cloudflare account authenticated via interactive `wrangler login`, finalized HTTPS Web origin, operator-managed `BETTER_AUTH_SECRET` stored outside the repository, and optional OAuth/APNs secrets.

1. Set `SIGO_WEB_ORIGIN` to the exact Web origin (no path, query, or trailing slash). Mismatches cause HTTP 403 for both browser requests and `curl` calls lacking a matching `Origin`.
2. Prepare an external JSON secrets file (`chmod 600`, e.g., `~/.sigo-secrets/relay-secrets.json`):

   ```json
   {
     "BETTER_AUTH_SECRET": "...",
     "GITHUB_CLIENT_ID": "...",
     "GITHUB_CLIENT_SECRET": "...",
     "GOOGLE_CLIENT_ID": "...",
     "GOOGLE_CLIENT_SECRET": "...",
     "APPLE_CLIENT_ID": "...",
     "APPLE_APP_BUNDLE_IDENTIFIER": "...",
     "APPLE_TEAM_ID": "...",
     "APPLE_KEY_ID": "...",
     "APPLE_PRIVATE_KEY": "<AuthKey_<KEYID>.p8 contents with \\n newlines>"
   }
   ```

   Generate a 32-byte `BETTER_AUTH_SECRET` locally without pasting it into chat or logs:

   ```sh
   node -p "require('node:crypto').randomBytes(32).toString('base64url')"
   ```

   Rotating `BETTER_AUTH_SECRET` invalidates existing sessions, `signing_keys` (clear that table on rotation), issued grants/JWTs, and encrypted OAuth refresh tokens in `account_identities`.

   **Sign in with Apple notes**: All five `APPLE_*` secrets must be present for Apple sign-in to appear in `/.well-known/sigo`. Client secrets are minted on demand as short-lived ES256 JWTs from `.p8`, so no 6-month client-secret rotation is needed; when rotating `.p8`, replace `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY` in the same deploy before revoking the old key.

3. Deploy from a built workspace:

   ```sh
   cd apps/relay && pnpm exec wrangler deploy \
     --var SIGO_WEB_ORIGIN:https://<web-domain> \
     --var SIGO_SERVICE_ORIGIN:https://<relay-domain> \
     --domain <relay-domain> \
     --secrets-file ~/.sigo-secrets/relay-secrets.json
   ```

   - Always include `--domain` and `--var` on every deploy (omitting them unbinds the custom domain or clears plaintext vars).
   - `--secrets-file` merges/overwrites named secrets without deleting unlisted secrets.
   - Verify `Current Version ID` and `ENVIRONMENT_RELAY` bindings in output without printing secret values.

4. D1 & Durable Object migrations:
   - First deploy: `wrangler deploy` auto-provisions D1 `sigo`, then immediately run `pnpm --filter @sigo/relay-worker db:migrate:remote`.
   - Subsequent deploys: run additive `db:migrate:remote` **before** `wrangler deploy`. Migrations are forward-only; split destructive schema drops across two deploys.
   - Durable Object migrations are also forward-only; always add a new migration tag when changing DO classes.

## Local Verifiable Checks

```sh
pnpm build
pnpm --filter @sigo/relay-worker exec wrangler deploy \
  --dry-run --outdir "$(mktemp -d)" \
  --var SIGO_WEB_ORIGIN:https://workbench.example.com \
  --var SIGO_SERVICE_ORIGIN:https://relay.example.com
pnpm exec playwright test --config tooling/tests/playwright.config.ts bootstrap-grant.spec.ts environment-relay.spec.ts
pnpm check
```

Note that `wrangler deploy --dry-run` validates bindings (`ENVIRONMENT_RELAY`, `SIGO_WEB_ORIGIN`) without checking remote secrets or applying migrations.

Expected Relay HTTP boundary matrix (verified locally in `apps/relay/test/bootstrap-grant.test.ts`):

| Request                                                             | Expected                                   |
| ------------------------------------------------------------------- | ------------------------------------------ |
| `POST $RELAY/v1/account/environments/<uuid>/grant` (no Bearer)      | 401 `session_required`                     |
| Same request with another account's Bearer                          | 404 `unknown_environment`                  |
| `OPTIONS` same path (`Origin: $WEB`)                                | 204 + ACAO allowing POST and Authorization |
| `OPTIONS` same path (`Origin: https://evil.example`)                | 403                                        |
| `GET $RELAY/v1/environments` (removed legacy route)                 | 404                                        |
| `GET $RELAY/v1/environments/<uuid>/browser` (non-WebSocket upgrade) | 426                                        |

## Post-Deploy Verification (Remote, Operator-Authorized)

Web:

```sh
W=https://<web-domain>
curl -sS -m 20 -o /dev/null -w "root=%{http_code}\n" "$W/"
curl -sS -m 20 -D - -o /dev/null "$W/" | grep -i referrer-policy
asset=$(curl -sS -m 20 "$W/" | grep -o '/assets/[^"]*\.js' | head -1)
curl -sS -m 20 -o /dev/null -w "asset=%{http_code} type=%{content_type}\n" "$W$asset"
```

Relay:

```sh
R=https://<relay-domain>
curl -sS -m 20 "$R/.well-known/sigo"
curl -sS -m 20 -o /dev/null -w "grant=%{http_code}\n" -X POST "$R/v1/account/environments/00000000-0000-4000-8000-000000000000/grant"
```

Then verify end-to-end: link Companion via `sigo login`, start Companion, sign in at `$W/?service=$R`, open the computer from `My computers`, confirm terminal Wasm renders without CSP/CORS errors, verify reconnect after relay restart, and confirm revocation blocks access.

Common errors:

- Companion upgrade 404 → environment not linked (`sigo login`); 409 → environment key mismatch (state dir recreated); 1008 → challenge signature mismatch.
- Browser 403 → `SIGO_WEB_ORIGIN` mismatch; 401 → invalid/missing account JWT; 503 on grant → Companion cannot fetch `$R/.well-known/sigo` JWKS or clock skew exceeds 30s.

## Rollback

- **Web**: rebuild from the previous commit (`pnpm install --frozen-lockfile && pnpm build`) and re-upload `apps/web/dist`, or use your hosting platform's version rollback. Same-origin rollback preserves IndexedDB device keys and account sessions as long as the protocol is compatible.
- **Relay**:

  ```sh
  pnpm --filter @sigo/relay-worker exec wrangler deployments list
  pnpm --filter @sigo/relay-worker exec wrangler versions list
  pnpm --filter @sigo/relay-worker exec wrangler rollback <version-id> -m "Rollback reason"
  ```

  Rollback switches the Worker version only; it does **not** undo D1 or DO migrations or revert secrets. Confirm the target version is compatible with the current D1/DO schema, then rerun the curl checks above.

## Self-Host Bundle Verification

Verify the standalone Cloudflare self-host bundle (`docs/self-host.md`):

```sh
pnpm turbo run build --filter @sigo/relay-worker
OUT=$(mktemp -d)/self-host
pnpm --filter @sigo/relay-worker pack:self-host "$OUT"
(cd "$OUT" && "$OLDPWD/apps/relay/node_modules/.bin/wrangler" deploy --dry-run --outdir "$(mktemp -d)")
pnpm exec vitest run --project relay apps/relay/test/self-host-pack.test.ts
```

## Completion Criteria

- Local build, Wrangler dry-run, relay Playwright specs, and `pnpm check` are all green (explicitly distinguishing fixture vs. real-core coverage).
- If remote deployment was authorized, record `Current Version ID`, Web/Relay HTTPS origins, curl matrix results, and browser E2E results.
- List every unverified remote step explicitly.
