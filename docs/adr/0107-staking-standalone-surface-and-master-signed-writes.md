---
status: accepted
date: 2026-08-29
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0107: Staking 独立一级路由 + master 直签写路径

## 状态

Accepted（2026-09-06）；四条签名活路径（`cDeposit` / `cWithdraw` / `tokenDelegate` delegate 与 undelegate）已在 testnet 取齐三段证据，见下「安全门」的收口记录（SIGLA-412）。

## 背景

[CONTEXT-MAP](../../CONTEXT-MAP.md) 原写「Staking 与 Vaults 语言 disjoint，刻意不并；**UI 可共用 Earn Tab 组合二者**」。该措辞成文时 staking 只有 mobile Earn 屏一个只读子 tab，web 壳零 staking 面。本 ADR 把 web 侧的落点定死，并 supersede 那半句对 `apps/web` 的指导。

## 决策

### D1 — `/staking` 是 web 壳的一级路由，不是 Earn 的 tab

`apps/web` 新增 `routes/$locale/staking.tsx` + `staking.lazy.tsx`，页面区块 `pages/staking/`，Header / MobileNavSheet 在 Vaults 之后加一格 `Staking`——与 `app.hyperliquid.xyz` 的信息架构逐格对齐。

否决「塞进 `/earn`」：`/earn` 现在承载的是 lending supply（USDC 供给），与 HYPE 质押既非同一资产也非同一动作语义；且官方 staking 页密度是三张概览卡 + 三张表 + 三个弹窗，塞进 tab 会把两个页面挤成一个。mobile Earn 屏的 Staking 子 tab **保持原样**，两壳 IA 允许不同（ADR-0049 只约束内核共享，不约束壳的导航形态）。

### D2 — 写路径由 master 钱包直签，绕过 Enable Trading 授权门

`cDeposit` / `cWithdraw` / `tokenDelegate` 是 HL 的 **user-signed EIP-712** action（`HyperliquidTransaction:CDeposit` / `:CWithdraw` / `:TokenDelegate`），协议上就由 master 钱包签，**不经 agent wallet、不注入 builder fee**。因此质押面的可写判据只有一条：master 钱包在场。**不得**把下单路径的 `TradingIntentGate` 加到质押按钮上——那会把一条协议上不需要授权的路径挡在授权后面。

沿用 `contexts/funds/infrastructure/FundsExchangeClient.ts` 已确立的 master-signer 形态（provider `eth_signTypedData_v4` + `needsChainSwitch` 前置切链），在 `contexts/staking/infrastructure/` 新建同形 `StakingExchangeClient`。壳层接线照 `apps/web/src/pages/vaults/detail/VaultDetailPage.tsx`：`useAccountContext()` 取 `masterWallet` / `nextMasterNonce`，`submitToast` 包 mutation。

### D3 — 官方 `/staking` 是 parity 判官，逐条镜像而非近似

验证人表八列（Name / Description / Stake / Your Stake / Uptime / Est. APR / Status / Commission）、`24h / 7D / 30D` 统计窗口（默认 **week**）、Reward History 与 Action History 两张表、排序 / 分页 / CSV 导出、验证人行点击预选 validator 开 Stake 弹窗——**全部还原**。

三条易被「合理化」掉的官方规则必须逐字照抄，理由见 [staking CONTEXT](../../contexts/staking/CONTEXT.md)：
1. **`N/A` 的判据是样本齐位**（`nSamples !== max(nSamples)`），不是缺数据；跨行派生，归 application 层。
2. **未完成提取按金额 FIFO 配对 `initiated`/`finalized` 推出**，`nPendingWithdrawals` 只给个数不给定位。
3. **取整方向逐项不同**：全网 Total Staked 与 Your Stake 用 floor，验证人表 Stake 列用 floor、Your Stake 列用 round。金融算术全程 BigNumber，取整只在展示边界发生。

### D4 — 跨 context 取数在壳层组合，staking 不依赖 spot

「Available to Transfer to Staking Balance」= spot HYPE 余额的**可用部分**（`total − (spotHold ?? hold)`）。该值由 `apps/web` 壳从 `@sigla/spot` 取、以 prop 注入 staking 的 headless hook——`@sigla/staking` 不 import `@sigla/spot`（横向 context 互引禁令）。

