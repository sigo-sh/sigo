---
status: accepted
date: 2026-10-05
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# Earn 页对齐 HL 官方：动作资格归内核 + 四处有意偏离

Status: accepted（2026-10-05）；推翻 `contexts/lending/CONTEXT.md` 旧词条「Supply Table Projection」（非 Portfolio Margin 只显示 `ltv = 0` reserve）与「Repay 仅 Portfolio Margin 可用」

## 背景

`/earn` 是 HL Borrow/Lend 的第三方客户端视图。旧实现把「非 Portfolio Margin 账户只显示 `ltv = 0` reserve」当成官方 parity，但同一账户在官方 testnet `/earn` 上能看到全部 reserve，只是逐行置灰；旧实现也没有 Borrow、Earn 页 Repay、Interest / Earn Action History、Liquidation Price。

事实源（2026-10-05 取证，`.scratch/` 外的会话产物已摘要入本 ADR）：

- [Manual borrows FAQ](https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/manual-borrows)：Standard / Unified 账户可手动借贷，Portfolio Margin 下借贷自动完成、手动 borrow 关闭；HYPE / BTC 是抵押、不生息；USDC / USDT 可借、供给生息、不贡献可借额度；Health Factor、清算阈值与清算价公式。
- [Info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)：`borrowLendUserState` / `allBorrowLendReserveStates`。`borrowLend` exchange action 与 `userBorrowLendInterest` 不在官方文档，只在 `@nktkas/hyperliquid` 0.33.1。
- 官方前端 bundle（`BorrowLendPage` chunk）：四动作的 enable 判定、`maxBorrow` / Available to Withdraw 为客户端派生、清算价分段公式 `Z(ltv)`、Portfolio Margin 下 Repay 是「卖出另一现货资产还款」的市价单流程而非 `borrowLend`。

## 决策

1. **功能以官方为准，视觉用 Sigla 设计系统**（ADR-0061 两轴分治）。表格、动作、enable 规则、信息行、tooltip 语义、数值口径照官方；颜色 / 卡片 / 排版走 Sigla token，窄屏用 uikit `Table` 卡片模式。
2. **Earn Action Eligibility 归 `@sigla/lending` domain**：四动作（Supply / Withdraw / Borrow / Repay）在给定账户模式、Spot 余额、Lending 账户状态下的可用性与原因由纯函数统一判定，判定逐条镜像官方 bundle；渲染器不散写 disabled 条件。Supply Table 列全部 reserve，Borrow Table 列 Quote Reserve（`ltv = 0`），资格靠置灰表达而不是隐藏行。
3. **客户端派生值归 `domain/calculators/`**：Available To Borrow、Max Borrow、Available To Withdraw、Liquidation Price（非 PM 用 bundle 的 `Z(ltv)` 分段公式；ltv ≥ 0.5 时与文档 `(1+LTV)/2` 等价，以 bundle 为准——它就是官方 UI 的估算器）。Health Factor 只读协议值，不本地重算。
4. **Earn Interest 读模型归 lending**：Portfolio 的 Interest 视图改为消费它，不再自解码 `userBorrowLendInterest`。Earn Action 读模型由 lending 声明 `userNonFundingLedgerUpdates` channel 只解码 `borrowLend` 变体，走共享 transport（不新开 WS）。
5. **Borrow 在 mainnet 由 `NetworkConfig.isManualBorrowEnabled()` 关闭**，testnet 实签 QA 通过后翻开。
6. **四处有意偏离官方：**
   - **提交金额规范化**：官方 `String(float)` 可能产出 `1e-7`；我们以 BigNumber 按 `weiDecimals` 产出 canonical decimal string（CLAUDE.md 铁律 3）。
   - **0 金额拦截**：官方 `amount` 为 0 时因 falsy 发 `null`（= 全额）；我们拦截非正数，`null` 只在用户点 MAX 时发出。
   - **Health Factor 读不到时显示 `--`**：官方在有借款但 `healthFactor` 为 null 时显示 `0.00%`，我们不伪造数值。
   - **View All 改为 tab 内分页**：官方 Interest / Earn Action History 的 View All 跳独立页面；我们在 tab 内分页（25 行）+ CSV 导出，信息等价、不新增两条路由。

## 考虑过的替代

