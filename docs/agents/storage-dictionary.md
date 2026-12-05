# Storage Data Dictionary

This document answers two questions: what Sigo actually persists, and which changes require updating this inventory. It is a hand-maintained semantic index rather than a generated artifact.

**Evaluation summary**: A concise hand-maintained dictionary pays for itself by documenting physical files, key shapes, deletion rules, and plaintext/ciphertext boundaries. A code-generated schema tool does not: local SQLite schemas are small inline DDL strings without a migration directory, and the real value lies in write/delete ownership and secret boundaries rather than raw column lists.

- Last audited: 2026-12-05
- Related docs: state ownership and consistency boundaries in [domain-model.md](../domain-model.md); product behavior in [README.md](../../README.md); acceptance isolation in [acceptance.md](./acceptance.md); Bot storage split in [ADR-0031](../adr/0031-bot-agent-layering-capability-contexts-and-pi-engine-quarantine.md).

## Persisted Stores & Authoritative Sources

`SIGO_STATE_DIR` defaults to `~/.sigo` and is shared by Companion and Desktop. `openAccessDatabase` (called by `AccessStore`) and the two environment-identity constructors enforce `0700` permissions on the directory; `Notifications` does not check directory permissions itself (see below).

| Store                   | Owner                                                                                 | Physical Location                                                                                                                | Authoritative Schema Source                                                                                                                                                                                                          | Write Boundary                                                                                                                                                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access.sqlite`         | `access` / `AccessStore`                                                              | `$SIGO_STATE_DIR/access.sqlite`                                                                                                  | `openAccessDatabase` in `contexts/access/src/infrastructure/access-database.ts`                                                                                                                                                      | `redeemGrant`, `AddDeviceTickets` (`ticket-store.ts`), `createSession`, `confirmDevice`, `touchDevice`, `revokeDevice`, `disconnect`, `setPolicy`, `approve`, `deny`                                                              |
| `environment.sqlite`    | `environment` identity                                                                | `$SIGO_STATE_DIR/environment.sqlite`                                                                                             | `contexts/environment/src/infrastructure/environment-identity.ts`, `relay-identity.ts`, `core-source.ts`                                                                                                                             | `loadEnvironmentId` and `loadRelayIdentity` (write-once); `saveCoreSelection` (overwrites selected core)                                                                                                                          |
| `notifications.sqlite`  | `notifications` / `Notifications`                                                     | `$SIGO_STATE_DIR/notifications.sqlite`                                                                                           | `Notifications` constructor in `contexts/notifications/src/server.ts`; `InboxMarks` constructor in `inbox-marks.ts`                                                                                                                  | `register`, `revoke`, `recordRead`, receipt/delivery helpers inside `run`; `InboxMarks.mark`, `settle`                                                                                                                            |
| `bots.sqlite`           | Bot environment contexts (`bots`, `skills`, `routines`, `connectors`, `model-access`) | `$SIGO_STATE_DIR/bots.sqlite` (WAL, `0700` state dir)                                                                            | Namespaced migrations via `runNamespaceMigrations` in `packages/sqlite-store/src/migrations.ts` (`schema_migrations(namespace, version, name, applied_at)`); `@sigo/bots` schema in `contexts/bots/src/infrastructure/migrations.ts` | Single-transaction multi-repository commits coordinated in `apps/companion` via `@sigo/sqlite-store` (`BEGIN IMMEDIATE` + nested savepoints); strict startup prefix enforcement (`bot_`, `skill_`, `routine_`, `conn_`, `model_`) |
| Bot workspace files     | `bots` / `BotFileStore`                                                               | `$SIGO_STATE_DIR/bots/<botId>/{SOUL.md,MEMORY.md}` (`0600` files inside `0700` dirs)                                             | `contexts/bots/src/infrastructure/bot-file-store.ts`                                                                                                                                                                                 | Written atomically on Bot creation, `Materials` edits, and untainted `bot_update_memory` tool calls; directory removed recursively on Bot deletion                                                                                |
| `pi-engine.sqlite`      | `pi-brain-adapter` (disposable brain execution cache)                                 | `$SIGO_STATE_DIR/pi-engine.sqlite` (WAL)                                                                                         | `@earendil-works/pi-durable/storage/sqlite/node` (`openNodeSqliteStorage`) inside `packages/pi-brain-adapter/src/adapter.ts`                                                                                                         | Exclusively written by `@sigo/pi-brain-adapter` (`Harness`); holds only active fibers, prompt-cache context windows, and `ToolPark` signals; safely deletable and rebuilt losslessly from `bots.sqlite` + `SOUL.md` + `MEMORY.md` |
| `companion.lock`        | `companion` single-instance lock                                                      | `$SIGO_STATE_DIR/companion.lock` (WAL, plus `-wal`, `-shm`)                                                                      | `apps/companion/src/instance-lock.ts`                                                                                                                                                                                                | `startCompanion` writes holder on lock acquisition; `stop()` deletes row                                                                                                                                                          |
| `local-credential.json` | `access` / `LocalOwnerAuth` (local owner)                                             | `$SIGO_STATE_DIR/local-credential.json` (`0600`)                                                                                 | `contexts/access/src/infrastructure/local-owner.ts`                                                                                                                                                                                  | Companion atomically writes via `publish` on listen; `stop()` removes if not overwritten by a newer instance                                                                                                                      |
| Cloud D1 `sigo`         | Cloud contexts (`accounts`, `relay`, `notifications` gw)                              | Worker binding `DB` (persisted locally by Miniflare / Wrangler)                                                                  | `src/infrastructure/schema.ts` (Drizzle) per context; migrations in `apps/relay/migrations/`                                                                                                                                         | better-auth (via `drizzleAdapter`); `linkEnvironment`, `listEnvironmentLinks`, push/live-activity gateway handlers                                                                                                                |
| Relay Durable Object    | `relay` (cloud)                                                                       | One `EnvironmentRelay` per environment (named by environment ID)                                                                 | DO KV `lastSeenAt` (epoch ms); binding in `apps/relay/wrangler.jsonc`                                                                                                                                                                | Companion writes `lastSeenAt` on auth challenge and disconnect; live sockets live in WebSocket attachments                                                                                                                        |
| Browser IndexedDB       | `web`                                                                                 | Current origin's `sigo-device` v1 (Desktop renderer: `sigo-local://workbench` in session partition `persist:sigo-workbench`)     | `apps/web/src/features/environment/device-key.ts`                                                                                                                                                                                    | `getOrCreateDeviceKey`                                                                                                                                                                                                            |
| Browser Web Storage     | `web`                                                                                 | Current origin's `localStorage` / `sessionStorage`                                                                               | `relay-api.ts`, `viewport-preferences.ts`, `account-api.ts`, `account-session.ts`, `appearance.ts`, `dev-hud-runtime.ts`, `screen-channel.ts`, `terminal-keyboard-preferences.ts`                                                    | See key inventory below                                                                                                                                                                                                           |
| Browser Cookie          | `web`                                                                                 | Current origin (`sidebar_state`, `sigo_local_<instance>`)                                                                        | `apps/web/src/ui/sidebar.tsx`; local-owner session cookie in Companion                                                                                                                                                               | `SidebarProvider` toggle (7-day expiry); `/api/local/session`                                                                                                                                                                     |
| Mobile device key       | `mobile`                                                                              | iOS Secure Enclave (Keychain reference) / Android Keystore (StrongBox preferred)                                                 | `apps/mobile/modules/device-key/`, `apps/mobile/src/environment/device-key.ts`                                                                                                                                                       | `getOrCreateKey` (natively locked lookup/create); legacy software keys removed in `loadDevice`                                                                                                                                    |
| Mobile SecureStore      | `mobile`                                                                              | iOS Keychain / Android Keystore (`expo-secure-store`)                                                                            | `apps/mobile/src/environment-api.ts`, `push-notifications.ts`, `push-credential.ts`, `sigo.tsx`, `settings/preferences.ts`                                                                                                           | See key inventory below                                                                                                                                                                                                           |
| Desktop account session | `desktop` / `DesktopAccount`                                                          | Electron `userData/account-session.bin`                                                                                          | `storedSessionSchema` in `apps/desktop/src/account.ts`                                                                                                                                                                               | Encrypted via `safeStorage` (`{service, token, account, provider?}`; memory-only if encryption unavailable); deleted on sign-out or 401 from `/v1/account/environments`                                                           |
| Desktop login item      | `desktop` / `LoginItem`                                                               | Electron `userData/login-item.json`; OS login item (macOS/Windows via Electron, Linux `$XDG_CONFIG_HOME/autostart/sigo.desktop`) | `choiceSchema` in `apps/desktop/src/login-item.ts`                                                                                                                                                                                   | `{openAtLogin: boolean}` written only when user toggles the General setting; absent means follow account state (on when signed in, off when signed out). Removed only with `userData`; Companion does not read it                 |
| Onboarding marker       | `companion` / `Onboarding`                                                            | `$SIGO_STATE_DIR/onboarding.json` (`0600`)                                                                                       | `apps/companion/src/onboarding.ts`                                                                                                                                                                                                   | `{completedAt}` (epoch ms) written via `POST /api/onboarding/complete` by local owner; absent shows missing-core onboarding. Removed only with state directory                                                                    |
| Core layout document    | `herdr-core`                                                                          | Core's own document store (outside `SIGO_STATE_DIR`)                                                                             | `contexts/layout/src/contract.ts`, `server.ts`                                                                                                                                                                                       | `editLayout` via core's version CAS                                                                                                                                                                                               |

