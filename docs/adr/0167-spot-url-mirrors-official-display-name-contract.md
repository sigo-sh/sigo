---
status: accepted
date: 2026-10-06
supersedes: []
amends:
  - 0024-trade-single-coin-namespace-splat-url
superseded_by: []
amended_by: []
codified_in: []
---

# Spot 交易 URL 镜像官方 UI 契约（显示名 pair）+ Spot Token Display Name 归 shared-kernel

Status: accepted（2026-10-06，SIGLA-1006 grill 会话产出，SIGLA-1019 落盘）；**修订 [ADR-0024](./0024-trade-single-coin-namespace-splat-url.md) 的 spot 部分**（perp / HIP-3 / outcome 段不变）

## 背景

ADR-0024 规定 `/trade/$` splat「逐字镜像 HL canonical coin 字符串」，spot 例子是 `/trade/PURR/USDC`。落到实现上，Sigla 用 `spotMeta.tokens[].name`（**L1 名**）拼 spot pair——但 HL 官方前端对一批 token 展示的不是 L1 名，而是前端硬编码表里的**显示名**，URL 也跟显示名走。SIGLA-998 对拍发现 Sigla testnet 显示 `TZERO`、官方显示 `USDT`，Earn 行名 / 排序、选币器、余额、交易 URL 全面不一致。

事实源（2026-10-06 只读实测，SIGLA-1006 triage）：

- **官方映射表**：前端 bundle（mainnet 站 `config-DWzED1yW.js`，testnet 站 `config-CzV_vuCS.js`，两份 `Fh` 逐字相同）里的 `Fh` 表，`Ph(index, l1Name, displayName)`，按 `Testnet` / `Mainnet` 分；官方据它建 `index → displayName` 与 `l1Name → displayName` 两张查表。testnet 16 条（`1204 TZERO→USDT`、`1129 UNIT→BTC`、`1474 UENA→ENA`、`1397 UUENA→ENA`、`100 PUMP→PUMP-26` …），mainnet 26 条（`268 USDT0→USDT`、`197 UBTC→BTC`、`26 PUMP→PUMP-26`、`19 ANSEM→ANSEM-19`、`844 UANSEM→ANSEM`、`164 MON→MONPRO`、`383 UMON→MON` …）。两网 `spotMeta` 核对 token index 与 L1 名一致。
- **URL 只认显示名**：testnet `/trade/USDT/USDC` 可达（`@1115`）；`/trade/TZERO/USDC`、`/trade/UNIT/USDC` 静默回落 `/trade/HYPE`。
- **显示名撞车，大 token index 胜**：testnet 选币器两条「ENA/USDC」点击都落 `@1357`（UUENA 1474），UENA（1397 / `@1269`）不可达；`/trade/BTC/USDC` 加载 UNIT（1129 / `@1054`），而非字面 token 69 `BTC`（`@50`）。机制为观察反推，未读源码。
- **计价币 chip**：mainnet 只有 `All / USDC / USDT`；USDT0 计价的 pair 显示 `HYPE/USDT`、URL `/trade/HYPE/USDT`；搜 `USDT0` 0 条。
- **其余展示面**：testnet Balances / Trade History / Order History 中 TZERO 均显示 `USDT`（如 `ACDD/USDT`）。

## 决策

