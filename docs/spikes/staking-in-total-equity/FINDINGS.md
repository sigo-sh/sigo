# 官方 HL Portfolio 的 Total Equity 是否计入 Staking（含待提取）（SIGLA-789）

起因：`contexts/portfolio/CONTEXT.md` 原来把 Staking 排除在 [[Total Equity]] 之外。SIGLA-789 triage
同帧对账发现官方 Total Equity 比 Trading + Vault + Earn 多出「已委托 HYPE × HYPE 价」。剩下的问题是
**待提取（pending withdrawal）的 HYPE 算不算**。HL 文档没写 Total Equity 的组成，只能实测。

- 文档覆盖的部分：`delegatorSummary` 的字段（`delegated` / `undelegated` / `totalPendingWithdrawal` /
  `nPendingWithdrawals`），见 [info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)。
  [Portfolio graphs](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-graphs) 只讲了**图表**的 account value 含哪些部分，那是 [[Account Value History]]，不是摘要卡上的 Total Equity。
- 文档**没有**覆盖：摘要卡 Total Equity 的组成、staking 三段各自算不算、HYPE 用哪个价。

## 结论

| 项 | 官方口径 | 证据 |
|---|---|---|
| Staking 计不计入 Total Equity | **计入** | 同帧 DOM 对账（triage，见下）+ 官方 bundle |
| 计入哪几段 | **`delegated + undelegated + totalPendingWithdrawal`，三段全算** | 官方 bundle |
| HYPE 价 | HYPE 的 **USDC markPx**（spot ctx），与 spot 余额估值同一个函数、同一帧 | 官方 bundle（`Eg` → `Dg().usdcMarkPx`） |
| 只算 master 账户 | `E.variant === "master"` 时才加；当前活跃账户是 sub-account 时 staking 记 0 | 官方 bundle |
| 价格缺失时 | 官方按 `0` 算（`usdcMarkPx: 0`）| 官方 bundle。本仓**有意不照搬**，见 ADR-0170 |

## 证据 1：同帧 DOM 对账（delegated 段，triage 2026-10-07）

testnet 账户 `0x7FEA6971Eb1663623690Edbb779a05DD9440d824`，`delegatorSummary` =
`{"delegated":"0.1","undelegated":"0.0","totalPendingWithdrawal":"0.0","nPendingWithdrawals":0}`。

官方 /portfolio 统计卡：Total $10,724.28，Trading $10,708.63，Vault $0.00，Earn $10.00。
Trading + Vault + Earn = $10,718.63，差 $5.65。HYPE 价约 56.537（Balances 表 1.566756 HYPE = $88.58），
0.1 × 56.537 = $5.654，差额对得上。

## 证据 2：官方前端 bundle（三段全算，2026-10-08）

原文摘录在 [`raw/official-bundle-excerpt.md`](./raw/official-bundle-excerpt.md)。抓取：
`https://app.hyperliquid-testnet.xyz/portfolio` → `assets/index-CS_rZqPS.js` → `Portfolio-zrbrA3Gw.js`。

```js
o = E.variant === `master` && T ? T.undelegated + T.delegated + T.totalPendingWithdrawal : 0
s = ae(ge, x, O)            // ae = Eg：HYPE 的 usdcMarkPx；ge = dg = `HYPE`
u = Pe({ totalVaultEquity: n, spotEquity: i, stakingValue: o * s, perpAccountValue: e, earnEquity: l, abstraction: P })
```

`Pe` 把 `stakingValue` 加进三种账户模式的全部分支（`e + t + n` 是公共部分）。

## 为什么没跑写动作实测 pending

原计划是：testnet 上 cDeposit 0.1 HYPE 再 cWithdraw，在 7 天队列期间读官方 Total Equity。执行时没找到
同时满足「官方 UI 已登录」和「账户里有 HYPE」的账户：官方会话在 `0x6115…438B`（只有 USDC），
Sigla 7001 在 `0x6098…4012`（有 HYPE 但官方 UI 没登录它），`0x7FEA` 两边都没登录。所以没做写动作。
bundle 里的公式就是官方页面实际执行的代码，比一次 DOM 采样更直接。如果以后要补 DOM 证据，把 Sigla
和官方 UI 登到同一个有 HYPE 的号上，按上面的步骤跑 [`raw/staking_anchor.py`](./raw/staking_anchor.py)
做 API 锚就行。

## 顺带发现（不在本票范围）

`Pe` 在 `portfolioMargin` 分支**不加** `earnEquity`，`unifiedAccount` 和其余模式会加。本仓
`buildPortfolioOverview` 和 `accountSummaryRead` 在所有模式下都加 Earn Balance。已另开 SIGLA-1159 跟进。

## Sigla 实现回归（2026-10-08，testnet `0x6098CD1b3da49eCF1c702b432f9cD8CA56B14012`）

这一节验的是 Sigla 实现等于上面的公式，不是再验一次官方。Sigla web 7001 的 Portfolio 摘要卡读同帧 DOM，
同时跑 `raw/staking_anchor.py` 做 API 锚。residual 的算法是 Total −(Trading + Vault + Earn)。

| 阶段 | delegatorSummary | Total | Trading | Earn | residual | 锚 |
|---|---|---|---|---|---|---|
| baseline | 0 / 0 / 0 | $3,304.04 | $3,302.04 | $2.00 | $0.00 | 0 |
| cDeposit 0.2 后 | undelegated 0.2 | $3,304.04 | $3,294.12 | $2.00 | $7.92 | 0.2 × 39.561 = 7.9122 |
| cWithdraw 0.1 后 | undelegated 0.1 + pending 0.1 | $3,304.07 | $3,294.15 | $2.00 | $7.92 | 0.2 × 39.578 = 7.9156 |

- HYPE 从 spot 挪进 staking 后 Total Equity 不变。旧口径下这一步会少掉约 $7.92。
- pending 计入（第三行）。
- mobile 用同一地址：Home 大数和 Account 大数都是 $3,304.04，下拉刷新正常。