`new_sqlite_classes` in `wrangler.jsonc` only declares Durable Object deployment storage backing; DO handlers do not write application tables to `ctx.storage`.

Schema evolution constraints:

- Legacy local SQLite stores (`access.sqlite`, `environment.sqlite`, `notifications.sqlite`, `companion.lock`) define inline DDL without a migration directory or `PRAGMA user_version`; column additions require explicit `PRAGMA table_info` + `ALTER TABLE` or recreating the state directory.
- Bot domain storage (`bots.sqlite`) and Durable Object SQLite stores adopt `@sigo/sqlite-store`'s `runNamespaceMigrations` (`schema_migrations(namespace, version, name, applied_at)`), enforcing disjoint table/index/trigger prefixes per namespace at startup and rolling back any violating migration atomically ([ADR-0031](../adr/0031-bot-agent-layering-capability-contexts-and-pi-engine-quarantine.md)).
- `pi-engine.sqlite` uses `@earendil-works/pi-durable`'s internal forward-only SQLite schema and is treated strictly as a disposable cache rebuildable from `bots.sqlite`, `SOUL.md`, and `MEMORY.md`.
- Cloud D1 schemas live in Drizzle schema files; generate migrations with `drizzle-kit generate` and apply with `wrangler d1 migrations apply`. `pnpm db:check` fails if schema and committed migrations drift ([ADR-0003](../adr/0003-drizzle-on-d1.md)).
- Browser and mobile key scopes are used to look up existing credentials; changing scope invalidates stored keys and requires compatibility handling or re-trusting via account.

