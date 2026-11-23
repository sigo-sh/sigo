# Lending / Borrow-Lend

Hyperliquid Borrow/Lend 的唯一业务 context（`@sigla/lending`）。协议事实以 [Info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) 与 [Portfolio Margin](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin) 为准。

## Language

**LendingReserve**：
`allBorrowLendReserveStates` 的 token-indexed 公共 reserve。身份只用 numeric token index；`supplyYearlyRate / borrowYearlyRate / oraclePx / ltv / totalSupplied / totalBorrowed` 在 ACL 边界校验后全程为 BigNumber，Reserve Role 在构造时由 `ltv` 判定。它保留协议返回的完整 reserve 集合，不承载页面筛选。
_Avoid_: ticker 作 identity、非法值降为零、在 UI 重解码协议字符串

**LendingAccountPosition / LendingAccountState**：
`borrowLendUserState.tokenToState` 的账户读投影，保留同一 token 下 supply/borrow 的 basis 与 value。query 未完成/失败是 unknown；成功响应缺 token 才由 `positionFor(token)` 投影为 known zero。
_Avoid_: 换地址时保留旧值、失败当零、把 basis/value 合成一个模糊 balance

**Reserve Role**：
由 reserve `ltv` 判别的两类角色。**Collateral Reserve**（`ltv > 0`，如 HYPE/BTC）只能作抵押供给、贡献可借额度、不生息；**Quote Reserve**（`ltv = 0`，如 USDC/USDT）可被借出、供给生息、不贡献可借额度。官方依据见 [Manual borrows FAQ](https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/manual-borrows)。
_Avoid_: 「borrow-only reserve」（Quote Reserve 也可供给）、按 ticker 硬编码角色

**Earn Tables**：
Earn 页的两张读投影：**Supply Table** 列出全部 reserve（不按账户模式过滤），**Borrow Table** 只列 Quote Reserve；USDH 只在该表持仓 > 0 时出现（官方 bundle 特判）。资格不靠隐藏行表达，而由每行的 Earn Action Eligibility 决定动作可用性。默认 Asset 升序；排序比较 BigNumber 原值，unknown 无论方向恒在末尾，Liquidation Price 的 none 与 Collateral Reserve 的 N/A 利息按 0 参与排序（同官方）。Portfolio Margin 下两表都隐藏利息列。
_Avoid_: 按账户模式隐藏 reserve、按本地化字符串排序

**Earn Tables State**：
Earn 表格的 loading / ready / error 三态投影（`projectEarnTablesState`，经 headless 读模型 `useEarnTablesModel` 交给两壳，壳只传 Spot 两份读态）：reserves 未到、spot metadata 加载中或已登录但账户模式未到为 loading；reserves / metadata / 账户模式任一查询失败，或 metadata 缺失等可诊断的数据不完整为 error（后者带诊断，不抛到渲染层）。Spot 余额 loading/error 按 unknown 进投影，不阻塞表格。查询失败而投影仍成功时页头与弹窗照常拿到 tables。

**Earn Action Session**：
一次打开的动作弹窗 / sheet `{ kind, token, address }`。`kind` ∈ supply / withdraw / borrow / repay / portfolioMarginRepay，Repay 按账户模式分派（PM 走卖币还款）。各动作候选 token 由 Earn Tables 投影给出（PM 卖币还款候选 = 有借款的 Borrow Table 行）；页头默认 Supply 取 USDC、默认 Borrow 取协议序首个 Quote Reserve。发起地址 ≠ 当前地址或 token 已不在候选里，会话即失效，壳关掉陈旧弹窗。
_Avoid_: 换号后沿用旧会话、壳内各自重写候选过滤

**Earn Action Eligibility**：
Supply / Withdraw / Borrow / Repay 四动作在给定账户模式、Spot 余额与 Lending 账户状态下是否可用及不可用原因的判定。Manual borrow 只在非 Portfolio Margin 账户可用；Portfolio Margin 下借贷由协议自动完成，手动 Supply / Withdraw 关闭，Repay 不关闭但改走「卖币还款」路由（**Repay Route**：`borrowLend` | `portfolioMarginSell`）。「未就绪」= 账户模式或 Lending 账户状态 unknown，一律 fail closed；Portfolio Margin 原因优先于未就绪（同官方 tooltip 序）。USDH 不开放手动供给；行内 Supply 另要求该 token Spot available > 0，行内 Withdraw 要求该 token `supply.value` > 0；Borrow 要求存在 Collateral Reserve 供给（行内与页头同判定），且受网络级借款闸 `NetworkConfig.isManualBorrowEnabled()` 约束（关闭时原因 `manualBorrowDisabled`，Portfolio Margin 原因优先）。
判定逐条镜像官方 bundle，见 [ADR-0165](../../docs/adr/0165-earn-parity-eligibility-kernel-and-deliberate-deviations.md)。
禁用原因里只有官方 tooltip 有说明的几条（加 Sigla 网络闸）是 **Earn Action Disabled Reason**，需向用户解释；其余只置灰。原因码由本 context 裁定，原因码 → 文案留各壳 i18n。
_Avoid_: 在渲染器里散写 disabled 条件、在壳里各自判定哪些原因要解释

