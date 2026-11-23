# Spike：`borrowLend` borrow / repay / withdraw 的 testnet 实签边界

**票**：SIGLA-996（父票 SIGLA-995，决策 [ADR-0165](../../adr/0165-earn-parity-eligibility-kernel-and-deliberate-deviations.md)）
**日期**：2026-10-05 · **网络**：testnet
**账户**：`0x7fea6971eb1663623690edbb779a05dd9440d824`（`DEV_WALLET_PK`），`userAbstraction = unifiedAccount`
**签名者**：命名 agent `sigla-spike`（`0x94574e683edadc807d5704e555102d5cde71c8f2`，由 master `approveAgent`；key = `deriveDevAgentPrivateKey`）
**方法**：`@nktkas/hyperliquid` 0.33.1 `ExchangeClient.borrowLend`，除特别说明均带 `expiresAfter = now + 15s`。脚本 `0*.mjs`，公共件 `common.mjs`（读 `apps/web/.env.local`）。
**账户复原**：测完 HYPE 2.666756（= 起始）、USDC 净变化 −0.000006（借款利息）。

`borrowLend` action 不在官方 exchange 文档（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint>），以下全部为实测。

## 结论速览

| 问题 | 结论 |
|---|---|
| agent wallet 能签 borrow / repay / withdraw / supply | ✅ 全部 `{"status":"ok"}` |
| 精度 | 按 token `weiDecimals` 卡：USDC（wei 8）发 `1.123456789` ⇒ `Invalid number of decimals` |
| `borrow` + `amount: null` | **借到上限**：借后 `healthFactor = "0.9999999704"`、`health = "atRisk"` |
| `repay` + `amount: null` | Spot 充足时**全额还清含利息**，borrow basis/value 归零，spot 精确扣债务；Spot 不足时按 Spot available 还到底（见文末「追加：Repay 边界」） |
| `withdraw` + `amount: null`（有债时的抵押） | **取到上限**，不是全额：1 HYPE 取走 0.7897，剩 0.2103，`healthFactor = "1.0000273"` |
| `withdraw` + `amount: null`（无债） | 全额取回 |
| `healthFactor` 单位 | **比率**字符串（`"4.7371995263"` = 1 HYPE × 72.88 × 0.65 ÷ 10），官方页显示 473.72% |
| `health` 枚举 | HF ≥ 1 为 `healthy`；HF ≈ 0.99999997 已是 `atRisk` |
| 频率限制 | 🔴 **未文档化**：约 1 分钟内连续数次操作后报 `Borrow/Lend error: Too many operations`，+30s 仍拒、+61s 恢复 |
| `expiresAfter` | 四动作带 15s 均正常 |

## 拒单原文（`ApiRequestError.message`）

| 场景 | 原文 |
|---|---|
| 借超 Available To Borrow（借 67，可借 ≈ 47.37） | `Borrow/Lend error: Insufficient collateral for operation` |
| 借 Collateral Reserve（borrow HYPE） | `Borrow/Lend error: Exceeded cap for asset` |
| 金额超 `weiDecimals` | `Invalid number of decimals` |
| 有债时取抵押超 Available To Withdraw（0.85 > 0.789） | `Borrow/Lend error: Insufficient collateral for operation` |
| 取抵押 0.5（< 0.789，但前一笔 null 已取到上限） | `Borrow/Lend error: Insufficient collateral for operation` |
| 无债务时 repay 1 | `Insufficient balance or limits exceeded` |
| 频率超限 | `Borrow/Lend error: Too many operations` |

## 读模型实测

- 借款入 spot：borrow 10 USDC 后 spot USDC total `289.64 → 299.64`。repay 从 spot 扣。
- 同一 token 可同时有 supply 与 borrow（USDC：supply 10.0767 / borrow 10.0）。
- 借款后 `borrow.value` 即时开始累计（`10.0 → 10.00000002`），`basis` 保持本金；部分还款后 basis 按比例重算（还 3 后 `basis 7.00000054`）。

## 与官方 `/earn` 对拍（1 HYPE 供给 / 10 USDC 借款，HYPE oracle 72.88~72.93）

