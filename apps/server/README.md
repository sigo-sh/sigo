# apps/server

第一方 API / BFF（Hono on Cloudflare Workers，ADR-0083）。工作规则见 [`AGENTS.md`](./AGENTS.md)；部署与域名晋升走 `deploy-cloudflare-server` skill。

## 本地运行

```bash
pnpm -F server dev                    # 本 Worker :8787，自动应用本地 D1 迁移
SIGLA_DEV_BACKEND=local pnpm dev      # 全栈：vite :7001 + 本 Worker :8787 + bot :8788
```

- dev 与 prod 同构：两壳与本服务跨源通信，客户端构建期注入 `SIGLA_PUBLIC_API_BASE_URL`；vite 不代理 `/api/*`（ADR-0083 D6）。
- 默认 `SIGLA_DEV_BACKEND=remote`：壳直连 staging，不起本 Worker（SIGLA-1843）。
- `pnpm -F server dev` 分别应用本地用户库、通知库、社交库与计费库的迁移。四库历史已压成各自的 `0001_baseline.sql`（SIG-72，首行 `-- phase: expand|contract`，由 `scripts/release/migration-phase.mjs` 守）；本地库还是旧历史时删掉 `.wrangler/state` 里的本地 D1 重建。某网远端清库重建：`node scripts/release/d1-rebuild.mjs <testnet|mainnet>`（mainnet 须 `--confirm-wipe`）。
- 用户面的运行、迁移、可信 SIWE 配置、限流与交接步骤见 [用户后端文档](../../docs/api/user-foundation/README.md)。

## 配置与密钥

**`vars`（公开、明文进配置、可 diff）**

- `SIGLA_ENV`：部署环境，决定 CORS 白名单。
- `COINGECKO_API_KEY`（可选，SIGLA-429 D1）：keyless 公共档优先，配了才发 `x-cg-demo-api-key`，未配不影响端点可用性。

**secrets（`wrangler secret put`）**

- 三个 `POLY_BUILDER_*`：漏任一项 = `/api/builder/v1/sign` 恒 500「signing not configured」。
- `EXPO_ACCESS_TOKEN`（推送）：漏了 = `/api/notifications/v1/capabilities` 回 `enabled: false`，推送栈整体惰性。
- `SENTRY_DSN`（错误上报，ADR-0317）：漏了 = Sentry 不初始化，每个 isolate 打一条 `{"event":"telemetry_disabled"}`；`X-Request-Id` 照样是 trace id。
- `SENTRY_WEBHOOK_SECRET`（Sentry 告警中继，SIG-60）：Sentry 内部集成的 client secret，`POST /api/ops/v1/alerts/sentry` 用它验签；漏了 = 中继恒 503。
- `FEISHU_REDLINE_WEBHOOK` / `FEISHU_REDLINE_SECRET`（可选，与 bot 红线告警同一个飞书机器人）：漏了 = 告警只写 `sentry_alert_unrouted` 日志。配置步骤见 `docs/agents/slo.md`。
- ⚠️ secrets 绑 Worker、不跟配置走：新建 Worker 必须重注一次。

**绑定**

- `/api/builder/v1/sign` 的会话门只认 users 会话 Bearer，依赖 `USER_DB` 绑定；缺绑定返回 503（fail closed）。
- USER_DB：testnet 绑专用库 `sigla-users-testnet`（SIGLA-1629，远端真实闭环用 `scripts/users-smoke.mjs` 复验）；mainnet 绑专用库 `sigla-users-mainnet`（SIGLA-1722）。

**发布确认（`/version`）**

`GET /version` 全环境回 `{ ok, versionId, release }`：`versionId` 来自 `version_metadata` 绑定（只在 `wrangler.jsonc`），`release` 由 testnet 发布管线（`release.yml`，ADR-0318）`--var SIGLA_RELEASE` 注入；不回 git sha。管线据它确认上线，`release-drift.yml` 据它对账（取代原 `src/ops/deployDrift.ts`）。

**本地**

- 公开值走 committed 的 `wrangler.local.jsonc`。只留在 `.dev.vars` 的值每人本地一份、会漂移。
- 密钥抄 `.dev.vars.example` → `.dev.vars`（gitignore）。