- **保留按 ltv 过滤 reserve**：与官方实测与文档（Unified 可手动借贷）均冲突。否决。
- **按文档 `(1+LTV)/2` 计算清算价**：与官方 UI 在 ltv < 0.5 时不一致，对拍时会出现「我们和官方数字不同」。否决。
- **Interest 走自写 WS channel**（官方用 WS）：SDK 0.33.1 无此订阅，自写需绕 SDK 发原始订阅；数据按小时产生，REST 轮询等价。否决。
- **复刻 Admin Repay 按钮**：官方内部 admin 专用。否决。

## 后果

- `@sigla/lending` Published Language 大改：`projectSupplyTable` / `canManuallySupply` / `selectLendingRepayEligibility` 被 Earn Tables 投影与 Earn Action Eligibility 替换；新增 Borrow command、calculators、Interest 与 Earn Action 读模型。
- `@sigla/portfolio` 的 Interest 数据源改为 `@sigla/lending`。
- Trade 页 spot 余额区 RepayDialog 改用同一资格判定：非 Portfolio Margin 账户有债即可 borrowLend repay；Portfolio Margin 的「卖币还款」流程另票实现，缺 PM testnet 账号前不上线。
- 四动作统一带 `expiresAfter`（官方 15s）。SIGLA-1022 起改由 shared-kernel `transactionExpiry` 在 client 构造时统一注入，与交易写路径同源，受 Trade settings「Transaction Delay Protection」开关控制（关闭则不带）。
- 签名活路径（Borrow / Repay）web 在 testnet 实签 QA 后才上生产；mobile Earn 借贷屏另票。

## Addendum A1（2026-10-05，SIGLA-997 实现）

- **Portfolio Margin 清算价缺 `availableAfterMaintenance` 时为 unknown**：官方 bundle `Te` 记日志后显示 none；我们与 Health Factor 同理不伪造（unknown 显示 `--`），归入 §6「读不到不伪造」一类偏离。
- **USDC / USDH 按 token 名特判**：Supply/Borrow Table 的 USDH 显隐与「不开放手动供给」、表格数量精度 USDC 固定 2 位，均照官方 bundle 按 token 名判定（bundle 本身即按名比较）；Reserve Role 仍只由 `ltv` 判别，不按 ticker。
- **Trade 页 Portfolio Margin 账户暂不提供 Repay**：官方 PM 的 Repay 是卖币还款市价单，不是 `borrowLend`；SIGLA-1003 落地前 Trade 页只对非 PM 账户开放 `borrowLend` repay（Earn Action Eligibility 的 Repay Route 已区分两条路由）。


## Addendum A2（2026-10-05，SIGLA-1000 实现）

- ~~**Repay MAX 在 Spot 不足时发 exact**~~（已由 Addendum A3 取代）：MAX = `min(borrowed + 10^-weiDecimals, Spot available)`（官方 bundle）。Spot available ≥ `borrowed + 10^-weiDecimals` 时发 `amount: null`（spike：精确还清含利息；多留一个最小单位吸收两次读之间累计的利息）；否则以 Spot available（按 `weiDecimals` 向下截断）的 exact canonical string 提交——`null` 语义是全额还清，Spot 不足时预期被拒（spike 未覆盖此分支，testnet 实测归 SIGLA-1004）。
- **Earn 页 Portfolio Margin 不开 borrowLend Repay**：PM 的 Repay Route 为 `portfolioMarginSell`，SIGLA-1003 落地前 Earn 页头 / 行内 Repay 置灰、`dialogs.repay` 为空（同 Addendum A1 的 Trade 页口径）。
- **网络借款闸进 Earn Action Eligibility**：`manualBorrowEnabled` 作为判定事实由壳注入 `NetworkConfig.isManualBorrowEnabled()`，原因 `manualBorrowDisabled`（Sigla 自有 tooltip，官方无）；Portfolio Margin 原因优先。Borrow 写路径 hook 另行 fail closed。闸只管 Borrow，Supply / Withdraw / Repay 不受约束（已借款用户在 mainnet 仍可还款）。
- **web 单一 Repay 弹窗**：Earn 页与 Trade 页 spot 行共用 `apps/web/src/account/components/lending/RepayDialog`（同一 Repay Amount Model、成功 toast、拒单文案），旧 Trade 页专用弹窗（「Current accrued debt」/ 成功后留窗）删除；成功后两处都关窗 + toast。