壳层定位 HYPE 余额走 `useSpotBalances().getHyperEvmGasBalance()`（HyperEVM gas token 即 HYPE），**不在壳里按 `coin === "HYPE"` 字符串嗅探**。为对齐官方口径，`@sigla/spot` 的 `SpotBalance` 需补 `spotHold` 字段并让 `available` 取 `total − (spotHold ?? hold)`——unified account 下 `hold` 与 `spotHold` 不同，只读 `hold` 会让 MAX 按钮给出错误上限。

## 安全门

`cDeposit` / `cWithdraw` / `tokenDelegate`(delegate) / `tokenDelegate`(undelegate) 四条写路径，每条需 testnet 上「提交 → `/exchange` 回包 → `delegatorSummary` / `delegations` 数值变化」三段证据齐全，方可随 web 壳上 mainnet。undelegate 另需覆盖「1 天锁定未到期时按钮 disable」这一态。

### 收口（2026-09-06 · SIGLA-412）

四条路径在 testnet 全部跑通，三段证据齐全，本闸的放行条件满足。

⚠️ 说清楚这道闸是什么：它**是流程闸，不是代码闸** —— `contexts/staking` 与 `apps/web/src/pages/staking`
里从来没有 `isCoreEvmTransferEnabled` 那种网络开关（对照 SIGLA-418 的 Core Token Send）。也就是说
质押写路径在取得本证据之前，代码上就已经能在 mainnet 上按下去；这道闸约束的是「该不该随壳发出去」，
靠 review 与本 ADR 状态执行。要把它变成硬闸需要另开票加开关，本次未做。

回归资产落
`apps/web/e2e/testnet-write/staking/staking-write-paths.testnet-write.ts`（`pnpm --filter web e2e:testnet-write`），
四条路径按依赖顺序 `describe.serial`，每条断言「提交 `action` → 回包 `status: "ok"` → `/info` 前后差值」。

QA 期间落定的两条**测试网参数**（官方文档只写 mainnet 值，属文档未写明的边界，按根 AGENTS.md 实测取证）：

| 语义 | 官方文档（mainnet） | testnet 实测 |
|---|---|---|
| 单 validator 委托锁定 | 1 天 | **2 分钟**（`delegations[].lockedUntilTimestamp` − 委托时刻 = 120000ms，逐次复现） |
| staking → spot 提取队列 | 7 天 | **约 5 分钟**（`delegatorHistory` 同额 `initiated` → `finalized` 间隔 300s 量级） |

锁定态判据取 wire 的 `lockedUntilTimestamp`（不是客户端按 1 天自算），故上表差异不影响 disable 逻辑正确性；
而 Action History 的 `Transfer Countdown` 起表用的是常量 `STAKING_WITHDRAWAL_WINDOW_MS = 7 天`（镜像官方 bundle
常量 6048e5）——testnet 上它与真实结算时刻不符，**官方站同账户同刻显示同一口径**，属官方行为而非我方偏差。

## Addendum（D2 接线收敛，2026-10-07）

D2 原文的「壳层 `useAccountContext()` 取 `masterWallet` / `nextMasterNonce` 再传给写 hook」已按 [ADR-0108](./0108-trading-write-action-as-the-single-write-interface.md) A5 收进 context：`useStakingTransfer()` / `useTokenDelegate()` / `useStakingLink()`（以及同族的 vaults `useVaultTransfer()`、funds `useWithdraw()` / `useInternalTransfer()`）自取 Account Supplier 的 master 钱包与 nonce 源，两壳不再转手。写后回读仍由壳经各 context 发布的 refresh hook 组合（`useRefreshStakingOverview` 等，D4 不变）。

staking 与 funds 各自的 master signer 副本合并为 account 的 `createUncheckedWalletSigner`。它与 vaults / account mode 用的 `createWalletSigner` 的唯一差别是**不做合约钱包校验**——这是两族的历史分叉，补齐属签名链路行为变更，待授权后连同 funds 私有 nonce 源一并收口。provider 回非 hex 签名时两者都抛 `NonHexSignatureError`（funds 提现按此 `name` 判「确定没发出去」）。D2 的门语义（只要求 master 在场、不挂 Enable Trading）不变。

## 权威来源

- https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/staking
- https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
- https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
- https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees
- 官方 `app.hyperliquid-testnet.xyz/staking` bundle：`StakingPage-*.js` / `StakeTokensModal-*.js` / `provideDelegations-*.js`（2026-08-29 取样）