**LendingTokenMetadata**：
壳从 `@sigla/spot` Published Language 取得的 token index / current name / `szDecimals` / `weiDecimals`，再传给 Lending projection。缺 metadata 是可诊断的数据不完整，不能显示裸 index 或猜 ticker。表格数量按 `szDecimals`（USDC 固定 2 位）向下截断展示；弹窗 MAX、输入与提交精度按 `weiDecimals`。数量展示（向下截断 + 数字格式偏好分隔符）由本 context 的展示行 / 表单投影算好、经 `/shell` 交给两壳（`earnSupplyDisplayRows` / `earnBorrowDisplayRows` / `lending*FormOf` 等，ADR-0323 §5），截断原语为 shared-kernel `formatTruncatedAmount`。

**Available To Borrow**：
账户剩余借款能力（USD）：`max(0, Σ supply.value × oraclePx × ltv − Σ borrow.value × oraclePx)`；某 Quote Reserve 的 Max Borrow = 它 ÷ 该 reserve `oraclePx`。客户端派生，不是协议字段。
_Avoid_: 「maxBorrow」当 wire 字段、用 Health Factor 反推

**Available To Withdraw**：
某 reserve 当前可取回的供给量：Quote Reserve 为全部 `supply.value`；Collateral Reserve 为 `min(supply.value, Available To Borrow ÷ (oraclePx × ltv))`——抵押被借款锁住的部分不可取。

**Health Factor**：
`borrowLendUserState.healthFactor`（比率）× 100 的百分比，展示封顶 1000%；USD 总借款为 0 时无意义、协议值 null 时读不到，两者都是 unknown（显示 `--`）。低于 100% 不能再借，但本身不触发清算。只读协议值，不本地重算。
_Avoid_: 把 `health` 枚举当 Health Factor、本地按公式重算替代协议值

**Liquidation Price**：
单个 Collateral Reserve 在其他价格不变时触发清算的 oracle 价；不可达（无供给、Quote Reserve、无借款、其他抵押已覆盖、自借吃光抵押、已高于当前 oracle）时为 none，与 unknown（账户未知、持仓缺 reserve、PM 缺 `availableAfterMaintenance`）区分。非 Portfolio Margin 用 bundle 的清算阈值系数 `Z(ltv)`（ltv ≥ 0.5 为 `(1+ltv)/2`，否则 `2·ltv/(ltv+1)`）解 `Σ borrow·px = Σ supply·px·Z(ltv)`；Portfolio Margin 为 `oraclePx × (1 − availableAfterMaintenance / spotTotal)`。

**Earn Interest**：
`userBorrowLendInterest` 的逐时段利息记录（近期逐小时、较早由协议按日聚合；读全量历史，新→旧）：每条为某 token（L1 名）的 Paid（借款付息，= −borrow）与 Earned（供给收息，= supply）。展示精度按 token `weiDecimals`（查不到回落 8），0 显示 `--`；CSV 导出 paid 列为原始 borrow（Interest 与 Earn Action History 两份 CSV 构建由 `useEarnInterestHistory` / `useEarnActionHistory` 给出，落地下载 / 分享归壳）。Portfolio 的 Interest 视图消费同一读模型。表格里的 **Your Interest Earned / Owed** 是累计值 `value − basis`；Collateral Reserve 不生息，显示 N/A。

**Earn Action**：
账本 `userNonFundingLedgerUpdates` 中 `borrowLend` 变体的一条记录（supply / withdraw / borrow / repay）。Supply/Repay 资金从 Trading Account 进 Earn（Account Value Change = −amount），Borrow/Withdraw 反向（+amount）。读模型 = REST 自 `startTime: 0` 翻页全量作首屏 + 账本 WS 增量按 `time-hash-token-operation` 去重并入（与 funds 账本订阅同 key，共用一条底层订阅，不新开 WS）。现货侧位置在 Unified / Portfolio Margin 账户叫 Trading Account，其余叫 Spot（账户模式未知时不出行）。
_Avoid_: 把 `interestAmount` 计入 Account Value Change、只靠 WS 首帧快照当全量（transport 不向后到的订阅者重放快照）

