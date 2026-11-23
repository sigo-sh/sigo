---
status: accepted
date: 2026-06-17
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0167-spot-url-mirrors-official-display-name-contract
codified_in: []
---

# `/trade` 单命名空间路由：URL 逐字镜像 HL coin 字符串（splat catch-all）

## Status

accepted（2026-06-17，`/grill-with-docs` 会话产出）

> **修订（2026-10-06）**：spot 段已由 [ADR-0167](./0167-spot-url-mirrors-official-display-name-contract.md) 修订——spot splat 镜像官方 UI 的**显示名** pair（`/trade/USDT/USDC`），L1 名 pair 降为兼容入口（replace 到显示名 URL），显示名撞车时大 token index 胜、其余走 `/trade/@NNN`。perp / HIP-3 / outcome 段不变。

**深化（非推翻）[ADR-0018](./0018-active-market-as-platform-neutral-state-url-as-adapter.md)**：0018 的「URL 是 web adapter、活跃市场真值在 context」不变；本 ADR 只把 adapter 承载的 URL **语法**从 perps 专属的 `{COIN}-USDC` 升级为跨类型的单命名空间 coin 字符串，并把 adapter 从「perps 专属」上移为「app 派发 adapter」。配套派发机制见 [ADR-0025](./0025-classify-market-in-shared-kernel-app-dispatch.md)。

## 决策

所有交易（perps / spot / outcome / HIP-3）共用**单条路由 `/trade/$`**（TanStack splat / catch-all），splat 捕获的整条尾路径 = **HL canonical coin 字符串本身**，逐字镜像，不做归一化：

- perp：`/trade/BTC` → coin `BTC`
- spot：`/trade/PURR/USDC` → coin `PURR/USDC`（斜杠天然成第二路径段）
- HIP-3 perp：`/trade/xyz:SPCX` → coin `xyz:SPCX`（dex 命名空间前缀）
- outcome（HIP-4）：沿用 HL UI 的市场标识形态

判据：**URL 是和整个 HL 生态共享的对外契约（分享 / SEO / 深链 / 跨端跳转），coin 字符串是 upstream（HL 协议）的 Published Language。** 在 URL 边界把它归一化成自有语法（破折号 `ETH-USDC`、类型前缀 `perp/`），等于在最该忠实 upstream 的地方造一套平行 taxonomy——这是下游客户端 ACL 的反模式。原 `{COIN}-USDC` 破折号形态是可推翻的存量。

### 落地形态

| 件 | 落点 | 职责 |
|---|---|---|
| `/trade/$` splat 路由 | `apps/web/src/routes/$locale/trade/` | 取代 `$pair`；splat = coin 字符串原文 |
| `head()` SEO | 同上，server-safe 同步 | 从 coin + `classifyMarket`（纯函数，见 ADR-0025）派生 title/desc，**不加载重模块图** |
| coin 解析 / URL 构造 | 重写 `app/trade/utils`（原 `tradePairUrl.ts`） | `parsePair`/`buildPairUrl`（破折号 pair）→ coin 直载 helper（`buildTradeUrl(coin)` = `/trade/{coin}`、`parseTradeCoin(splat)`） |
| `DEFAULT_TRADE_COIN` 字面量 | 保留 app URL util 本地 `"BTC"`（HL 默认）+ 注释约束与 perps canonical 一致 | 同 ADR-0018 落地修订：funnel 进 perps barrel 会拖重模块图进 server-safe 路由，故留字面量 |

### URL 字符处理

- splat 原样承载 `/`（spot 第二段）、`:`（HIP-3）；解析时**不**对 `/` 做 decode 合并，按 HL coin 语法重组。
- outcome 的 `#` 编码不能进 URL path（fragment 冲突）——outcome 落地时按 HL UI 实际市场 slug 形态接，作为 splat 的一个 coin 形态扩展，不在本轮实现。

## 背景与依据

- **原始需求**：对齐 `app.hyperliquid.xyz/trade/BTC`，把 perps / spot / outcome 等全部交易收进单一 `/trade` 路由。
- **现状**：路由 `/{locale}/trade/{pair}`，`pair` = `{COIN}-USDC`，只渲染 perps；`/trade/` 与 `/{locale}/` 重定向到 `ETH-USDC`。连 perps 都与 HL 的裸 coin `/trade/BTC` 不一致。
- **HL 业务事实（研究结论，2026-06-17）**：HL `/trade/{X}` 是单一路由、单一 coin 命名空间——类型不靠 URL 前缀区分，靠 asset-id 段 / coin 语法派生（perp 无分隔符、HIP-3 含 `:`、spot 含 `/`、outcome `#` 编码，四类**语法互斥**，见 HL docs [asset-ids](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids)）。选择器里的 `Perps/Spot/Outcome/Crypto/Tradfi/HIP-3` 是对统一市场列表的过滤标签，不是路由。
- **Outcomes = HIP-4**（2026-05-02 上线）：全额抵押、`settleFraction` 0/1 结算、无杠杆无清算的第四类市场，HL 协议已有（见 HL docs [HIP-4](https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-4-outcome-markets)）。

## 考虑过的方案

- **类型前缀分段 `/trade/perp/BTC`、`/trade/spot/PURR-USDC`**：拒绝——发明 HL 没有的语法、URL 不可分享互通，且把「类型」这个领域概念焊进 web 路由（与 ADR-0018「URL 是 adapter 不是真值」相悖；类型应由 coin 派生，是领域知识非路由细节）。
- **归一化单段 `/trade/PURR-USDC`（spot 也用破折号换路由简单）**：拒绝——破坏与 HL 的逐字对齐（对外契约），且 coin 里本来就可能含 `-`，归一化反而引入歧义。
- **维持 `{COIN}-USDC`**：拒绝——perps-only 的存量语法，无法承载 spot 的 `BASE/QUOTE` 与 HIP-3 的 `dex:coin`，且本身就偏离 HL。

## Consequences

- `$pair` 路由 + `tradePairUrl.ts` 的 `parsePair`/`buildPairUrl` 全量替换为 coin-string helper；所有切币出口（FavoriteBar / SymbolSelector / 持仓行点 coin）改走新 helper。
- ADR-0018 的 `useTradePairUrlSync` 升级为 app 派发 adapter：URL 变 → `classifyMarket`（ADR-0025）→ 把写派发给 owning context 的 `selectMarket`；语义兼容、是深化。
- **需覆盖路径**：深链直接进 perp / spot coin、含 `/` 的 spot splat 解析、浏览器前进后退、切币 push 历史、非法 coin 自愈 replace、`head()` server-safe 不拖重模块图。
- **分期**：Phase 0 仅 perps 接新 splat（URL 从 `/trade/ETH-USDC` 变 `/trade/ETH`，含 HIP-3 `dex:coin`）；Phase 1 spot；Phase 2 outcome。
- ⚠️ URL 形态变更影响既有深链 / 书签 / SEO 收录——若已有外部引用 `{COIN}-USDC`，需评估 301 兼容重定向（旧 pair → 新 coin）。