1. **spot splat 镜像官方 UI 的 URL 契约，而不是 L1 名**：spot pair URL = `/trade/{BASE 显示名}/{QUOTE 显示名}`（如 `/trade/USDT/USDC`、`/trade/HYPE/USDT`）。ADR-0024 的判据「URL 是和整个 HL 生态共享的对外契约」不变——只是事实层面，这份对外契约是官方 UI 的显示名形态，L1 名形态在官方站点不可达。
2. **L1 名 pair 为兼容入口**：`/trade/TZERO/USDC` 这类 Sigla 旧链接 / 书签仍可解析，客户端 `replace` 到显示名 URL（不进历史）。mobile 深链同时接受两种形态。
3. **撞车消歧镜像官方**：同一显示名 pair 对应多个 market 时，**base token index 最大者**拿显示名 URL；其余用 canonical `/trade/@NNN`（`wsCoin`），保证选币器每一行都可达（这点比官方好：官方输家不可达）。
4. **Spot Token Display Name 读能力归 `packages/shared-kernel`**（与 `NetworkConfig` 并列，经 `.` 门发布 `spotTokenDisplayName(network, tokenIndex, l1Name)`）：spot / lending / funds / portfolio / perps 都要消费，而 lending、funds 不依赖 `@sigla/spot`；表本身无领域不变量（是对官方前端策展的镜像），符合 ADR-0102 的 `packages/` 判据。
5. **按 `(network, tokenIndex)` 键控 + L1 名校验**：index 命中但 L1 名不符时**不**改名、原样返回 L1 名。这是对官方（只按 index 查）的有意偏离：防 token index 漂移或抄表错误把别的 token 显示成 USDT / BTC 这类高信任名。
6. **身份不动**：下单 / 签名 / `spotSend` token 字符串 / WS 订阅 / 收藏键 `wsCoin` / token index 关联 / cloid session key 一律仍用 L1 名或 index；显示名**只进渲染与 URL**，不得当 key。
7. **抄表 + drift 脚本**：表逐条手抄官方 `Fh`，文件头注明 bundle 名与取证日期；`pnpm hl:spot-display-name-drift` 拉两网官方 bundle 按内容签名定位表、输出增删 diff（只报告不改文件，结构变化无法定位时退出 2），形态同 `hl:strict-spot-drift`（ADR-0143）。不运行时拉官方 bundle。

## 考虑过的替代

- **维持 L1 名 URL（字面执行 ADR-0024）**：`/trade/TZERO/USDC` 在官方站点不可达，分享链接互通性恰好反了——这正是 ADR-0024 想避免的。否决。
- **表放 `@sigla/spot`**：lending / funds 要为一张展示表反向依赖 spot，或各抄一份。否决。
- **只按 index 查（逐字照官方）**：省一个参数，但 index 漂移时会把错误的高信任名套到任意 token 上，错得静默。否决。
- **运行时拉官方 bundle 取表**：引入对官方前端产物的运行时依赖与解析脆弱性。否决，改为 drift 脚本人工刷新。

## 后果

- ADR-0024 头部加修订指针，spot 段以本 ADR 为准。
- `NetworkConfig` 的 Stablecoin Swap 候选白名单只存 token index；弹窗显示名改由 spotMeta L1 名经本读能力派生（删除手写 `label`）。
- 消费方迁移分两张票：SIGLA-1020（`SpotMarket.displayName` 改映射后名、URL 解析 / 重定向 / 撞车消歧、选币器与交易页）、SIGLA-1021（余额 / Earn / funds / portfolio / History 等其余展示面）。计价币 facet 键仍用 L1 名（`USDT0`），chip 文案走显示名（spot `CONTEXT.md` 已修订）。
- 官方改表时 Sigla 会静默滞后，直到有人跑 drift 脚本——与 Strict 名单同一风险等级，接受。

## Addendum（2026-10-09，SIGLA-1020 落地）

- **决策 5 的校验粒度改为「显示名来源组」**：index 命中后，L1 名须属于表里映射到同一显示名的 l1Name 集合，而非逐条相等。原因：官方 `Fh` 表自己在组内抄错——testnet `1474 UENA` / `1397 UUENA` 与链上（2026-10-08 spotMeta：1474 = UUENA、1397 = UENA）恰好互换，官方只认 index 不受影响，逐条校验却让两个 ENA 都退回 L1 名。仓库表仍与官方逐字一致（drift 脚本按条比对）；跨组的 L1 名照旧拒（testnet `100` 链上是 `AG`，不显示 `PUMP-26`）。
- **定位串落在 spot application 层**（`spotMarketLocator.ts`，包根发布）：active spot store 存规范定位串而非 `wsCoin`——URL、深链、选币器、收藏栏都以它为导航入参，store 在 universe 未就绪时也能先接住任意形态（mobile 深链 / 冷启），由 reconciler 规范化。身份比对仍用 `wsCoin`。
- **不合 spot 定位串语法的 splat 不进 spot surface**（`/trade/ETH/foo/bar`、`@abc`）：web 按 perp 派发、mobile 深链按 perps 归一，走各自默认回落，而不是被当成 pair 落到不相干的 spot 市场（parity audit 2026-10-07-nav R06）。