**LendingActionIntent**：
表格入口按 token index 表达 `{ kind: "supply" | "withdraw", token }`；ticker 只用于展示，不是协议身份。Supply command 进一步区分 `{ kind: "exact", amount: <canonical decimal string> } | { kind: "full" }`：手输值（即使等于当前 MAX）是 exact，点击 MAX 才是 full，并由 SDK 映射为 `amount: null`。
_Avoid_: ticker 作 command identity、把 MAX 展示字符串冒充 full intent、JS `number` 中转或静默舍入

**Supply Amount Model**：
React-free BigNumber model 以 Spot 当前 `available = total − hold` 与 token `weiDecimals` 校验 exact/full。余额 loading/error/missing 是 unknown，不降为零；Confirm 重新消费最新余额，拒绝 stale exact、空值、非法/非有限值、零/负数、超余额与超精度。
_Avoid_: modal-open 快照当权威余额、用 total/supply.value/rounded display 作 MAX、组件内裸算金融值

**Borrow/Lend Command**：
Supply / Withdraw / Borrow / Repay 的唯一协议写路径为 `LendingCommandRepository.borrowLend(command)`；该 module 独占 `ExchangeClient.borrowLend` payload、expiry（四动作统一 `expiresAfter` = now + 15s）与 HL 拒单原文（转抛 `L1ActionError("rejected", 原句)`），并报出本次签名者 `signerAddress()`。Borrow 写路径在网络借款闸关闭时 fail closed（不构造 command repository）。提交与分类在 `application/lendingWriteReceipt.ts`（ADR-0311）：经 account `runTrackedWrite`（离线 / 写口未就绪 ⇒ `notSent`；抛错经 kernel `classifyL1ActionFailure` 三分），结果是 **Earn 写回执** `LendingWriteReceipt = TradingWriteReceipt<LendingFeedbackCode>`——受理 `lending.supplied|withdrawn|borrowed|repaid`（`accepted ⇒ filled`）、`lending.rejected`、`lending.unconfirmed`、`submission.*`、授权类 `builder.unapproved` / `agent.invalid`（带 effect）。请求发出过（accepted / unknown）就在提交路径里 await 权威回读（当前地址的 Lending user state、all reserves + 壳注入的 Spot balances refresh）；受理而回读失败 ⇒ `lending.refreshFailed`（仍 accepted，tone warning），并按账户记入 context 级挡板 store（`headless/stores/useLendingRefreshGates`，四动作与各弹窗会话共享，关面重开仍在），挡住新提交直到某次权威回读（`retryRefresh()` 或别的回读）成功。保留 await 而非后台回读：Earn 的 max / 额度只来自这次 info 回读、没有推送收敛（ADR-0311 §6 修订）。回执 unknown ⇒ 工厂锁成 `awaitingConfirmation`（编辑不解，`release()` 即关面重开才解）；in-flight 复用连点不重发。headless mutation 从 Account Published Language 取得当前 `TradingSigner`（agent wallet + shared monotonic nonce），不手写签名/fetch/vaultAddress/isFrontend。reject 保留 intent，transport unknown 不伪成功、不自动重试。壳只做 code → 文案（`Record<LendingFeedbackCode, …>` 穷尽）与按 `writeReceiptDisposition` 关 / 留面。
_Avoid_: optimistic 改 supply value/basis、无 idempotency key 自动重试、把 expiry 策略藏进 web renderer

**Withdraw Amount Model**：
React-free BigNumber model 以该 reserve 当前 **Available To Withdraw** 为 MAX、token `weiDecimals` 为精度校验 partial/full。手输值（即使等于当前 MAX）是 partial canonical decimal string；只有点击 MAX 才是 full，映射为 SDK `amount: null`（协议在有债时取到上限，spike 实测）。账户状态 unknown 不降为零；拒绝 stale partial、空值、非法/非有限值、零/负数、超 Available To Withdraw（即使未超总供给）与超精度。
_Avoid_: 用 Spot 可用余额或总 `supply.value` 作 MAX、组件内 `number` 算术、客户端按比例推算回显 basis

