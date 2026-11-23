# Vaults

金库 context(`@sigla/vaults`)：把 USDC 资本委托给交易策略。与 [Staking](../staking/CONTEXT.md) 语言 disjoint,刻意不并(UI 可共用 Earn Tab 组合二者)。见 [CONTEXT-MAP](../../CONTEXT-MAP.md)。

> glossary 待 grill/落地时扩充。以下为本次架构会话已确立的种子术语。

## Language

**Vault（金库）**:
存款人把 USDC 委托给 vault leader 跑的交易策略,按份额分 PnL。语言:vault leader / 份额(share)/ APR / 回撤 / 锁定期 / depositor。读模型:vault 详情 / 权益 / 自己的份额。
_Avoid_: 与 staking 混用「质押」语言、把 vault 份额当 HYPE 质押

**vaultTransfer**:
本 context 的核心写 action(存入/赎回金库,`{ vaultAddress, isDeposit, usd }`)。这是 L1 action，经 Account context 的 `TradingSigner.agentWallet` 签名，nonce 使用 signer 单调源，`expiresAfter` 使用 kernel 的交易延迟保护；读模型仍查询 master 账户地址。协议字段见 [HL vaultTransfer 文档](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#deposit-or-withdraw-from-a-vault)。⚠️ 此处的 `vaultAddress` 是**目标金库地址**(用户选存进哪个 vault),是必传业务参数——**不要**与 D1 单账户不变量里「禁止传 vaultAddress」混淆:后者指的是 order/exchange action 里「以某 vault 身份代签」,两者同名异义。
_Avoid_: 与 `tokenDelegate`(staking)混淆、把目标金库地址误当作 D1 禁止的「签名身份 vaultAddress」而不传

**Vault Transfer Amount（金库存取金额）**:
Web / 原生存取输入、MAX 与提交校验共用包根 `VAULT_TRANSFER_INPUT_DECIMALS` 两位口径。键入期超位整次拒绝，MAX floor 两位；领域校验与整数单位转换拒绝指数、空白、符号、千分位及超位字符串，不截尾后签另一金额。可解析的 `.5` / `12.` / 前导零十进制沿既有契约。协议 `usd` 仍按六位整数单位编码，两位是官方 UI 与本仓 MAX 的输入口径（SIGLA-1338）。
_Avoid_: 把协议六位单位当作 UI 输入精度、显示 `1e3` 却签成 1000

**Vault Deposit Minimum（金库最低存入额）**:
`vaultDepositMinimumUsd` 取详情 `portfolio` 的 day `accountValueHistory` 最后点：严格超过100,000,000 USDC时为10，否则（包括无day数据）为5。Deposit validator接入该最低额，低于时inline提示并禁止签名，等于时放行；Withdraw不设最低额。分档镜像当前官方前端，存款人协议文档未声明此下界（SIGLA-1337）。
_Avoid_: 用 stats-data TVL 分档、固定写5、给leader豁免、把创建vault的100USDC初始入金混入此规则

**Vault Available Balance（金库可用余额）**:
账户原始可转入容量消费 Perps 发布的 `AccountSummary.maxTransferableToVaultForMode`，不用交易可用额。`quantizeVaultDepositAvailableBalance` floor 六位后，Deposit 的 Available / MAX 再 floor 两位展示与回填；`quantizeVaultCreationAvailableBalance` 直接 floor 两位供创建余额展示与资金校验。两者保留 null，mode / 必要余额字段未知时占位并禁用 MAX / 提交。取整镜像 2026-10 官方 VaultWithdrawModal / TradeAsVaultModal 前端，协议文档不规定 UI 的两位口径（SIGLA-1336）。
_Avoid_: 壳内计算 total − hold、把未知容量伪造成 0、向上取整可提交余额

**Vault Creation（金库创建）**:
包根 `VaultCreationIntent` / `assessVaultCreationText` / `useCreateVault`：name 3–50、description 10–250，按 trim 后的 UTF-16 length 校验并提交；允许超打，UI 即时报错。initial deposit 至少100 USDC，精确编码为六位整数，拒绝不可精确表示的金额或 SDK 不安全整数；创建费10,000 USDC与账户容量校验沿既有 funding 读模型。当前官方 testnet 前端直接用 agentWallet 签 createVault，本实现沿 TradingSigner 单调 nonce、expiry 与旧身份守卫，成功返回新 vault Address，壳关闭、刷新 vault 读并跳详情。
_引证_: [leader 文档](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/vaults/for-vault-leaders-legacy)（100/10k/5%）+ 当前[官方创建 chunk](https://app.hyperliquid-testnet.xyz/assets/TradeAsVaultModal-Cqq5oRKO.js)（agentWallet 与文本口径）。官方另带 maxUsdcFee，本仓 SDK 0.33.1 未声明；保持公开 SDK 参数，真实 testnet 兼容回包另验（SIGLA-1339）。
_Avoid_: 把旧 master 签名假设当当前官方创建路径、在 UI 用 Number 乘1e6、失败后清表单或把创建成功后的回读失败误作重新扣费的理由

**Vault Depositor Equity（金库存款人权益）**:
某用户在某个 vault 中的 USDC 计价权益,可带锁定期/可赎回时间;它是 vault 份额价值,不是钱包余额。
_Avoid_: 可用余额、立即可提现余额、spot USDC 余额

**Vault Discovery Preferences（金库列表偏好）**:
排序只持久 `{key,direction}`，过滤项持久为固定 `leading,deposited,others,closed` 顺序；两壳沿同一同步 KV 注入和会话 fallback，非法整值回默认，合法空过滤保留。搜索、页码和每页条数不持久，快照范围沿原独立偏好契约。列表先按原始 `yourDepositUsd > 0` 分组（含显示为 $0.00 的 dust），再按列和方向排序；Leading / Closed 的正权益仍在前组，组内原 tie 规则不变。此分组镜像当前[官方 VaultMainPage](https://app.hyperliquid-testnet.xyz/assets/VaultMainPage-CQ_Xc7Qn.js)的实际 Te → Table / 移动列表调用，而非协议承诺（SIGLA-1298）。列表 Leader 复用 `formatVaultDepositor` 的 ASCII `...`，与当前 master 相同的地址显示本地化 You；详情与全站地址 formatter 不受影响。
_Avoid_: 按已格式化的 $0.00 分组、因降序反转正权益优先级、以过滤类别代替本人身份、持久化搜索或分页

**Vault Account State（金库账户状态）**:
某个 vault 的交易账户读视图,用于透明展示该 vault 的余额、持仓、挂单、成交/资金费等运行状态;对 Parent Vault 是其自身 + 全部 Component Vault 的合并视图(余额求和、持仓按币种轧差、流水按时间合并)。存款人只能读取,不能因此获得以该 vault 身份交易的权限。
合并口径（Entry 按 `|szi|` 加权、Margin = 仓位价值 / 杠杆、强平价 `N/A`、Available = Total − ΣMargin）见 [ADR-0163](../../docs/adr/0163-vault-account-state-aggregates-component-vaults.md)；普通 vault（只观察自身）即 HL 快照原样。
_Avoid_: 用户账户状态、存款人仓位、可操作交易账户、只看 parent 地址的单地址视图

**Parent Vault（母金库）**:
自身不直接持仓、把资金分派给若干 Component Vault 跑策略的 vault(如 HLP);存款人只与 Parent Vault 交互。
_Avoid_: protocol vault(那是展示分类,不是结构关系)

**Component Vault（子策略金库）**:
隶属某个 Parent Vault、承载其实际仓位的子 vault;不单独出现在 vault 列表,其状态只作为 Parent Vault 的 Vault Account State 的组成部分出现。
_Avoid_: child vault、sub-account、strategy account

**Vault Detail Relationship（金库详情关系）**:
`VaultDetail.relationship` 显式发布 normal / parent / child；child 的 `parentVaultAddress` 取合法 leader 地址，不反查 discovery。详情 `tvlUsd` 固定取 vaultDetails allTime account value 末点，空、负值或非有限值保持 null，真实零保留；列表 stats-data 继续供 symbol / ageDays / snapshot / yourDeposit。两壳 child 头部 APR 为 `-`、隐藏 User Vault 标签并提供 parent 入口，`kind` 的锁期与写权限语义不变（SIGLA-1303）。官方文档见 [vaultDetails](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-details-for-a-vault)，当前官方 bundle 与公共 wire 取证见 SIGLA-1303 FINDINGS。
_Avoid_: 因列表过滤 child 而丢失详情 TVL、把显示关系当作入金权限、未知 TVL 伪造零

**Vault Detail Performance（金库详情表现）**：
`projectVaultPerformance` 对当前 `VaultPortfolioRange` 出区间首尾 PNL 差、成交额与 kernel running-peak 回撤；缺档 / 空序列保持无值。`projectVaultPersonalPerformance` 用 follower 的 all-time / unrealized PNL，以及同 vault 区间从 `vaultEntryTime` 开始的回撤；无 follower 返回 null。入场边界按当前官方 `gce`，保留原 PNL 下标与 account value 的对应，不按时间戳重配。Web 的 About / Vault Performance / Your Performance 只切信息卡，图表恒取 vault；原生个人曲线消费不变。公式见 [HL Max Drawdown](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/miscellaneous-ui#max-drawdown)，bundle 证据与偏差见 SIGLA-1301 FINDINGS。
_Avoid_: 在 JSX 算回撤、拿个人重建曲线冒充官方个人回撤、无 follower 时伪造个人零值、把已是百分数的 aprPct 再乘100

**Vault Hero Chart Tone（金库曲线色调）**：
`projectVaultHeroChart.chartTone` 恒与所选区间 `pnlTone` 同源；无 PNL 为 neutral，不因切 Account Value 或 vault APR 改变。Web 用中性阶梯线，原生仍消费这个语义字段，视觉不变。
_Avoid_: 用 APR 决定历史曲线涨跌色、同一平线因切指标而换色