## `access.sqlite`

| Table                | Columns                                                                                                    | Semantics                                                                                                                                                                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `devices`            | `id` PK, `name`, `kind`, `added_via`, `added_at`, `last_active_at`, `confirmed`                            | Trusted devices. `id` is hex SHA-256 of SPKI DER public key (public key itself is not stored). `name`/`kind` (`phone`, `tablet`, `computer`, `browser`) are self-reported on grant redemption (nullable); `added_via` is `account` or `ticket` (QR code); `confirmed = 0` awaits "That was me" |
| `sessions`           | `digest` PK, `device_id`, `expires_at`                                                                     | AccessSession token digest; 8-hour TTL; expired rows pruned during `createSession`                                                                                                                                                                                                             |
| `used_grants`        | `jti` PK, `expires_at`                                                                                     | Redeemed BootstrapGrant `jti`s; retained 30s past expiry for clock skew and pruned during redemption                                                                                                                                                                                           |
| `revoked_devices`    | `id` PK, `revoked_at`                                                                                      | Locally revoked or denied device IDs; account-signed grants cannot re-trust them until explicitly cleared via `sigo devices restore`                                                                                                                                                           |
| `access_policy`      | `singleton` (fixed `1`), `policy`                                                                          | AccessPolicy: `trust` (auto-trust) or `approve` (new-device approval required); absent row defaults to `trust`. Written by local owner (`setLocalPolicy`) or a trusted device via `/api/policy` with `policy` proof                                                                            |
| `pending_approvals`  | `device_id` PK, `session_digest` UNIQUE, `name`, `kind`, `code`, `requested_at`, `expires_at`, `denied_at` | PendingApproval. `session_digest` is the digest of the token issued with HTTP 202 from `/api/grant` (not active until approved); `code` is the environment-computed verification code; 10-minute TTL; pruned 1 hour after expiry                                                               |
| `add_device_tickets` | `digest` PK, `expires_at`, `redeemed_at`, `device_id`                                                      | AddDeviceTicket ("Add phone" QR code). Stores SHA-256 of ticket only; 5-minute TTL (set to revocation timestamp when canceled); pruned 1 hour after expiry                                                                                                                                     |

- Device identity is derived from the DPoP proof public key in `contexts/access/src/domain/device-proof.ts`, never from a self-reported ID.
- `sessions.device_id` has no cascading foreign key. `AccessStore.revokeDevice` atomically deletes `sessions` and attached `notifications.registrations`, deletes `devices`, and inserts into `revoked_devices` in a single transaction.
- `AccessStore.redeemGrant` atomically checks revocation, records `jti`, writes `devices`, and creates `sessions` (a `jti` PK conflict indicates replay).
- Startup migrations add `used_grants`, `revoked_devices`, and missing `devices` columns via `PRAGMA table_info` / `ALTER TABLE`, and drop legacy local-pairing `invites` tables and `added_via='invite'` rows.
- `redeemTicket` atomically marks `redeemed_at`, writes/confirms `devices` (`added_via='ticket'`, `confirmed=1`), withdraws any pending approval for that device, and creates a session regardless of AccessPolicy. Devices in `revoked_devices` are rejected without consuming the ticket.
- Under `approve` policy, `redeemGrant` records `jti` and inserts into `pending_approvals` (existing trusted devices are unaffected). `approve` atomically deletes the pending row, writes `devices` (`confirmed=1`), and inserts `session_digest` into `sessions`; `deny` sets `denied_at` and inserts into `revoked_devices`.
- No raw session tokens or device private keys exist in `access.sqlite`.

## `environment.sqlite`

Four modules (`environment-identity.ts`, `relay-identity.ts`, `account-login.ts`, `core-source.ts`) open this file with independent connections sharing `busy_timeout`.

