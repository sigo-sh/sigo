---
status: accepted
date: 2026-07-18
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# apps/web 服务端 `/api/*` 的 dev/prod 平价：共享纯 handler + vite dev 中间件；否决 `@cloudflare/vite-plugin`/SSR

## Status

accepted（2026-07-18，grill-with-docs + spike 产出）。在 [ADR-0068](./0068-prediction-first-party-builder-signing-endpoint.md)（第一方 CF Worker 签名端点）之上，解决它落地后暴露的 DX 硬伤：`pnpm dev`（纯 `vite dev`）**不跑任何服务端代码**，`/api/builder/sign` 本地恒 404，Enable Trading 的 gasless setup 在本地必然失败且只给「Setup failed」误导文案。

> **2026-07-22 修订**：D1 需要真实 workerd binding，[ADR-0080](./0080-user-data-d1-foundation-and-worker-runtime.md) supersede 本 ADR 的 D3（Vite 内嵌中间件）。共享纯 dispatcher、静态 SPA 和不采用 `@cloudflare/vite-plugin`/SSR 的其余决策继续成立；dev 改为 Vite 代理到 `wrangler dev`。

本 ADR **不** supersede [ADR-0064](./0064-web-deploy-cloudflare-mainnet-production-develop-testnet-staging.md)（静态 SPA + prerender、无 SSR）与 [ADR-0068](./0068-prediction-first-party-builder-signing-endpoint.md) 决策 2（当年否决 Start server 模式）——恰相反，**它实测重新验证并重申了两者**：评估「采用 TanStack Start 官方 CF Workers 路径（`@cloudflare/vite-plugin` + server-entry）把壳升级为服务端运行时」后证伪其可行性，改走一个**不动壳定位**的最小 dev 平价方案。