| 官方显示 | 值 | 本地公式 |
|---|---|---|
| HYPE Liquidation Price | `$12.121` | `10 / (1 × Z(0.65))`，`Z(0.65) = (0.65+1)/2 = 0.825` ⇒ 12.1212 ✅；显示 5 位有效数字 |
| Health Factor | `473.72%` | `4.7371995263 × 100` ✅ |
| Available to Withdraw（HYPE） | `0.78906112 HYPE` | `(1 × 72.93 × 0.65 − 10.00000057) / (72.93 × 0.65)` ≈ 0.78905 ✅（oracle 漂移内） |
| Borrow MAX（USDC） | `37.40709943 USDC` | `1 × px × 0.65 − 10.00000057`（px ≈ 72.934）✅ |
| Repay MAX（USDC） | `10.00000058 USDC`（Total Borrowed `10.00000057`） | `borrowed + 10^-8` ✅ |
| Borrow 表行内 Borrow | USDC / HORSE / USDT 全部可点 | 有抵押即全部 Quote Reserve 可借 |
| Supply 表行内 Supply | HYPE / USDC / PURR 可点（有 spot 余额） | ✅ 与 bundle 判定一致 |

截图（会话产物，未入库）：官方页 `20-borrowed.png` / `20-withdraw-modal.png` / `20-borrow-modal.png` / `20-repay-modal.png`。

## 对实现的判据

1. **Max Borrow / 有债时 Withdraw MAX 发 `null`**：协议自己算到 HF = 100% 的上限，与官方 MAX 行为一致；客户端算的 exact 值会因 oracle 漂移被拒（`Insufficient collateral`）。
2. **Repay MAX 发 `null`**：协议精确还清含利息，避免 `borrowed + 10^-wei` 的尘埃差。
3. **金额精度 = `weiDecimals`**，客户端提交前截断/拦截，不依赖协议拒单。
4. **`Too many operations` 必须单独映射成可读提示**（「操作过于频繁，请约 1 分钟后再试」），并且不能当作 unknown 去自动回读重试。
5. **`health = "atRisk"`** 在 HF < 1 时出现；官方 UI 不读它，Sigla 同样不读（ADR-0165 Health Factor 只读 `healthFactor`）。
6. Max Borrow 会把 HF 推到 100%（`atRisk`）。这和官方一致；HF ≤ 100% 只是不能再借，清算阈值是 `(1+LTV)/2`（[manual-borrows FAQ](https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/manual-borrows)）。

## 追加：Repay 边界（SIGLA-1004，2026-10-05，testnet）

同账户、同 agent（`sigla-spike`），脚本 `06-repay-short-spot.mjs` / `07-repay-exact-edges.mjs` / `08-repay-min-residual.mjs`，每步间隔 65s。造 Spot 不足：供 1 HYPE → 借 20 USDC → 把 Spot USDC 供进 Earn 只留 8 available（USDC `total 54.965 / hold 46.965`）。三轮结束账户均复原（HYPE 2.666756、无借款，USDC 供给 10.0767，净成本为利息尘埃）。

| 场景 | 请求 | 结果 |
|---|---|---|
| Spot available 8 < 借款 20.00000221，repay `null` | `{"operation":"repay","token":0,"amount":null}` | ✅ `ok`；借款 → `12.00000435`（精确还 8），Spot `54.965 → 46.965`，**`hold` 不动** |
| Spot available 8 < 借款，repay exact == Spot available | `amount: "8.00000000"` | ✅ `ok`；借款 → `12.00000428` |
| Spot available 0，repay exact 0 | `amount: "0.00000000"` | ❌ `Send amount cannot be zero` |
| 手输 `borrowed + 10^-8`（读到 12.00000680，提交 12.00000681） | `amount: "12.00000681"` | ❌ `Borrow/Lend error: Minimum amount supplied is $1`——到账时借款已累计到 `12.00000684`，还完残 3 wei |
| 借 3，repay 2.5（残债 ≈ 0.5） | `amount: "2.5"` | ❌ `Borrow/Lend error: Minimum amount supplied is $1` |
| 借 3，repay 0.5（单笔 < $1，残债 ≈ 2.5） | `amount: "0.5"` | ✅ `ok` |
| borrow 0.5（单笔 < $1） | `amount: "0.5"` | ✅ `ok` |

结论：