**Earn Dialog Options**：
Earn Tables 投影附带的弹窗下拉。**Borrow 弹窗**列 Borrow Table 的 Quote Reserve（协议顺序），每项带 Max Borrow；**Repay 弹窗**列有借款的 reserve（协议顺序；Portfolio Margin 下为空，卖币还款归 `@sigla/spot` 的 Portfolio Margin Repay），每项带 Total Borrowed 与 Repay Amount Model 的 capacity——Trade 页 spot 行经 `lendingRepayEntryView` 用同一 `projectRepayDialogOption` 投影单 token 选项，两处口径一致。**Supply 弹窗**排除 USDH，按 Reserve Role 分两组——Quote（"Supply to Earn"）在前、Collateral（"Supply to Borrow"）在后，组内保持协议顺序，每项带该 token Spot available（`total − hold`，余额未就绪为 unknown）；弹窗标题随选中项 Role 切换。**Withdraw 弹窗**列全部 reserve（协议顺序），每项带 Total Supplied 与 Available To Withdraw。照官方 bundle（`xe`），与 Supply Table 的行集合/排序无关。
_Avoid_: 复用表格行（排序与 USDH 显隐规则不同）、在渲染器里重排或筛选

**Borrow/Lend Reject Reason**：
`borrowLend` 拒单原文的分类（`tooManyOperations` / `insufficientCollateral` / `insufficientBalance` / `invalidDecimals` / `other`），原文不在官方文档、以 spike 实测为准。分类在 context 内完成、随回执 `params.rejectReason` 交给壳；壳把已知原因映射成本地化文案，`other` 透出 HL 原文。

**Borrow Amount Model**：
React-free BigNumber model 以该 Quote Reserve 的 Max Borrow 为上限校验 partial/max。Borrow **只有显式额度**（SIGLA-1398 包 I，取代此前「点 MAX 发 `amount: null`」）：点 MAX 只把输入框回填成展示的量化额度（按 `weiDecimals` 向下截断），提交的永远是输入框里的 partial canonical decimal string；超过实时 Max Borrow ⇒ 校验拒绝（oracle 漂移让上限缩小时用户看到「余额不足」，不被静默改额）。原因：`null` = 协议按**执行时**上限借满，借后 health ≈ 0.99999 且实际成交额与界面所见可能不一致。展示口径仍同官方（`Available To Borrow ÷ oraclePx`，spike 表 37.40709943 USDC）。Repay / Withdraw 的 `null` 语义不动。Max Borrow unknown 不降为零。
_Avoid_: MAX 发客户端算出的 exact Max Borrow、组件内裸算金额

**Repay Amount Model**：
React-free BigNumber model，非 Portfolio Margin 账户以 `min(borrow.value + 10^-weiDecimals, Spot available)` 为 MAX 校验 partial/max；手输值是 partial canonical decimal string，但 ≥ `borrow.value` 时也归 `max`（exact 会因提交前利息累计留下 < $1 残债被拒——协议要求操作后供给 / 借款为 0 或 ≥ $1）。点击 MAX 恒为 `max`（协议 `amount: null` 还 `min(债务含息, Spot available)`：Spot 充足精确还清，Spot 不足按 Spot available 还到底、不被拒——SIGLA-1004 实测，ADR-0165 Addendum A3）。借款或 Spot 余额读不到是 unknown，不当零。Portfolio Margin 账户的 Repay 是「卖出另一现货资产还款」，不走 Borrow/Lend Command。Earn 页与 Trade 页共用同一 model 与同一 web Repay 弹窗。
_Avoid_: Max 发送 rounded debt、手输还清全部时发 exact、组件内裸算金额、只对 Portfolio Margin 开放 borrowLend repay

## Relationships

- `lending → shared-kernel`：复用 Address 与壳注入的 HL Info client。
- `lending → account`：消费 Account 发布的 `useTradingSigner` 与 `TradingWriteAction` 折叠契约；Supply / Withdraw / Borrow / Repay 的门、动作可用性与 pending 由 `useLendingWriteActions` 统一折叠成同一 `LendingActionFactory` 形状，不读取或复制 Account internals。
- `apps/* → lending + spot + account`：壳组合 Lending read/write model、Spot token metadata/available balance 与 Account abstraction；写入口只消费 Lending 发布的成品 action，跨 context refresh 由壳注入 callback。
- `lending → portfolio`：Portfolio 作为 Conformist 只消费 Lending Published Language；不得重解码 Borrow/Lend DTO。Portfolio 的 [Earn Balance](../portfolio/CONTEXT.md)（Total Equity 加数）= 全部供给头寸的 USD 汇总，与本 context 的 LendingAccountState 同源（当前由 `@sigla/spot` 的 Spot Earn Summary 迁移遗留路径给出）。
- `spot → lending` 不存在：Spot 不发布 Repay command 或独立债务投影；Trade 壳分别消费 Lending Repay 与 Spot balances。
