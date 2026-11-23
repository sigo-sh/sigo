---
status: accepted
date: 2026-07-25
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0209-mobile-release-config-from-commit-and-profile-only
  - 0222-worker-cors-policy-by-deploy-env-staging-allows-localhost
codified_in: []
---

# `apps/server`：独立 Hono 服务 + 跨源 API 面；`apps/web` 壳回归纯静态

## Status

accepted（2026-07-25，grill-with-docs 产出）。

> **2026-08-11 修订**：[ADR-0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md) 与 #123 已退役 `/api/v1/user/*`、D1 收藏、专属 runtime/遥测/限流 binding；本文相关段落保留为独立部署迁移的历史记录。当前 `apps/server` 只承载 Builder 密钥能力与 Prediction 公开读聚合。

**supersede [ADR-0070](./0070-web-server-runtime-dev-prod-parity-shared-handler.md) 的 D1/D2/D3**（纯 dispatcher 形态、prod 宿主落在 `apps/web`、dev 经 Vite 代理）——三者共同的前提是「服务端代码寄居在 web 壳里、且 dev/prod 是两个宿主」，本 ADR 把这个前提整个拿掉。0070 的 **D4（`/api/ping` 平价探针）/ D5（密钥走 CF binding，绝不进 client bundle）/ D6（`/api/builder/sign` 契约冻结）继续成立**，只是绑定对象换了 Worker。

0070 对「采用 `@cloudflare/vite-plugin` + Start server-entry」的四角度证伪**继续成立且被强化**：web 壳这次彻底退回纯静态资源，连 `main` 都不再有，SSR 的诱因进一步消失。

**amend**：[ADR-0064](./0064-web-deploy-cloudflare-mainnet-production-develop-testnet-staging.md)（部署拓扑 2 Worker → 4）、[ADR-0068](./0068-prediction-first-party-builder-signing-endpoint.md) / [ADR-0072](./0072-prediction-read-aggregation-bff-crypto-surface.md) / [ADR-0080](./0080-user-data-d1-foundation-and-worker-runtime.md)（端点与 D1 绑定换宿主 Worker，业务契约不变）。

