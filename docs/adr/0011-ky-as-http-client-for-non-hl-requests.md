---
status: accepted
date: 2026-06-08
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 非 HL 的 HTTP 请求统一用 ky（清退继承自旧架构的 axios 死约定）

## Status

accepted（2026-06-08，`/grill-with-docs` 会话产出）。

## 背景

排查"项目用了 axios，想换 ky"时发现：**rewrite 从来没真用过 axios**。

- **零运行时调用**：全仓无 `import axios` / `axios.*()`，亦无任何 `axios` 字样残留。
- **幽灵依赖**：`axios: ^1.6.2` 在根 + `apps/web` 两处 `package.json` 声明，无人 import。
- **死约定**：`coding-standards/references/react.md`（§API 方法定义）+ `CLAUDE.md` React 反模式段，都规定"必须 `createApi`（`@/services/core/request`）、禁 `axios.get/post`"。但 `@/services/core/request` / `createApi` / `new-api-endpoint` skill 在 rewrite **均不存在**——这段连同 `/v1/private/...` 信封解包、私有路径自动签名、`v2`/`spot` 网关，全是**旧自有协议**的范式，`perp-dex-old` 里有一模一样的副本，是 fork 时原样继承、从未落地的死文档。

真实 HTTP 现状：HL 的 `/info` `/exchange` 走 **`@nktkas/hyperliquid` SDK**（`HttpTransport` 底层即原生 `fetch`，运行时依赖只有 `@nktkas/rews` / `@noble/hashes` / `valibot`，无任何 HTTP 库）；数据获取走 **React Query**；直接裸 `fetch` 仅 1 处（`LangSwitch` 拉 i18n 文案）。

## 决策

1. **删 axios**：根 + `apps/web` 两处依赖移除。
2. **非 HL 的 HTTP 用 ky**：组件不直接发请求（沿用既有 React Query 硬规则），在 `queryFn`/`mutationFn` 里用 **ky** 而非裸 `fetch`/axios。ky 依赖只进 `apps/web`（当前唯一非 HL HTTP 落点）；feature 包暂无 HTTP 需求，不进 `shared-kernel`，等真有跨 context HTTP 再议。
3. **HL 链路不动**：`/info` `/exchange` / WS 继续走 `@nktkas` SDK——ky 不接管。SDK 只认 `fetch`-兼容签名，且 5 sig figs / nonce / 签名都在 SDK 内，换 transport 收益≈0、风险高。
4. **不建 `createApi` 抽象**（YAGNI）：rewrite 非 HL endpoint 数 ≈ 0，此刻照搬旧中心封装属提前抽象。等有 2~3 个 Sigla 自有 REST 接口、抽象形状清晰后再立。
5. **文档同步改写**：`CLAUDE.md` React 反模式段 + `react.md` §API 方法定义，把旧 `createApi`/`禁 axios` 改成本 ADR 口径。
6. **eslint 防回潮**：`no-restricted-imports` 拉黑 `axios`（既有规则，分布在通用块 / `apps/web` 块 / `trade-core` 块）——本次仅把 message 里残留的死 `createApi` 引用刷新为"非 HL 用 ky"。**不**反向强制 ky——放过 SDK / `ClockSkewMonitor` / 测试的合法裸 fetch。

## 为什么（real trade-off）

- **ky vs 原生 fetch**：app 直接 HTTP 虽仅 1 处，但那处正是裸 fetch 的典型痛点（手拼 cache-busting query、手判 `res.ok`、手 `.json()`）。ky 的自动 throw 非 2xx / `searchParams` / `.json()` / timeout / retry 在"以后还会有 Sigla 自有后端请求"的前提下，比每处重复裸 fetch 样板更省。代价：多一个 ~13KB 依赖。
- **ky vs axios**：axios 体积大、且是要清退的死约定来源；ky 基于原生 `fetch`、与 SDK transport 同底座、Tree-shakable，方向一致。
- **ky vs ofetch**：平局级选择，ky 的 API（`.json()`、`prefixUrl`、hooks）更贴本项目"薄封装 + React Query 兜状态"的用法；不为微小差异另起评估。
- **为何留 1 处样例而非纯前向**：约定若零落地，ky 会沦为新幽灵依赖（刚赶走 axios 又来一个），故把 `LangSwitch` 那处 fetch 改成 ky 锚定约定 + 给后人可抄范式。该改动可直接追溯到本需求，不违反最小变更。
- **为何不强制 ky（只禁 axios）**：HL 链路本就该走 SDK，`ClockSkewMonitor` 等有合法裸 fetch，反向强制会误伤；禁 axios 才是真正要挡的回潮源（凭老习惯或抄 perp-dex-old 重新 import）。

考虑过的备选：

1. **本决策（采纳）**：删 axios + 非 HL 用 ky（React Query 内）+ 不建抽象 + 禁 axios import。
2. **现在就建 ky 版 `createApi` 中心封装**：仅当已知马上接一批 Sigla REST 接口才值得，否则提前抽象，弃。
3. **只删 axios、连 ky 都不装**（纯前向，等首个 endpoint 再引）：最 YAGNI，但"装好 ky 备着 + 锚定约定"诉求落空，弃。
4. **让 ky 接管 SDK transport**：SDK 非 drop-in fetch、HL 协议规则在 SDK 内，收益≈0 风险高，弃。

## Consequences

- 这是**技术选型决策**，非领域术语——不进 `CONTEXT.md`（glossary 只放领域语言，不放实现决策）。
- axios 彻底从 rewrite 消失（依赖 + 注释 + 文档 + lint 四处）；未来非 HL HTTP 有唯一标准入口（ky in React Query）。
- 切换成本：日后若要换 HTTP 客户端，需动所有 `queryFn`/`mutationFn` 调用点 + 本 ADR + 文档 + lint 规则——故立 ADR 留痕。
