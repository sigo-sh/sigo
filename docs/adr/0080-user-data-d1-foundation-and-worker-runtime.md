---
status: accepted
date: 2026-07-22
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer
codified_in: []
---

# ADR-0080：轻量用户数据采用 D1，Worker 升级为非金融权威后端，dev 使用真实 workerd

## Status

accepted（2026-07-22）。关联 [SIGLA-5](https://linear.app/forsigner/issue/SIGLA-5/建立可验证的用户数据与-d1-收藏同步底座) 与 Linear 设计文档《[交易对收藏后端与数据库选型：D1 → PostgreSQL 演进](https://linear.app/forsigner/document/交易对收藏后端与数据库选型d1-postgresql-演进-7e045e1be91c)》。

> **部分 superseded by [ADR-0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md)（仅当前收藏/user-data 落地）**（2026-08-11）：收藏改为纯前端本地持久化，删除 `/api/v1/user/*` 与只为该面存在的 D1/runtime，不建设第一方用户 session。本文关于 D1 收藏 schema、同步、迁移与发布的决策保留为历史记录，不再是当前目标；“后端永不成为金融权威源”与 Worker/BFF 的总体边界继续有效。**2026-08-16 补**：[ADR-0096](./0096-strategy-studio-identity-master-address-siwe.md) 随 Strategy Studio 重新引入 D1，本文的工程约定（业务主键 / 禁 ORM / 禁 JSON 查询 / RFC 3339 / expand-migrate-contract / 三环境）恢复为现行约定。

本 ADR supersede [ADR-0070](./0070-web-server-runtime-dev-prod-parity-shared-handler.md) 的 D3（Vite 内嵌 API 中间件）；保留共享纯 dispatcher、静态 SPA，以及否决 `@cloudflare/vite-plugin`/SSR 的其余结论。同时正式扩展 [ADR-0068](./0068-prediction-first-party-builder-signing-endpoint.md) 与 [ADR-0072](./0072-prediction-read-aggregation-bff-crypto-surface.md) 的 Worker charter。

## 背景

第一项后端用户需求是 Perp/Spot 收藏：匿名用户保留设备本地集合，Privy 登录用户需要跨 Web/Mobile 同步。它是低容量、低写频、按用户精确读取的集合数据，适合 Cloudflare Worker 原生 D1；当前为一张表自部署 PostgreSQL，会立刻背上 HA、WAL/PITR、补丁、TLS、监控和值班成本。

旧 ADR-0070 为了保持一条 `pnpm dev`，让 Vite 中间件直接调用 `handleApiRequest`。这对纯函数端点成立，但无法提供 D1 binding，也意味着 dev 没有经过真实 workerd。继续模拟 D1 会制造比双进程更危险的环境漂移。

## 决策

### 1. Worker 是模块化后端/BFF，但永远不是金融权威源

`apps/web/worker/` 可以承载三类能力：服务端密钥操作、公开读聚合、受鉴权的轻量用户数据。Web、Mobile、未来账户中心与运营平台一律访问版本化 Worker API，不直连数据库。

Sigla 数据库不持有订单、资产、仓位、成交等金融权威状态；Hyperliquid / Polymarket 继续是这些事实的唯一权威。私钥、助记词、明文 API key 和 Privy access token 永不入业务库。

### 2. 当前选 D1，演进路线是托管 PostgreSQL + Hyperdrive，而非直接自部署

收藏、用户偏好、通知设置等轻量用户数据先进入 D1。任一以下条件成立即新建 ADR 复议 PostgreSQL：

- 出现复杂账户关系、奖励、佣金、账本、重运营后台或多个服务共享数据库；
- 需要复杂事务、复杂 join、BI/ad hoc SQL 或 PostgreSQL 特有能力；
- D1 持续出现写队列、overloaded、查询延迟，或容量达到单库 10GB 的 50%；
- 需要超过 30 天 PITR、数据库 clone、成熟备份工具链或更强数据驻留/合规；
- Cloudflare 单供应商故障域不可接受。

届时首选托管 PostgreSQL + Hyperdrive；只有合规、成本、控制权或团队运维能力明确要求时才考虑自部署。当前接受一次 5～15 分钟停写迁移，不提前建设 dual-write/outbox。

### 3. D1 三环境物理隔离

- Local：`wrangler.local.jsonc` 的 `sigla-user-data-local`，状态只在本机 `.wrangler/`；
- Testnet：独立 `sigla-user-data-testnet`；
- Mainnet：独立 `sigla-user-data-mainnet`，Workers Paid，创建时传 `--location apac`。

location hint 不是数据驻留保证。第一阶段不开 Read Replication、不按用户或市场分库。远端 database ID 是公开基础设施标识，资源创建后提交到 `wrangler.jsonc`；禁止提交假 UUID 或让 Testnet/Mainnet 共用绑定。

### 4. 可迁移 schema + repository 防腐层

`user_favorites` 一条收藏一行，以 `(user_id, network, market_type, market_key)` 为复合主键。Perp `market_key` 使用稳定 `coin`，Spot 使用稳定 `wsCoin`；`created_at` 是服务端生成的 UTC RFC 3339，仅用于展示/稳定排序，不参与冲突裁决。

禁止 JSON 收藏数组、自增 ID、依赖隐式 `rowid`、FTS、SQLite trigger 或 D1 特有 JSON 查询。使用 Wrangler SQL migrations 与 prepared statements，暂不引 ORM。

应用处理器只依赖 `FavoritesRepository`。D1 binding、prepared statement 与 result 结构只存在于 infrastructure adapter / Worker composition root；迁 PostgreSQL 时替换 adapter，不改 API/application 契约。

### 5. `pnpm dev` 一条命令，Vite 只做代理

`pnpm dev` 顺序执行本地 migration，再同时启动：

- Vite `:7001`：SPA 与 `/api/*` 反向代理；
- `wrangler dev :8787`：真实 Worker、`.dev.vars` 和 local D1 binding。

dev/prod 都由 Worker 调用同一个 `handleApiRequest`；Vite 不再加载 Worker 模块、不解析 `.dev.vars`、不模拟 Cloudflare binding。静态 SPA 和不采用 `@cloudflare/vite-plugin`/SSR 的决策不变。
并行 worktree 可用 `SIGLA_API_PORT` 覆盖 Worker/代理端口，并继续用 Vite `--port` 覆盖壳端口，避免两个监听端口任一冲突。

### 6. migration 与发布闸

迁移遵循 expand → migrate → contract。Testnet 先执行且同一 migration command 可重复运行；Mainnet 必须人工确认，禁止同一生产发布中直接 drop/rename 后立即依赖新结构。Mainnet 依赖 D1 Time Travel，并按季度做导出与恢复演练。

原发布 runbook 已随当前 user-data 面退役删除；生产 D1 的物理资源未由本次代码变更清理。

## 后果

- 好处：当前运维面最小，本地使用真实 D1，数据库迁移面由 repository + 可移植 schema 收敛；账户中心和运营平台可复用同一版本化 API。
- 代价：`pnpm dev` 内部有两个进程；远端 D1 创建、migration 与恢复演练成为明确 ops 步。
- 暂不做：通用 `users` 表、账户中心/运营平台 UI、管理员认证/审计库、PostgreSQL adapter、ORM、Read Replication、CRDT、事件溯源和双写。