1. **`repay null` = `min(债务含息, Spot available)`**，Spot 不足时不被拒，按 Spot available（`total − hold`）还到底。ADR-0165 A2「Spot 不足 `null` 预期被拒」的假设被推翻 ⇒ Addendum A3：MAX 恒发 `null`。exact == Spot available 也被接受，但 `null` 免读→提交间漂移。
2. **操作后该 token 的借款须为 0 或 ≥ $1**（拒单原文措辞是 "supplied"，残债也适用；单笔金额不受 $1 下限约束）。exact 还「全部」几乎必撞此条：提交前利息仍在累计 ⇒ 手输 ≥ Total Borrowed 一律改发 `null`；残债落 (0, $1) 的手输交给协议拒单，映射可读文案（`belowMinimumPosition`）。
3. 未覆盖：`null` 在 Spot available 只够把残债压到 (0, $1) 时的行为（推测被拒或还到 $1 边界，需 Spot 精确造场景）。

## 追加：Portfolio Margin 卖币还款（SIGLA-1003，2026-10-06，testnet）

账户 `0x7FEA…d824` 已为 `userAbstraction = "portfolioMargin"`（`spotClearinghouseState.portfolioMarginEnabled = true`）。

### 造债（`09-pm-borrow-usdt.mjs`）

PM 下手动 `borrowLend borrow` 关闭；[Portfolio margin 文档](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin)：「insufficient balance will automatically borrowed against eligible collateral」。账户无 TZERO（testnet USDT），IOC 买 5 ACDD @ 3.0 on `@1283`（ACDD/TZERO）⇒ 成交，自动借入 15 TZERO。

读模型实测（造债后）：

- `borrowLendUserState.tokenToState[1204].borrow.value = "15.00000039"`，`healthFactor = "10.3475103877"`。
- `spotClearinghouseState` 债务行：`{"coin":"TZERO","total":"-15.00000039","hold":"-155.21266788","spotHold":"-15.00000039","ltv":"0.0","borrowed":"15.0000004"}`——**`total` 为负、`borrowed` 只在有债行出现**；供给行带 `supplied`（如 USDC `supplied = total`）。
- 顶层 `tokenToAvailableAfterMaintenance: [[token, string]]`（按 token index，非 token name），PM 清算价读它。

### 官方 PM Repay 弹窗（bundle `config-*.js` 组件 `r3` + `ice` + `Q8` + `IZ`）

官方 Earn 页 PM 账户点 Repay（页头 / 行内）与 Balances 表 `total < 0` 现货行的 Repay 都开这个弹窗（不走 `borrowLend`）：

- **Debt token**：借款 > 0 的 token；多于 1 个时数量框右侧是下拉。
- **Asset to Sell 候选**：Spot `total > 0` 且与 debt token 存在直接现货对（`sell/debt` ⇒ 卖 base，`isBuy=false`；`debt/sell` ⇒ 买 debt，`isBuy=true`），按 `Available Balance × USDC mark` 降序，默认第一个。
- **Available Balance（`Q8`）**：`a = total − hold`；PM 且卖出行有 `supplied`、debt 行有 `borrowed` 时 `a = max(a, min(borrowed × debtOraclePx / sellOraclePx × 1.02, supplied))`（oracle 取 reserve）。展示按**交易对 base 的 szDecimals** 向下截断（缺省 2）。
- **数量**：滑块百分比 × 借款，或手输（2 位，手输回推百分比 `min(100, x / borrowed × 100)`）。
- **100% 缓冲**：滑块 ≥ 100 且未手输 ⇒ 乘数 `1 + takerFee + maxSlippage`、取整 `ceil`；否则乘数 1、`floor`。
- **下单量（`ice`）**：`isBuy` ⇒ `size = round(amount × k, baseSz)`、`quote = size × mid`；卖出 ⇒ `size = round(amount × k / mid, baseSz)`、`quote = amount`。Estimated Amount to Sell = `isBuy ? quote（2 位）: size（baseSz 位）`。
- **Estimated Fee** = `amount × spotCrossRate × (1 − referralDiscount) × stableMult`（2 位，debt token 计），`stableMult = 0.2` 当交易对 base 存在 `HYPE/base` 市场（稳定币对）否则 1。
- **禁用**：`amount ≤ 0`、无交易对、无候选、`卖出量 > Available Balance`、`quote < 10`、提交中、交易权限未就绪。
- **提交**：`FrontendMarket`、mid + 用户 max slippage、`grouping: "na"`、非 reduce-only；`"Order could not immediately match…"` 改写为 "Slippage is too high. Manually swap here."（链到该现货对 trade 页）。成功后失效 `borrowLendUserState` / reserves 查询。

文案（en-US）：`Repay borrows from your {token} available balance.`（`{token}` = 选中的卖出资产）· `Amount to Repay` · `Asset to Sell` · `Available Balance` · `Estimated Amount to Sell` · `Estimated Fee`。
