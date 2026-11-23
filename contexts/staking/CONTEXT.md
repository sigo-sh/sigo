# Staking

质押 context(`@sigla/staking`)：把 HYPE 委托给验证人做网络安全(DPoS)。与 [Vaults](../vaults/CONTEXT.md) 语言 disjoint,刻意不并。见 [CONTEXT-MAP](../../CONTEXT-MAP.md)、[ADR-0107](../../docs/adr/0107-staking-standalone-surface-and-master-signed-writes.md)。

> 本 glossary 的协议事实来自 HL 官方 doc + 官方 `/staking` 页 bundle 反混淆（`StakingPage` / `StakeTokensModal` / `provideDelegations` 三个 chunk）。凡官方 doc 未写明、由 bundle 钉死的，逐条标注「官方实现」。

## Language

**Staking（HYPE 质押）**:
把 HYPE 委托给 validator 做网络安全(DPoS)。语言:validator / 委托(delegation)/ 解绑期(unbonding)/ rewards / fee discount / HYPE 代币经济。与 vault「USDC 资本配置」是两个子域。
_Avoid_: 与 Vaults 混用「金库/份额」语言、把 HYPE 质押当 USDC 存款

**三个 HYPE 余额桶（层层嵌套,绝不互相顶替）**:
① **spot 钱包 HYPE**——普通现货余额,可交易可转出;② **staking 账户 HYPE**——已进质押账户但**未委托**(`undelegated`),不赚 reward;③ **已委托 HYPE**(`delegated`)——委托给某 validator,真正赚 reward。
①→② 走 `cDeposit`,即时;②→① 走 `cWithdraw`,进 **7 天提取队列**;②↔③ 走 `tokenDelegate`。
_Avoid_: 把 spot 钱包余额当已质押量;把 `undelegated` 当「可提取到 spot 的全部」而忽略 `delegated` 要先解委托