判官 = [Hono 官方文档](https://hono.dev/docs/getting-started/basic) + [Cloudflare Workers 文档](https://developers.cloudflare.com/workers/) + 本仓实测（凡「只有跑起来才知道」的结论标注来源）。

## 背景

ADR-0068 引入本仓首个服务端表面时，`apps/web/worker/` 只托管一个签名端点，配置里明写「别在此长第二个后端能力」。现实早已推翻这句话——D1 用户数据（0080）、CF Rate Limiting binding、Analytics Engine、Privy JWT 验签、prediction 读聚合（0072/0075/0077/0078）陆续落进来，截至本 ADR 是 **3439 行 / 25 文件**。

大佬定的驱动力：**server 面会继续长大**，要按「长期一等公民」而非「web 壳的目录附属品」设计。注意这条**不是**「mobile 要用 server」——后者推出的是 baseUrl seam（D8），与 server 的物理位置正交。

三条实测事实定了形态：

1. **mobile 已经是跨源消费方**：`apps/mobile/src/platform/favorites/` 经 `EXPO_PUBLIC_SIGLA_{TESTNET,MAINNET}_API_BASE_URL` 打 `/api/v1/user/favorites`。但 `.env.example` 里 `EXPO_PUBLIC_SIGLA_FAVORITES_SYNC_ENABLED=false` ⇒ 代码完备、生产可能从未启用（EAS 环境变量本地不可见，列为 cutover 前必测项）。
2. **Worker bundle 已被 React 污染**：`wrangler deploy --dry-run` 拆 sourcemap，250.85 KiB 里混着 `react/cjs/react.production.js` 17KB + `zustand/esm/middleware.mjs` 16KB + `contexts/prediction/src/headless/hooks/*` 9KB。根因 = `@sigla/prediction` 是单 `.` 门 barrel（`exports: { ".": "./src/index.ts" }`，peer dep react），worker 只要 `fetchCryptoSurface`，但 zustand store 有模块级副作用 ⇒ **esbuild 不敢剥**。
3. **服务端聚合的边界天然干净**：`contexts/prediction/src/infrastructure/gamma/*` 的完整 import 面只有 `ky` + `../../domain/*`，零 react / zustand / shared-kernel / account。**污染纯粹来自 barrel，不来自代码结构。**

## 决策

**D1 `apps/server` 升为独立 deployable**：Hono on Cloudflare Workers，`Hono<{ Bindings: Env }>` 带类型 binding。`apps/web/worker/**` 全量迁入，`apps/web` 不再有任何服务端代码。route 模块按**业务面**分（`routes/prediction/` · `routes/user-data/` · `routes/builder/`），不按技术分层；跨切件走 Hono middleware（cors / auth / rateLimit / telemetry）。

**D2 `apps/web` 回归纯静态**：删 `wrangler.jsonc` 的 `main` + `assets.binding` + `run_worker_first`，退回 ADR-0068 之前的纯 Static Assets 托管（`not_found_handling: single-page-application` 保留）。浏览器跨源打 API origin。

**D3 跨源守卫模型**（allowlist 口径部分 superseded by [ADR-0222](./0222-worker-cors-policy-by-deploy-env-staging-allows-localhost.md)：改为两 Worker 共用 `@sigla/cors-policy`、按 `SIGLA_ENV` 判定，staging 放行 localhost；同源守卫退役与预检必做不变）：`isSameOrigin` / `isCrossOriginRead` 两个同源守卫**整体退役**，换显式 CORS allowlist（`sigla.pro` / `testnet.sigla.pro` / dev `http://localhost:7001`——本仓 vite 端口是 7001 不是 vite 默认 5173，票 05 实施时订正；本地那份还含 127.0.0.1 与 worktree 的 5174 两档，见 `wrangler.local.jsonc`）+ **OPTIONS preflight handler**（必做项：favorites 发自定义头 `X-Sigla-Favorites-Queue-Depth`、builder/sign 发 `Authorization` + `Content-Type: application/json`，都触发预检）。

安全性判定为**中性**：`isSameOrigin` 本就只挡「别的站点的浏览器 JS」，curl 一行即可伪造 `Origin`；CORS allowlist 挡的是同一类攻击面。`/api/builder/sign` 的真防线一直是 Privy 会话门，此后它是**唯一**的门——**该端点不得再有任何依赖 `Origin` 的硬闸**，否则 mobile 永远上不了 prediction 交易面。

**D4 context 开 `/server` 子路径门**：`contexts/prediction` 加 `exports["./server"]`，只导服务端安全面（gamma ACL + domain 投影），零 react / zustand。配 lint：`apps/server/**` 只准 import `@sigla/*/server`、禁 import React。这把「React 混进 Worker」从一次性清理变成**结构上不可能复发**。与 ADR-0049 的关系见其 Addendum。

**D5 纯 dispatcher 退役**：ADR-0070 D1 的 `handleApiRequest(request, env, nowMs)` 是为「Vite dev 中间件 + prod Worker 两个宿主共用路由」而生。`apps/server` 之后只剩一个宿主（`wrangler dev` 与 `wrangler deploy` 是同一个 workerd）⇒ **前提消失**，纯函数层删除，测试改用 Hono 的 `app.request()` 直接打。少一层间接。

**D6 dev 拓扑与 prod 同构**：**删掉 `apps/web/vite.config.mts` 的 `/api` proxy**。prod 跨源而 dev 同源，等于亲手造一条「本地绿、线上红」的缝——CORS 与 preflight 在本地永远测不到，而 dev/prod 同构正是 ADR-0070 的全部价值主张。改：`apps/server` 自持 `wrangler dev :8787`，vite `:7001` 直接跨源打它，CORS allowlist 含 dev origin。根 `pnpm dev` 交 turbo 并起两个，`apps/web/scripts/dev.mjs` 退役。（实施补记：vite 端口改 `strictPort` + `SIGLA_WEB_PORT` 覆盖口——端口静默顺延会掉出 allowlist，症状是「页面起得来、请求全红」这种最难归因的形态。）

**D7 D1 数据库零数据迁移**：`database_id` 原样搬（testnet `525e38ff-10c1-4cc3-aba8-09af70faf302` / mainnet `e2ca3f7b-1af0-4108-8cb1-56fd2cee52b9`），`d1_databases` / `ratelimits` / `analytics_engine_datasets` / `vars` / `migrations_dir` 整块移入 `apps/server/wrangler.jsonc`。⚠️ **secrets 绑 Worker、不跟配置走**：三个 `POLY_BUILDER_*` 必须重新 `wrangler secret put` 到新 Worker，这是唯一的手工步骤，漏做 = `/api/builder/sign` 恒 500「signing not configured」。

**D8 baseUrl seam 平台中立注入**：`packages/shared-kernel` 加 `apiConfig`（与既有 `networkConfig` 同形），两壳在 bootstrap 注入——web 走 `SIGLA_PUBLIC_API_BASE_URL`（**搭车既有前缀入口**，构建期双白名单闸已覆盖 `SIGLA_PUBLIC_*`，零新增闸门工作），mobile 复用已有 `EXPO_PUBLIC_SIGLA_{TESTNET,MAINNET}_API_BASE_URL`。`contexts/prediction` 里硬编码的相对路径（`fetchFacetSurfaceApi` 等）改吃 ky `prefixUrl`——该文件注释早已自认「`contexts/*` 平台中立而 `/api/*` 是 web 壳独有，此处存在张力」，本决策消灭该张力。

**D9 单向 cutover，不双跑**：testnet 全量验证 → mainnet。旧 `apps/web/worker/**` 同 PR 删除。硬顺序：**server 上线且 CORS 配好 → 才切 web 的 baseUrl**。双跑期留着就是债。

**D10 部署拓扑 2 → 4 Worker**：新增 Workers Build 项目 `sigla-api-testnet`（watch `develop`）/ `sigla-api-mainnet`（watch `main`），域名 `api.testnet.sigla.pro` / `api.sigla.pro`。沿用 ADR-0064 硬闸：mainnet 先出 `workers.dev`、真钱冒烟绿了才绑域名（故 `routes` 仍不写进 wrangler 配置，域名绑定留 dashboard 受控晋升）。

## 权衡与后果

- **好**：server 面获得独立部署节奏（后端改一行不再触发 SPA 全量重建 + 静态资源重传）、独立 binding / observability / limits；Worker bundle 甩掉 33KB 误入的 React + zustand，且 D4 的 lint 契约让它不可复发；web 与 mobile 走**同一条**入口路径，不再有「web 同源特权 / mobile 靠隐式契约」两套心智模型；D5 净删一层间接。
- **代价**：多一个 deployable + 两个 Workers Build 项目要维护；浏览器首次 API 调用多一次 DNS + TLS 握手（CF 边缘上影响小，可用 `preconnect` 缓解）；CORS allowlist 成为新的配置面，漏配 dev origin 会让本地直接不可用（但这正是 D6 想让它**早失败**的地方）。
- **不变的铁律**：server 面**永不成为订单、资产、仓位、成交等金融状态的权威源**（宪法原句）。独立服务最容易在这里越界——`apps/server` 承载的仍只有：不能进浏览器的密钥、公开读聚合、受鉴权的非金融用户数据。
- **可逆性**：中等偏低。D7 的零数据迁移让数据侧可逆（换回 binding 即可），但 D2/D3 一旦上线，客户端已发布的 bundle 指向 API origin，回退需要同时回滚两壳 + 重新部署。故 D9 的 testnet 先行 + ADR-0064 冒烟闸不可跳过。
- **未纳入**：`guards.ts` 的 `rateLimited()` 是 per-isolate `Map`，实际配额 ≈ `60 × isolate 数`，接近失效（注释自承「真限流需 DO/KV」）。**这是存量债，跨源不会让它更 load-bearing**——`isSameOrigin` 本就挡不住非浏览器调用方。原样搬迁，硬化另开票，好让搬家票出事时能干净归因。

## Cutover 前必测（本地不可见，必须实测）

1. EAS 上是否真配了 `EXPO_PUBLIC_SIGLA_*_API_BASE_URL`、`..._SYNC_ENABLED` 是否曾为 `true`——决定 mobile 侧是「迁移」还是「首次启用」。
2. mobile 的 Privy `appId` 与 server 期望的 `aud` 是否一致——favorites sync 默认关着，这条链路可能从未端到端跑通。拿真 token curl 一次。
3. RN native fetch 是否发 `Origin`——本 ADR 中「RN 因不发该头而穿过 `isCrossOriginRead`」是**读守卫代码推得、非观测所得**。跨源后 native 不执行 CORS，大概率无关，仍需确认。

## QA 闸（签名活路径）

`/api/builder/sign` 换宿主 + 去掉同源守卫，属**签名活路径变更**，守宪法「现状约束」：

- testnet 跑通 Enable Trading gasless setup（web + mobile 各自验）
- mainnet 小额真钱冒烟（testnet 对写路径永久缺席，[ADR-0067](./0067-prediction-enable-trading-gate-and-sdk-risk-tiering.md) 决策 6）
- ADR-0064「先 `workers.dev` 冒烟、再绑域名」闸
- D7 的 secrets 重注是该闸的显式前置项——先 `curl` 同源无 token 期望 401（而非 500），证明会话门与密钥都已就位


## 2026-10-14 范围说明（ADR-0174）

[离线成交提醒](./0174-offline-fill-notices-product-scope-and-authority-boundary.md) 允许 server 保存授权绑定和短期投递引用、发送非金融的成交提示。金融读模型仍由客户端直连 HL；此许可不包括 Deposit Flow 入账监测或充值通知，不改变本文的权威源裁决。