判官 = [TanStack Start 官方文档](https://tanstack.com/start/latest/docs/framework/react/guide/server-routes) + [Cloudflare Vite plugin 文档](https://developers.cloudflare.com/workers/vite-plugin/) + 实跑 spike（凡「只有跑起来才知道」的结论标注来源）。完整四角度诊断存档 [`.scratch/web-server-runtime/FINDINGS-01-cf-vite-plugin-blocker.md`](../../.scratch/web-server-runtime/FINDINGS-01-cf-vite-plugin-blocker.md)。

## 背景

ADR-0068 引入本仓首个服务端表面：一把手搓 CF Worker（`apps/web/worker/index.ts`）托管 `POST /api/builder/sign`，用留服务端的 builder 密钥 HMAC 签名。它只在 `wrangler dev` / 部署后在场；`pnpm dev` 下 `/api/*` 落到 SPA 壳返 404 HTML。

诉求（大佬）：`apps/web` 要能按最佳实践写服务端接口，「后面肯定还有很多服务端场景」（Privy 门控数据、webhook、服务端保管的密钥、服务端聚合等），且 **dev 要能命中 `/api/*`**。

**首选评估路径 = TanStack Start 官方 CF Workers 路径**（`@cloudflare/vite-plugin`，`main: @tanstack/react-start/server-entry`）：一个 Worker 同时服务 prerender 壳 + `/api/*` + server functions，dev 经 workerd。文档上这是「一等公民」。但实跑 spike **四角度一致证伪其与本仓错配**——根因是 **CF 插件要求「整个 app 能在 workerd 跑」，而 Sigla 是重 web3 的静态客户端，web3 客户端库跑不了 workerd**：

1. **dev**：CF 插件启动时评估 worker entry（→ `@tanstack/react-router` 的 `link.js` 静态 `import { flushSync } from "react-dom"`），react-dom 主入口无 workerd 导出条件 → 落 CJS `index.js`，workerd dev module runner 里 `module` 未定义 → `ReferenceError: module is not defined`（已知 CF 插件 dev bug [workers-sdk#12979](https://github.com/cloudflare/workers-sdk/issues/12979)）。巨 app 图放大启动竞态，稳定复现。
2. **build**：CF 把 `ssr` 环境设为 workerd，Start prerender 用它 → 预渲染 `/` 时在 workerd 里求值 `@privy-io` → `bigint` undefined 崩。
3. **挡不住 web3**：CF 插件**显式禁止** worker 环境设 `resolve.external`（`"incompatible with the Cloudflare Vite plugin"`），无法把 web3 标 external 挡出 ssr 图。
4. **切不干净**：把 `@/boot/AppRoot`（web3 子树入口、已 `lazy + ClientOnly`）在 ssr 解析到 stub，ssr 优化图只从 82 → 75 dep（privy/polymarket/hyperliquid 仍在）——web3 从多条 server-reachable 路径泄漏，且依赖发现的 scan 绕过插件 `applyToEnvironment` 作用域。

要用 CF 插件（含真 SSR，因 CF 部署 = workerd，SSR 的 server 也在 workerd）的前提是一套**全 app 级 client/server 边界工程**（web3 严格 client-only、server 图完全触达不到）——大改、独立立项，非本期。

## 决策

采**轻拓扑**：**不动壳定位**（静态 SPA + prerender 不变，ADR-0064/0068 全部继续成立），只给 `/api/*` 加一层 **dev/prod 同构的薄 server 面**。

- **D1 单一纯 dispatcher**：`/api/*` 的路由与处理收敛为纯函数 `handleApiRequest(request, env, nowMs): Response | null`（`apps/web/worker/index.ts`）——命中已知端点 → Response、未知 `/api/*` → 404、非 `/api/*` → null。
- **D2 prod 宿主不变**：手搓 CF Worker 保留（`wrangler.jsonc` `main: ./worker/index.ts` + `run_worker_first: ["/api/*"]`，ADR-0068 形态不动），其 `fetch` 委托 `handleApiRequest`、非 api 回落 `env.ASSETS`。
- **D3 dev 平价**：一个 vite `configureServer` 中间件（`apps/web/worker/devApiMiddleware.ts`，`apply: "serve"`）把 `/api/*` 交给**同一个** `handleApiRequest`，从 `.dev.vars` 读密钥。**dev（vite 中间件）与 prod（Worker）调同一批纯函数、逐字节同构**——`pnpm dev` 一条命令即命中 `/api/*`，不再需要单独 `wrangler dev`。
- **D4 探针**：`/api/ping` 返 200 JSON，`curl` 打 dev 与构建产物两处都 200 = 平价可一秒验证。
- **D5 密钥不变**：builder 三元组仍 CF env binding（dev `.dev.vars` / prod `wrangler secret`），只在 server（Worker / dev 中间件）读、绝不进 client bundle（ADR-0068 决策 3 铁律不动，仅多一个 dev 读点）。
- **D6 契约冻结**：`/api/builder/sign` 请求/响应逐字节不变（relayer 校验它）。

## 权衡与后果

- **好**：达成 dev/prod `/api/*` 平价（消除 Enable Trading 本地恒 404 的 DX 坑），零框架级脆点、零技术债；壳定位不变（ADR-0064/0068 不用改）；`handleApiRequest` 成为未来服务端端点的统一入口家。
- **代价**：不给 `createServerFn` typesafe RPC（薄 server 面用 typed fetch 包装即可等效）；dev 中间件与 prod Worker 是两个宿主接同一 handler（靠「共享纯函数 + dev/prod 双 curl 平价验」兜同构，非框架自动保证）。
- **可逆性**：若日后要真 SSR / server functions，前置是**全 app client/server 边界工程**（让 web3 永不进 workerd 图），届时可复议采用 CF 插件；本 ADR 的纯 `handleApiRequest` 与端点契约可平移到 server route。
- **未纳入**：Privy 会话门控 + 可复用 `platform/server` 中间件骨架（ADR-0068 早列的 launch 前硬化）——另票（`.scratch/web-server-runtime/issues/03`），叠在 `handleApiRequest` 之上，本 ADR 不阻塞。

## QA 闸（签名活路径）

轻拓扑未改 prod 签名路径的对外行为（Worker 重构为共享 dispatcher，但 builder-sign 逐字节不变，已用 `wrangler dev` curl 验同源 200 四字段）。任何 prod 部署仍守：mainnet 小额真钱 Enable Trading gasless setup 冒烟跑通（testnet 对写路径永久缺席，[ADR-0067](./0067-prediction-enable-trading-gate-and-sdk-risk-tiering.md) 决策 6）+ ADR-0064「先 workers.dev 冒烟再绑域名」闸。