**StakingSummary（delegatorSummary 投影）**:
用户质押概览 `{ delegated / undelegated / totalPendingWithdrawal / nPendingWithdrawals }`。"Your Stake" 头部口径 = **`delegated`**。三段数量合计是 portfolio [[Staking Equity]] 的输入（ADR-0170）：跨 context 汇总走窄读 `useStakingSummary`（只拉 delegatorSummary，key 在 `["staking","overview"]` 前缀下随写后回读一起失效），不拉整份 `useStakingOverview`。
_引证_: [info-endpoint#query-a-users-staking-summary](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)

**Total Staked（全网,无 endpoint）**:
全网质押总量 = **`Σ validatorSummaries[].stake ÷ 1e8` 客户端自算**。HL 不提供该聚合 endpoint。
_引证_: 官方实现（`StakingPage` chunk）

**Validator（validatorSummaries 投影）**:
读模型投影 `{ address / signer / name / description / stake / commissionPct / isActive / isJailed / unjailableAfter / nRecentBlocks }` + 按 **StatsBucket** 取的 `uptimePct` / `aprPct`。
_引证_: validatorSummaries(SDK `@nktkas/hyperliquid` info)

**Validator 三档状态（协议字段名 ≠ 用户可见文案）**:
`isActive` / `isJailed` 两个布尔组合出三档,官方文案逐字是 **Active**(`isActive && !isJailed`)/ **Inactive**(`!isActive`,不看 jailed)/ **Offline**(`isActive && isJailed`)。判别顺序先 `isActive` 后 `isJailed`。排序权重同序:Active 0 < Inactive 1 < Offline 2。
_Avoid_: 把协议里的 `jailed` 直接印成用户文案「Jailed」;先判 `isJailed` 再判 `isActive`(会把 153 个 inactive+jailed 行印成 Offline)
_引证_: 官方实现（2026-09-06 于 `app.hyperliquid-testnet.xyz/staking` 全表 250 行三档逐行对齐）

**验证人表出厂默认序 = status 升序,档内 stake 升序**:
默认既不是「总质押降序」也不是 wire 序,而是 `statusRank asc` + **恒升序的 stake 二级键**(该二级键不跟随主键方向翻转)。列头首次点击一律 **asc**,再点才翻 desc。
_Avoid_: 拿 Stake 弹窗下拉的 `amount desc` 当表格默认序(两个控件不同源);默认「点新列从 desc 起」的通用表格手感
_引证_: 官方实现（2026-09-06 实测:该站 localStorage/sessionStorage 无排序键、改序刷新即回落,故为出厂默认而非用户偏好）

**StatsBucket（统计窗口）**:
`validatorSummaries[].stats` 是 `[bucket, { uptimeFraction, predictedApr, nSamples }]` 元组表,bucket ∈ `day | week | month | allTime`。UI 三档 `24h / 7D / 30D` 逐字对应 `day / week / month`,**默认 `week`**。
_引证_: 官方实现（`StakingValidatorTable`,默认 state `week`）

**样本齐位（sample parity）——`N/A` 的真实判据**:
某 validator 在当前 bucket 的 `uptimePct` / `aprPct` 显示 `N/A`,**不是因为缺数据**,而是它的 `nSamples` **不等于同 bucket 下全体 validator 的 `max(nSamples)`**——即该 validator 上线时间不足以与同侪对拍,数字无可比性。这是**跨行派生**,归 application 层,不许在 UI 逐行判。
_Avoid_: 把 `N/A` 当 null 数据兜底;在组件里按 `nSamples > 0` 之类自造判据
_引证_: 官方实现（`mq(validators, delegations, bucket)`）

**Delegation（delegations 投影）**:
用户对单个 validator 的委托 `{ validator / amountHype / lockedUntilMs }`。`lockedUntilMs` = 该委托 **1 天 undelegate 锁定**到期时间;未到期则该 validator 不可解委托。
_引证_: [info-endpoint#query-a-users-staking-delegations](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)

**StakingAction（delegatorHistory 投影）**:
质押动作流水,`delta` 三态联合 → 动作名:`cDeposit` → **deposit**;`delegate` → 按 `isUndelegate` 分 **undelegate** / **delegate**;`withdrawal` → **withdrawal**。
_引证_: 官方实现（`pq(entry)`）

**PendingWithdrawal（未完成的提取,按金额配对推出)**:
`withdrawal` 流水带 `phase ∈ initiated | finalized`。**同一金额**的 initiated 与 finalized 按时间序 FIFO 配对,**未被配对掉的 initiated** 才是仍在 7 天队列中的那几笔;其倒计时 = `completionMillis − now`。
_Avoid_: 把 `nPendingWithdrawals` 当能定位到具体哪几笔——它只给个数,定位必须靠配对
_引证_: 官方实现（`fq(history)`）

**rewards（auto-compound,无待领）**:
质押 reward **自动 redelegate 复利**(每分钟累积、每天分发),**没有"待领余额"概念**。`delegatorRewards` 的 `source ∈ commission | delegation`——`commission` 是 validator 自己的抽成,展示用户收益时要过滤掉。
_引证_: [staking](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/staking)

**APR**:
协议级 APR ∝ 1/√(总质押 HYPE)。per-validator 用当前 bucket 的 `predictedApr`。⚠️ `predictedApr` 已是 **net** —— 官方 i18n catalog 的 `apr.explanation` 逐字给出定义 `全局 APR（零 commission 零 downtime 假设）× (1 − commission) × 窗口内 uptime`,故**原样展示**,展示时**不得**再乘 `(1 − commission)`,commission 另列。
_Avoid_: 以「gross/net 未明」为由自行折算;把 commission 列当成还没扣掉的提示
_引证_: 官方实现（`apr.explanation` i18n 条目）+ [staking](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/staking)

**unbonding / withdrawal（两段独立锁定,别合并成一段）**:
①**undelegate 锁定**:每 validator **1 天**(`lockedUntilTimestamp`),锁定期内该笔委托不可解。②**staking→spot 提取**:**7 天**队列,最多 5 笔并行。二者串联——刚委托的 HYPE 要回到 spot 最快需 1d + 7d。
_Avoid_: 把两段说成「~24h 解锁」或「7 天解锁」单段
_引证_: [staking](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/staking)

**写 action 三件套（master 直签,无 agent、无 builder fee）**:
`cDeposit{wei}` / `cWithdraw{wei}` / `tokenDelegate{validator, wei, isUndelegate}`,全部是 **user-signed EIP-712**(`HyperliquidTransaction:CDeposit` / `:CWithdraw` / `:TokenDelegate`),由 **master 钱包**直签——**不经 agent wallet,也不注入 builder fee**。因此质押面不受「Enable Trading」授权门约束,只要 master 钱包在场即可写。`wei` = HYPE × 1e8 的整数。
_Avoid_: 套用下单路径的 agent/builder 心智;把 Enable Trading 门加到质押按钮上
_引证_: [exchange-endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint) + 官方实现（`StakeTokensModal` chunk 的 EIP-712 type 定义）

**Staking Link（staking 账户 ⇄ trading 账户永久链接）**:
把一个 **staking 账户**与一个 **trading 账户**链接,staking 方质押的 HYPE 计入 trading 方的手续费折扣档;链接后 staking 方自身不再享有质押折扣。**永久、不可解除**。两步握手:trading 方签 `linkStakingUser { user: <staking 地址>, isFinalize: false }`(发起 → **requested**),staking 方切钱包后签 `{ user: <trading 地址>, isFinalize: true }`(确认 → **linked**)。`user` 恒填**对端**地址。**前置**:发起时被链的 staking 方必须已有质押 HYPE(staking 余额里未委托的也算),否则拒单;`requested` 只在 trading 方视角可见,staking 方确认前读到 `null`(ADR-0164 A1 实测)。同 `cDeposit` 族:user-signed EIP-712(`HyperliquidTransaction:LinkStakingUser`),master 钱包直签,不经 agent、不注入 builder fee。
状态读 `userFees.stakingLink`,解码为 `unlinked`(`null`)/ `requested` / `linked`;已链接时 wire 按查询视角给 `{type:"tradingUser", stakingUser}`(我是 trading 方)或 `{type:"stakingUser", tradingUser}`(我是 staking 方)。Sigla 在官方之上加两道:自身地址挡回、签名前显式确认(绑定当前角色 + 对端地址)。
_Avoid_: 信 SDK 0.33.1 的 `stakingLink` 类型(staking 视角字段写错成 `stakingUser`);把未知 wire 形状当「未链接」放出表单;暴露 `stakingLinkDisableTradingUser`(锁死 trading 账户、一年后资金转给 staking 方——Sigla 刻意不提供)
_引证_: [fees § Staking linking](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees) + [info-endpoint § Query a user's fees](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) + 官方实现(Portfolio `VolumeModal` chunk)+ ADR-0164