| Table            | Columns                                                                | Semantics                                                                                                                                                                                                                                                                             |
| ---------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `environment`    | `singleton` (`1`), `id`                                                | Environment UUID; immutable after creation, shared by Companion and Desktop                                                                                                                                                                                                           |
| `relay_identity` | `singleton` (`1`), `secret`, `public`                                  | ECDSA P-256 private key (PKCS#8 BLOB) and raw 65-byte uncompressed public key (base64url); immutable after creation                                                                                                                                                                   |
| `account_link`   | `singleton` (`1`), `service`, `account_id`, `linked_at`, `unlinked_at` | Service origin and account ID linked via `sigo login`; re-login overwrites and clears `unlinked_at`. Verified on `sigo status` / Companion startup (`checkAccountLink`), setting `unlinked_at` when unlinked. Never stores an account session token                                   |
| `core_selection` | `singleton` (`1`), `socket`, `selected_at`                             | Absolute core socket path chosen by the user in the local workbench (`POST /api/core/select`). `resolveCoreSource` resolves `HC_SOCKET` → this row → local scan. Unavailable selected sockets are retained (not silently fallen back) so UI prompts the user to choose another socket |

- `sigo login` exchanges the device code for a short-lived account session solely to register `EnvironmentLink`, then signs out immediately without persisting the session.
- All four tables enforce `CHECK (singleton = 1)` and omit `PRAGMA foreign_keys`.

## `notifications.sqlite`

| Table                   | Columns                                                                                                                                              | Semantics                                                                                                                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `registrations`         | `device` PK, `registration`, `key`, `token`, `platform`, `registered_at`, `done_only_when_away`                                                      | Device ID, random registration UUID, base64 AES-256-GCM key, Expo push token, `ios`/`android`/`unknown`, initial registration time, and `Done · notify only when away from computer` flag (`1`/`0`)    |
| `deliveries`            | `id` PK, `device`, `request_key`, `request`, `state`, `ticket`, `receipt_due`, `sent_to`, `sent_at`, `read_at`, `handled_at`, `alert`, `replaced_at` | Per-alert deduplication and receipt state; `alert` is `blocked` / `error` / `done`; `replaced_at` marks when a request handled elsewhere sent a replacement update (at most once)                      |
| `inbox_marks`           | (`core_id`, `address`, `kind`) PK, `created_at`, `turn`, `state`, `since`, `until`, `fired`, `marked_at`                                             | Environment-owned inbox marks (`read`, `snooze`, `mute`) shared across trusted devices; at most one row per `(core_id, address, kind)`                                                                 |
| `gateway_registrations` | `device` PK, `service`, `token`, `platform`                                                                                                          | Push registrations synced to a server push gateway. Not cascade-deleted on device revoke so the push loop can explicitly deregister revoked/stale tokens at the origin gateway before removing the row |
| `live_activity_keys`    | `device` PK (FK `registrations.device` CASCADE), `installation`, `key`                                                                               | Live Activity account-level installation UUID and AES-256 display key provided during mobile push registration; deleted when omitted from re-registration                                              |
| `done_turns`            | (`day`, `turn`) PK                                                                                                                                   | "Done today" counter: local calendar `day` and 22-char base64url SHA-256 prefix of `[environmentId, coreId, address, createdAt, turn]`; older days pruned each push cycle                              |
| `gateway_credentials`   | `credential` PK, `device`, `gateway`, `registration`, `current`                                                                                      | Official push-gateway credentials supplied by the official mobile app when signed into a self-hosted service; `current = 1` marks the active credential for that device                                |

- `request_key` deduplicates deliveries (`UNIQUE (device, request_key)`). `request` stores only terminal references, timestamps, and turn numbers—never terminal bytes or prompt bodies. Expo receives only AES-GCM ciphertext (`sealed`, bounded by `MAX_SEALED_PUSH_LENGTH`); decryption keys stay on the environment and mobile Keychain.
- `state` follows `deliverySchema` in `contexts/notifications/src/contract.ts`. On startup, `pending` rows transition to `unknown`; `suppressed` records alerts skipped because a device was viewing the terminal (`read_at` set) or because `done_only_when_away` was active while desktop presence reported active use (`read_at` unset).
- `deliveries.via` stores `""` for direct Expo delivery, the push gateway origin for service-gateway delivery, or `credential <official gateway origin>` for credentialed self-host delivery.
- Startup column migrations via `PRAGMA table_info` / `ALTER TABLE` backfill `platform`, `registered_at`, `alert`, `replaced_at`, `via`, and `done_only_when_away`.
- Device revocation attaches `notifications.sqlite` inside `AccessStore.revokeDevice` (see `PUSH_REGISTRATION_CASCADE`) and deletes `registrations` (cascading `deliveries`). `inbox_marks` belong to the environment and are not deleted on device revocation.
- `herdr.seen` is a core terminal tag storing the last viewed turn as a decimal string; it ends with the terminal, while SQLite `read` rows continue driving notifications.
- `gateway_credentials` rows are created only when `Notifications` uses a gateway. Revoked, stale, or `current = 0` credentials are revoked via `DELETE /v1/push/credential` at the official gateway before local deletion.
- Live Activity report caches live only in memory (re-sent every 10 minutes as a heartbeat, deleted via `DELETE` when the push loop stops).

## `bots.sqlite` & `pi-engine.sqlite` (Bot Foundation Stores, ADR-0031)

- **`bots.sqlite`** is the single authoritative domain SQLite database shared by the five Environment Bot contexts (`@sigo/bots`, `@sigo/skills`, `@sigo/routines`, `@sigo/connectors`, `@sigo/model-access`) under WAL mode and `PRAGMA foreign_keys = ON`.
  - Metadata table `schema_migrations(namespace, version, name, applied_at)` tracks independent forward-only migration streams per namespace.
  - Every table, index, and trigger created by a namespace must begin with its declared prefix (`bot_`, `skill_`, `routine_`, `conn_`, `model_`); startup verification fails closed on prefix violations or unregistered objects.
  - `@sigo/bots` tables (`contexts/bots/src/infrastructure/migrations.ts`, namespace `bots`, prefix `bot_`):

| Table                    | Columns                                                                                                                                                                                                                                                                                                                                                                                            | Semantics                                                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bot_bots`               | `id` PK, `environment_id`, `name`, `preset`, `avatar_seed`, `avatar_tone`, `responsibility`, `runtime`, `agent_driver`, `status`, `created_at`, `updated_at`, `last_activity_at`, `last_message_preview`, `last_message_seq`, `read_seq`, `needs_you_count`, `in_progress_count`, `paused_at`, `soul_updated_at`, `soul_updated_by`, `memory_updated_at`, `memory_updated_by`, `memory_note_count` | Authoritative Bot registry, halftone avatar identity, pause state, multi-device `read_seq` watermark (`unread = last_message_seq > read_seq`), and `SOUL.md`/`MEMORY.md` metadata |
| `bot_conversation_items` | (`bot_id`, `seq`) PK, `id`, `kind`, `turn_id`, `payload_json`, `created_at` (FK `bot_bots.id` CASCADE)                                                                                                                                                                                                                                                                                             | Normalized single-conversation timeline (`user_message`, `assistant_message`, collapsed `activity_summary` with memory receipts, `system_notice`); source for lossless rebuilds   |
| `bot_turns`              | `id` PK, `bot_id`, `operation_id` UNIQUE, `kind`, `status`, `tainted`, `started_at`, `finished_at`, `steering_count` (FK `bot_bots.id` CASCADE)                                                                                                                                                                                                                                                    | Idempotent Bot turn ledger keyed by `operation_id`, tracking active/settled user turns and interjection steering count                                                            |
| `bot_tool_idempotency`   | (`bot_id`, `pi_tool_call_id`) PK, `tool_name`, `status`, `result_json`, `task_id`, `signal_key`, `updated_at` (FK `bot_bots.id` CASCADE)                                                                                                                                                                                                                                                           | At-most-once side-effect receipts for Bot tool calls across retries and `ToolPark` resumes                                                                                        |
| `bot_compaction_mirror`  | `bot_id` PK, `compaction_epoch`, `summary`, `constraints_json`, `compacted_through_seq`, `updated_at` (FK `bot_bots.id` CASCADE)                                                                                                                                                                                                                                                                   | Rolling compaction summaries and verbatim-verified `ConstraintLedger` mirrored from `CompactionHooks`                                                                             |
| `bot_decision_cards`     | `id` PK, `scope_id`, `kind`, `status`, `intent_hash`, `payload_json`, `answer_json`, `answered_by`, `version`, `created_at`, `updated_at`, `expires_at`                                                                                                                                                                                                                                            | Optimistic-CAS DecisionCard store (`@sigo/decision-protocol`) with partial unique pending-intent index                                                                            |
| `bot_engine_outbox`      | `id` PK, `bot_id`, `operation_id` UNIQUE, `kind`, `payload_json`, `status`, `attempts`, `last_error`, `created_at`, `updated_at`                                                                                                                                                                                                                                                                   | Transactional outbox (`@sigo/bot-tooling`) bridging `bots.sqlite` commits to idempotent `BrainEnginePort` submissions and wake signals                                            |

- **Bot workspace files** (`$SIGO_STATE_DIR/bots/<botId>/SOUL.md` and `MEMORY.md`): plaintext markdown owned by `BotFileStore` (`0600` files in `0700` dir). Deleting a Bot via `/api/bots/delete` aborts active turns, removes its `pi-engine.sqlite` session state (`deleteBotSession`), deletes its `bot_bots` row (cascading all `bot_*` child tables), and recursively removes `$SIGO_STATE_DIR/bots/<botId>/`.
- **`pi-engine.sqlite`** is an isolated, disposable SQLite database managed solely by `@sigo/pi-brain-adapter` (`openNodeSqliteStorage`).
  - Stores Pi durable transcripts, active fibers (`GenerationTask`, `ToolTask`, `CompactionTask`), `ToolPark` sleep/signal checkpoints, and session documents (`sigo.bot-registry`, `sigo.bot-meta`, `sigo.parked-tools`).
  - Deleting `pi-engine.sqlite` (and `-wal`/`-shm` sidecars) loses zero authoritative domain truth: `ensureBotSession` rebuilds the Pi conversation from `BotRecoverySeed` (`SOUL.md`, `MEMORY.md`, mirrored `ConstraintLedger` + rolling summary, and post-compaction normalized messages).

## `companion.lock`

Ensures at most one Companion runs per `SIGO_STATE_DIR` ([ADR-0006](../adr/0006-desktop-hosted-companion.md)) using a SQLite write lock rather than file-existence checks:

| Table    | Columns                                                   | Semantics                                                                                                               |
| -------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `holder` | `singleton` (`1`), `host`, `pid`, `started_at`, `attempt` | Current holder: `desktop` or `cli`, PID, start timestamp (ms), and random `attempt` UUID to identify the owning process |

- The holder commits its `holder` row and holds an open `BEGIN IMMEDIATE` write transaction until `stop()`. Contenders still read the committed holder under WAL (`already_running` / `sigo status`).
- On `stop()`, the holder deletes its row and commits, releasing the lock. On crash, the OS releases the lock and the next startup overwrites the stale row. Never delete `companion.lock*` manually unless no Companion process is running.

## Cloud D1

`accounts` tables are managed by better-auth via `drizzleAdapter` (`contexts/accounts/src/infrastructure/account-service.ts`). Multi-step writes run without D1 transactions; `removeOrphanAccounts` cleans up newly created accounts if identity insertion fails on first sign-in. Account deletion (`POST /api/auth/delete-user`, requiring a session issued within 1 day) deletes `environment_links` first, then sessions, identities, and the account (`device_authorizations` cascades).

| Table                   | better-auth Model | Semantics                                                                                                                                                                                                       |
| ----------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `accounts`              | `user`            | User account: name, unique email, emailVerified, avatar                                                                                                                                                         |
| `account_sessions`      | `session`         | AccountSession. Raw Bearer `token` stored per better-auth convention; 7-day TTL extended after 1 day of use; cascades on `account_id`                                                                           |
| `account_identities`    | `account`         | OAuth identities (`provider_id` + `provider_account_id` unique); OAuth tokens encrypted with the service secret (`encryptOAuthTokens`); Apple `refresh_token` used for revocation on account deletion; cascades |
| `auth_verifications`    | `verification`    | Short-lived tokens: OAuth state (10 min), one-time Web sign-in handoff tokens (SHA-256, 3 min), and "Add phone" QR login handoffs (`add-device-login:<SHA-256>`, 5 min, deleted on redemption or cancellation)  |
| `signing_keys`          | `jwks`            | Ed25519 signing keys for account JWTs; `private_key` encrypted with AES-GCM using `BETTER_AUTH_SECRET` (rotating the secret requires clearing this table)                                                       |
| `device_authorizations` | `deviceCode`      | RFC 8628 device codes for `sigo login`: unique `device_code` and `user_code`, 10-min TTL, 5s poll interval; deleted on exchange, denial, or expired poll                                                        |
| `rate_limits`           | `rateLimit`       | Rate-limit counters: better-auth keys by `cf-connecting-ip` + path; relay buckets use `sigo:<bucket>:<IP>` (`grant`, `environments`, `push`, `push-installation`) with atomic conditional updates               |

Additional D1 tables:

- **`environment_links`** (`relay`): one row per `environment_id` (PK), storing `account_id`, `name` (hostname, <= 64 chars), and `public_key` (not secret). Quota enforced via `SIGO_ENVIRONMENT_QUOTA` (default 3; fallback `MAX_ENVIRONMENTS` = 32) in a single conditional `INSERT ... SELECT ... WHERE count < quota` batch. Re-registering with a different key or account returns HTTP 409 `environment_taken`. Signed with `environmentLinkMessage`.
- **`push_registrations` & `push_forwards`** (`notifications` gateway, migrations `0003_push_gateway.sql`, `0006_forward_token.sql`): FK `environment_id` → `environment_links` (`ON DELETE CASCADE`). Gateway accepts only `sealedPushMessageSchema` payloads (placeholder copy + sealed ciphertext), authenticated with `environmentRequestMessage` (5-min timestamp skew window) and rate-limited at 600 req/min/IP (`sigo:push:<IP>`). `push_forwards` deduplicates by `(environment_id, id)` (409 on replay) and prunes rows older than 7 days (`PUSH_FORWARD_RETENTION_MS`).
- **`live_activity_reports` & `live_activity_installations`** (`0004_live_activity.sql`, `0005_self_host_gateway.sql`): stores counts and per-installation sealed front-item payloads only (`Sigo live activity v1\n<installation>`). Cron (`*/5 * * * *`) ends activities after 30 min at zero or 8 hours total; stale reports expire after 30 min (pruned at 24 hours). `account_id` is nullable for self-hosted mobile installations using installation secrets.
- **`push_installations`, `push_credentials`, `push_credential_forwards`, `push_credential_reports`** (`0005_self_host_gateway.sql`, `0006_forward_token.sql`, official service only): credentialed push/Live Activity relay for official mobile apps signed into self-hosted services. Only SHA-256 hashes of 32-byte installation secrets and per-environment credentials are stored (up to 64 credentials/installation; 120 req/min/credential; 60 req/min/IP for installation secret routes).

## Relay Durable Object

- Persists no application data. Online status, tunnels, and WebSocket attachments exist only in memory/attachment state and rebuild on Companion reconnect. The Worker queries online state via `onlineEnvironments` RPC.

## `local-credential.json`

Local-owner credential ([ADR-0014](../adr/0014-one-environment-service-per-computer.md)):

| Field    | Semantics                                                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `secret` | 32-byte random HMAC key (base64url, 43 chars) signing one-time tokens and local-owner cookies; rotates on Companion restart (`pnpm dev` reuses across HMR restarts) |
| `origin` | Loopback workbench origin `http://127.0.0.1:<port>` used by `sigo open`                                                                                             |

- Treated as a secret (`0600` file inside `0700` state dir). One-time tokens (`<expiryMs>.<nonce>.<hmac>`, 5-min TTL) are not persisted; exchanged cookies (`<nonce>.<hmac>`) live only in browser cookies and invalidate when `secret` rotates.
- `pnpm dev` keeps state in `.scratch/dev/state` (gitignored) and persists a per-worktree `dev-local-secret` (`0600`, 43-char base64url) so browser local-owner cookies survive `pnpm dev` restarts; delete `.scratch/dev/state/dev-local-secret` to rotate it. `--dev-core` keeps shared dev core state and instance registrations (`instances/<pid>.json`) under `~/.sigo-dev` (overridable via `SIGO_DEV_HOME`).

## Browser Storage

### IndexedDB

- Database `sigo-device` v1, object store `keys` (no `keyPath`), key `device:<serviceOrigin>:<environmentId>`, value non-extractable `CryptoKeyPair`.
- Desktop renderer uses the same database inside Electron session partition `persist:sigo-workbench` under `sigo-local://workbench`. Changing partition or protocol origin drops device keys; legacy `userData/remote-devices.bin` is removed on startup (`forgetLegacyDeviceKeys`).
- Desktop renderer never writes `sigo-account:*` to `localStorage`; account sessions stay in main-process `account-session.bin` and relay JWT/grants go over IPC.

### `localStorage` (persisted across sessions)

- `sigo-account:<serviceOrigin>` → account Bearer session token (`account-api.ts`); cleared on sign-out or session expiry.
- `sigo:viewport:<JSON [environmentId, coreId, tabId, paneId, address]>` (+ `:font`, `:history`) → per-pane font size and scrollback offset.
- `sigo:sidebar-collapsed` → `true` / `false` (`workbench-chrome.tsx`), device-local.
- `sigo:bots-sidebar-hidden` → `true` / `false` (`bots-api.ts`), device-local preference for `"Hide from sidebar"` on the sidebar `Bots` section.
- `sigo:appearance` → JSON `{theme, density, doneFolded, terminalFont, terminalFontSize, terminalScheme}` validated per-field with Zod (`appearance.ts`); preserved across sign-out.
- `sigo:keyboard:<host>:<platform>` → device keyboard preferences (`terminal-keyboard-preferences.ts`, up to 32,768 chars, validated by `terminalKeyboardPreferencesSchema`): v1/v2/v3 schema covering `terminalExit`, `autoCopy`, up to 64 action-unique v3 `bindings`, and macOS `optionMode`. Multi-writer updates coordinate via Web Locks on the storage key; v3 JSON backup export/import excludes local exit calibration, program-override consent, credentials, and terminal content.
- `sigo:computer-filter` → sidebar computer filter (`all` or environment ID, `computers.ts`), device-local.
- `sigo:debug:tab-retention` / `sigo:debug:space-switch` → deprecated and no longer read ([ADR-0028](../adr/0028-local-terminal-presentation.md)).
- `sigo:dev-hud` → `"1"` enables the developer HUD (`dev-hud-runtime.ts`, read once on load; off by default in production).
- `sigo:new-terminal:last-run` → `claude` | `codex` | `opencode` | `shell` (`new-terminal.tsx`), device-local.

### `sessionStorage` (tab-scoped)

- `sigo-relay-session:<serviceOrigin>:<environmentId>` → environment AccessSession token (credential; never store in `localStorage`), read and written only through `relaySessionStore` (`remote-connection.ts`), which backs the shared `accessSessionKeeper` (`@sigo/access/client`); proof-bearing requests pin it with a lease and the terminal data channel receives the pinned value in its offer (SIGO-306).
- `sigo-relay-approval:<serviceOrigin>:<environmentId>` → pending approval `{ code, expiresAt }` (`remote-access.ts`, non-secret); cleared on approval, expiry, cancellation, or trusted connection.
- `sigo-sign-in-return:<serviceOrigin>` → in-app return path (`account-session.ts`, non-secret); validated and removed after OAuth return.

### Cookies

- `sigo_local_<instanceId>` → local-owner session (`Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`; loopback HTTP, no `Secure`). `instanceId` is the first 24 hex chars of SHA-256 of the real state directory path (`localOwnerCookieName`) so parallel local instances do not collide on `127.0.0.1`.
- `sidebar_state` → `true` / `false` (`path=/; max-age=604800`), non-secret UI preference written by `SidebarProvider`.

## Mobile SecureStore

All stored via `expo-secure-store`:

- Push registration metadata and computer mappings use `WHEN_UNLOCKED_THIS_DEVICE_ONLY`.
- Push decryption keys use `keychainService: "sigo.push"`, `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`, and iOS App Group `group.sh.sigo.app` so the Notification Service Extension (`plugins/notification-service/NotificationService.swift`, querying `sigo.push:no-auth`) can decrypt while locked.
- Pending lock-screen notification marks use `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`.
- Keys:
  - `sigo.push-registration.<sha256({"service","environmentId"})>` → registration UUID.
  - `sigo.push-key.<registration>` → AES-256 push decryption key.
  - `sigo.push-computer.<registration>` → `{"service": <origin>, "environmentId": ...}` for notification tap routing.
  - `sigo.push-installation` / `sigo.push-installation-secret.<installation>` → official gateway installation ID & 32-byte secret for self-hosted services.
  - `sigo.live-activity.installation` / `sigo.live-activity.display-key` → Live Activity installation ID and dedicated AES-256 display key (also mirrored to App Group file below).
  - `sigo.push-pending-marks` → up to 50 queued lock-screen actions `[{"envelope": ..., "action": "read"|"snooze"}]` (`notification-actions.ts`); cleared once flushed in foreground.
  - `sigo.last-terminal-link` → last opened `sigo://remote?...` link (non-secret).
  - `sigo.service` → custom self-hosted service origin (`service-choice.ts`); deleted when switching back to official.
  - `sigo.push-done-only-when-away` → `"1"` / `"0"` (default on); authoritative value lives in each computer's `notifications.sqlite`.
  - `sigo.push-preference-pending` → JSON `{<serviceOrigin>: [environmentId...]}` tracking offline computers awaiting preference re-registration.
  - `<prefix>_cookie`, `<prefix>_session_data` → expoClient account session cookies & cache (credential; prefixed per service origin; cleared on sign-out).

## Mobile App Group File

- `live-activity-key.json` inside `group.sh.sigo.app` → `{"installation": <id>, "key": <base64>}` written by native module `SigoLiveActivity` (`completeUntilFirstUserAuthentication`) and read-only in the Live Activity Widget Extension (reading Keychain during widget render fails with `-25291`). Rewritten whenever `liveActivityKey()` runs.

## Mobile Hardware Device Key

Native module `SigoDeviceKey` (`apps/mobile/modules/device-key`), alias `sigo.device.<sha256(scope)>` with scope `relay:<serviceOrigin>|<environmentId>`:

- **iOS**: `kSecClassKey` in Secure Enclave (`WhenUnlockedThisDeviceOnly` + `privateKeyUsage`); private key is non-exportable. Simulators fall back to software Keychain (`simulatorKeychain`); physical devices fail closed if Secure Enclave is unavailable.
- **Android**: `AndroidKeyStore` (`PURPOSE_SIGN`, `secp256r1`, `SHA-256`), preferring StrongBox with TEE fallback.
- Removed on OS uninstall (iOS Keychain entries may persist across reinstalls and are reused by alias).

## Out of Scope

- **`herdr-core`**: terminals, agent status, turns, parent/child links, screen bytes, transcripts, and `herdr-app` layout documents belong to core.
- **Unimplemented cloud models**: `PresenceSnapshot` and cloud `Delivery` in the domain model are target designs with no current D1 tables.
- **External services & runtime config**: `BETTER_AUTH_SECRET`, OAuth secrets, Expo/APNs/FCM, browser profiles, and OS caches.
- **Wire contracts**: `/contract` Zod schemas constrain wire payloads rather than SQLite columns; review both independently when changing either.

## Verification

Verify local SQLite schemas against a temporary directory without touching `~/.sigo`:

```sh
pnpm build
STATE=$(mktemp -d)
STATE="$STATE" node --input-type=module <<'JS'
const state = process.env.STATE;
const { Access } = await import("./contexts/access/dist/server.js");
const { loadEnvironmentId, loadRelayIdentity } = await import("./contexts/environment/dist/server.js");
const { Notifications } = await import("./contexts/notifications/dist/server.js");
const access = new Access(state);
access.close();
loadEnvironmentId(state);
await loadRelayIdentity(state);
new Notifications(state, "https://exp.host").close();
JS
sqlite3 "$STATE/access.sqlite" ".schema"
sqlite3 "$STATE/environment.sqlite" ".schema"
sqlite3 "$STATE/notifications.sqlite" ".schema"
rm -rf "$STATE"
```

Verify Cloud D1 via `pnpm --filter @sigo/relay-worker test` and `wrangler d1 migrations apply DB --local --persist-to <temp-dir>`.

## Update Triggers

Update this document in the same commit and re-run the verification steps whenever any of the following changes:

1. Any `CREATE TABLE`, column, unique constraint, foreign key, or `PRAGMA`.
2. Any added or removed storage file, Durable Object, IndexedDB store, cookie, or Web/SecureStore key prefix.
3. Any change to TTL, pruning, revocation, cascade, or retention rules.
4. Any change to encrypted fields, key storage locations, or secret boundaries.
5. Any change to persisted contract shapes (`InboxRequest`, `PushRegistration`, etc.).
6. Any Cloud D1 schema change (include the `pnpm db:generate` migration in the same commit).
7. Adoption of a local SQLite migration framework or schema generator (re-evaluate the manual-index decision above).

Do not copy full DDL or per-column SQL types into this file—keep `.schema` output and constructors authoritative and document semantics and non-obvious boundaries here.