## Addendum A3（2026-10-05，SIGLA-1004 实测，取代 A2 第一条）

- **Repay MAX 恒发 `amount: null`**：testnet 实测（`docs/spikes/earn-borrow-lend/06-repay-short-spot.mjs`，FINDINGS「追加：Repay 边界」）——Spot available 8 USDC < 借款 20 USDC 时 `repay null` 返回 `ok`，协议按 Spot available 精确还 8（`hold` 不动），债务 20 → 12。A2「Spot 不足时 `null` 预期被拒、改发 exact」的前提不成立。`null` 语义 = `min(债务含息, Spot available)`，免去读→提交之间 Spot / 利息漂移让 exact 金额被拒（`Insufficient balance or limits exceeded`），且 Spot 充足 / 不足同一条路径。MAX 展示与手输上限仍为 `min(borrowed + 10^-weiDecimals, Spot available)`（官方 bundle），`calculateMaxRepay` 只管展示与校验。
- **手输 ≥ Total Borrowed 也发 `null`**（有意偏离：官方手输照发 exact）：协议要求操作后借款为 0 或 ≥ $1（`Minimum amount supplied is $1`），提交前利息仍在累计，exact 还「全部」会残几 wei 被拒（实测 `12.00000681` vs 到账时 `12.00000684`）。残债落 (0, $1) 的手输不做客户端预校验（需 oracle px 进 Repay capacity，收益小），拒单分类 `belowMinimumPosition` 映射本地化文案。

## Addendum A4（2026-10-06，SIGLA-1003 实现，取代 A1 第三条与 A2 第二条）

- **Portfolio Margin Repay 落地**：Earn 页头 / Borrow Table 行内 / Trade 页 spot 行的 Repay 对 PM 账户开放，路由 `portfolioMarginSell` 打开同一个 web `PortfolioMarginRepayDialog`（官方 bundle `r3`）；非 PM 仍走 borrowLend `RepayDialog`。契约与 testnet 实测见 `docs/spikes/earn-borrow-lend/FINDINGS.md`「Portfolio Margin 卖币还款」。
- **内核落 `@sigla/spot` 而非 `@sigla/lending`**：PM Repay 本质是现货市价单（候选 = 与债务有直接盘的 Spot 正余额、下单走 spot 写仓储 + builder），所需事实（Spot 余额行的 `borrowed` / `supplied`、reserve oracle、USDC mark、mid）都已在 spot 读侧；放 lending 会让 lending 反向依赖 spot 写路径。lending 只保留 Repay Route 判定；与 Stablecoin Swap（SIGLA-1013）同构。
- **有意偏离**：本单适用费率 = HL taker × stable 折扣 **+ 卖侧 builder fee**（官方无 builder），100% 缓冲 `1 + fee + maxSlippage` 与 Estimated Fee 同口径计入，避免全额还款因 builder 费残债。保护限价复用现货市价单的 `resolveSpotMarketPrice`（卖侧滑点封顶与下单票一致）。
- **PM 清算价接线**：`spotClearinghouseState` / WS `spotState` 顶层 `tokenToAvailableAfterMaintenance` 按 token index 并进 `SpotBalance.availableAfterMaintenance`，Earn Tables 直接消费（A1 第一条的 unknown 只剩真正缺字段的情形）。

## Addendum A5（2026-10-11，SIGLA-1398 包 I，取代 A3 中「Borrow MAX 发 `null`」一条）

Borrow 不再有 `max` 档：点 MAX 只回填展示的量化额度（`weiDecimals` 向下截断），提交的永远是输入框里的显式 canonical string。`null` 对 borrow = HL 按执行时上限借满（spike：借后 `healthFactor = 0.9999999704`），实际额度与界面所见可能不同；显式额度让「所见即所发」。代价：oracle 漂移让上限缩到展示值以下时，用户先在本地校验处看到「Insufficient Funds」，或被协议以 `Insufficient collateral for operation` 拒绝（fail-safe，不会多借）。展示口径不变（官方同为 `Available To Borrow ÷ oraclePx`）；未加额外 health 安全边际——官方 MAX 也是借满，偏离官方的边际值需大佬另定。Repay / Withdraw 的 `null` 语义不动。SIGLA-1007 翻 mainnet 闸的前置之一。

