---
status: accepted
date: 2026-10-08
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0170: Staking 计入 Total Equity（委托中 + 未委托 + 待提取 × HYPE spot mark）

状态：Accepted（2026-10-08，SIGLA-789）。**取代** [ADR-0138](./0138-account-screen-total-equity-into-single-summary-read-range-scoped-pnl.md) 与 `contexts/portfolio/CONTEXT.md` 中「Total Equity = Trading + Vault + Earn，Staking 不计入」的组成表述；ADR-0138 的其余决策（单一摘要读契约、逐切片失败语义、手势刷新来源集同一份、档位徽标）不变，本 ADR 只是往里加一个分量。

## 背景

glossary 原来把 Staking 排除在 [[Total Equity]] 之外，_Avoid_ 里还专门写了「把 Staking 计入 Total Equity」。SIGLA-779 首页上线后这条口径的问题变得明显：首页有 Staking 入口，用户把 spot HYPE 转进 staking 账户（`cDeposit`）后回到首页，大数会**少掉这笔钱**，钱其实还在账户里。

triage 同帧对账（testnet `0x7FEA`）发现官方 Total Equity 比 Trading + Vault + Earn 多 $5.65，正好是「委托中 0.1 HYPE × HYPE 价」。所以排除 Staking 是本仓口径和官方不一致，并不是一个产品上的取舍。HL 文档没写 Total Equity 的组成，剩下的边界（待提取算不算、用哪个价）由 [spike FINDINGS](../spikes/staking-in-total-equity/FINDINGS.md) 读官方前端 bundle 定下来。

## 决策

### 1. Total Equity = Trading Equity + Vault Equity + Earn Balance + Staking USD 估值

Staking USD 估值 = `(delegated + undelegated + totalPendingWithdrawal) × HYPE 的 USDC mark`。三段全算，与官方 bundle 逐字一致：

```js
o = E.variant === `master` && T ? T.undelegated + T.delegated + T.totalPendingWithdrawal : 0
```

待提取的 HYPE 还在 7 天队列里，没回到 spot 余额，也已经不在委托中。不计入的话，用户发起提取后的 7 天里这笔钱哪儿都看不见。

公式在 `contexts/portfolio/src/domain/calculators/StakingEquityCalculator.ts`，全程 BigNumber，Home（`buildPortfolioOverview`）和 Account（`accountSummaryRead`）两条读都调同一个函数。

### 2. HYPE 价复用 Trading Equity 估 spot HYPE 的同一个估值器和同一帧

`hypeUsdcMark(valuation)` = `valuation.markFor(valuation.usdcQuotedToken("HYPE"))`，也就是 HYPE/USDC spot 市场的 `markPx`。官方用的是同一个价（`Eg` → `usdcMarkPx`）。两条读各自用自己估 spot 余额的那个 `SpotUsdcValuation` 实例，读同一份 spot ctx 帧，所以一个总额里同一个币只有一个价。**不新开估值链路**（不用 perp HYPE mark，不用 allMids）。

### 3. 来源：staking context 发布窄读 `useStakingSummary`

portfolio 新增依赖 `@sigla/staking`（Conformist，[CONTEXT-MAP](../../CONTEXT-MAP.md) 已同步），只走包根：

- `useStakingSummary(user, demand)`：只拉 `delegatorSummary`。没有复用 `useStakingOverview`，因为后者还会连带 delegations / rewards / history 三个请求，汇总用不上。query key 挂在 `["staking","overview"]` 前缀下，staking 写动作之后的 `useRefreshStakingOverview` 会一并让它失效，写完总额不会停在旧值。
- `STAKING_TOKEN_COIN = "HYPE"`：可质押 token 在 spot meta 里的 coin 名，portfolio 拿它去估值器里查价。

### 4. 失败语义沿用 ADR-0138 决策 3

- staking 来源报错 ⇒ `balances` 切片 `unavailable`（屏上印 Unavailable），不吐少算的部分合计，也不当 0。Home 的 `PortfolioOverview.totalEquityUsdc` 同样变成 `undefined`。
- staking 来源还在加载 ⇒ 跟其他必需来源一样整块 loading。
- 持有 HYPE 但 HYPE 价还没到帧 ⇒ Staking 估值未知，按 loading 处理。
- staking 账户为空 ⇒ 真实零，不需要价格（与 spot 估值跳过零余额同理）。

### 5. 手势刷新的来源集加 staking

`useAccountSummaryRefresh` 与 `usePortfolioOverview` 的下拉刷新都加上 `staking.refetch()`，Retry 也只打失败的 staking 来源。理由同 ADR-0138 决策 4：来源集和快照必须是同一份。

## 有意不照搬官方的两处

- **价格缺失时官方按 0 算**（`usdcMarkPx: 0`）。本仓保留 [[Current Equity Snapshot]] 的「未知不当零」：缺价时 Total Equity 未知，不会印出一个少算的数。
- **官方只给 master 账户加 staking**（`E.variant === "master"`，活跃账户是 sub-account 时记 0）。本仓不暴露 named subaccount，read identity 恒为 Master Wallet（`contexts/account/CONTEXT.md`「唯一账户上下文」），官方那个分支在本仓走不到，所以不另加 master 判定。哪天要暴露 sub-account 视图，得先回来补这条。

## 后果

- glossary：[[Total Equity]] 组成改为四项，删掉 _Avoid_ 里的「把 Staking 计入 Total Equity」。[[Equity Summary]]、[[Current Equity Snapshot]]、[[账户摘要手势刷新]] 跟着同步。[[Trading Equity]] 的「不含 Staking」和 [[Earn Balance]] 的「与 Staking 委托无关」本来就对，保留。
- Home 与 Account 两屏的大数、web Portfolio 摘要卡的 Total Equity 都随之改变，零 UI 改动（壳只做格式化）。
- 不在范围内：web Portfolio 的 Staking Account 行（SIGLA-982）；mobile 的权益组成明细行（mobile 目前没有组成明细，是否加属于设计决定）。
- 顺带发现：官方在 Portfolio Margin 模式下不加 Earn Balance，本仓所有模式都加。已另开 SIGLA-1159。
