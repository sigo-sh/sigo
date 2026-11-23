# Funds Movement

出入金 context(`@sigla/funds`)：Universal Deposit/Withdraw Flow。**非典型 context**——领域几乎不在 HL 协议面，而在编排外部基建（Circle CCTP + HL legacy bridge / Exchange actions）。下游依赖 [Account & Authorization](../account/CONTEXT.md) 拿 master wallet 签资金 action。见 [CONTEXT-MAP](../../CONTEXT-MAP.md)。

## Language

**HyperCore Spot 结构适配**:
funds 不依赖 `@sigla/spot`（横向 context 不互引），但 Core↔EVM 划转、Core Token Send、HyperEVM USDC route、Unit 提现的资产都由 Spot 发布的 token 元数据 / 余额行装配。本 context 只声明所需的**结构子集**（`HyperCoreSpotToken` / `HyperCoreSpotBalanceRow` / `UnitWithdrawSpotBalanceRead`），映射口径（字段映射、USDC 定位、CoreDepositWallet、Core↔EVM kill switch、余额快照就绪态）与 capability 选择态（`useFundingCapabilitySelection`，发布门从 `networkConfig` 自读）全部归这里；壳只调 spot 读 hook 并把结果原样喂进来。
_Avoid_: 壳内各写一份 Spot→funds 适配器或自接 capability 发布门（一壳漏门即该壳失败打开）、让 funds import `@sigla/spot`、把 spot 读 hook 经 runtime registry 注入 funds（React Compiler 判「动态 hook」整函数 bail）

**Core ↔ HyperEVM Token Transfer**:
逐 token 在 HyperCore Spot 与 HyperEVM 间双向移动的 Funds Movement 能力。输入由 Spot published `SpotTokenMetadata` 装配成 normalized `CoreEvmTransferAsset`：普通 token 的 system address 按 token-index big-endian 规则派生，HYPE 固定 `0x2222…2222` 且走 native value。Core→EVM 使用 master/principal EIP-712 `sendAsset(sourceDex="spot", destinationDex="spot")`；EVM→Core 在 HyperEVM 999/998 上发送 ERC-20 `transfer(systemAddress, units)`，HYPE 例外发送 native value。双侧共同可表示精度、extra-decimal burn guard、HYPE gas、MAX 与 `submitted ≠ credited` 确认态均由本 context 持有。两方向 testnet QA 留证前 mainnet fail closed。
_Avoid_: agent signer、`spotSend`/`usdClassTransfer`/bridge 代替 `sendAsset`、把 42161/421614 signature chain 当 HyperEVM chain、ack/hash 直接显示成功、UI 用 Number 做单位换算

**账户内划转流程（Core EVM Transfer Flow）**:
一次 Core ↔ HyperEVM Token Transfer 从签名到落到目的侧的完整生命周期（[ADR-0238](../../docs/adr/0238-core-evm-transfer-flow-arrival-by-system-tx.md)）：`signing` → `processing`（已发出，等目的侧入账）→ `slow`（超常规时长，非终态）→ `arrived`；EVM→Spot 的 HyperEVM 交易回滚即 `failed`（确定，钱没离开 EVM）；Spot→EVM 匹配到 system tx 但复查发现代币合约会拒绝该 `transfer` 即 `unverified`（可能失败，不宣称到账）。到账判据：Spot→EVM = 该资产 system address 打给 master 的 system tx（ERC-20 / USDC 为 linked contract 的 `transfer`，HYPE 为原生转账）；EVM→Spot = 账本 `spotTransfer`（system address → master）。它属于 master 账户而非弹窗 / sheet，关掉、刷新后都能接着跟踪；同一账户同一时刻至多一条，过结束阈值后用户可「结束跟踪」。它**不是**提现也不是入金，不进 Deposit / Withdrawal Flow、不占它们的名额。普通 linked ERC-20 的 Spot→EVM 提交前以 system address 为 `from` 模拟到账调用，会 revert 即不让签。
_Avoid_: 用余额变化判到账、把 `unverified` 讲成「已失败」或「已到账」、把账户内划转塞进提现 / 充值流程、只用文案提示 Caveats 而不做提交前判定、关弹窗即丢进度

**Core Token Send（HyperCore 内部转账）**:
master wallet 把某个 token 从自己的 HyperCore 账户发给**另一个 HyperCore 账户**的能力。与 Core ↔ HyperEVM Token Transfer 同用 `sendAsset` action，但目的地是**真实用户地址**而非 system address，且分**两条腿**：Spot 腿 `sourceDex=destinationDex="spot"`、`token="<l1Name>:<tokenId>"`；Perps 腿 dex 双空串、`token="USDC"`。档位由账户抽象模式收敛——unified / portfolioMargin 只有单档（强制 Spot 腿，展示为 Trading Account），分离账户才暴露 Perps / Spot 双档。可用额度 Spot 腿 = `total − hold` 向下量化到 `weiDecimals`，Perps 腿 = `withdrawable` 向下量化到 2 位。目的地若是 HyperEVM system address，必须与当前 token 自己的 system address 一致（跨币打 system 地址会丢币）。提交前必过 Destination Pre-Transfer Check 门；仅 master 可发（user-signed EIP-712，agent key 无效）。
最近收款人来自 HL `userNonFundingLedgerUpdates` 的 `send` 出站读模型：按时间倒序、地址大小写去重、最多 5 条；self / sub-account / HyperEVM system address / 跨链 protocol address 与对应 send nonce 均不是“另一个用户”，不得进入候选。跨链排除集合由 Unit `/operations/:address` 的动态 operation references 加当前网络 treasury / fee-payer 地址组成，任一辅助读源失败时不展示建议，但不阻断主发送路径。
_Avoid_: 用 `spotSend` / `usdSend` 代替 `sendAsset`、把 unified 下的单档当成「没有 Perps 腿」、让 agent / sub-account 发起、拿 `total` 当可用额度、跨币放行 system address 目的地

**Destination Pre-Transfer Check**:
Core Token Send 提交前对**目的地地址**的前置查询（HL `/info` `{type:"preTransferCheck", user, source}` → `{isSanctioned, userExists, fee, userHasSentTx}`）。三档结果：`isSanctioned` 直接拒发；`fee ≠ 0`（目的地在 HL 不存在时实测 1.0 USDC）或 `userHasSentTx === false` 须先经用户显式确认（展示费用 + 「我确认这不是跨链提现」勾选项，未发过 tx 时另加提示）；两者皆无才直签。它是**转账语义的一部分，不是可选的 UI 装饰**。
_Avoid_: 跳过检查直接签、把 fee 当常量写死不读返回值、把 `userExists` 与 `userHasSentTx` 混为一谈、无条件弹确认框

**Universal Deposit Flow**:
本前端 deposit 入口的**长期产品方向（路线图概念，不约束当期实现）**，对应 Polymarket / Lighter / Ventuals 共有的三档 UX 模型——「钱包内余额 / 跨链转入 / 直连 CEX」并列展示，用户感知不到底层桥 / swap / KYT 路由细节；同模型同时存在 fiat tab（信用卡 / Apple Pay）。**所有充值入口必须通过统一的 Deposit Flow**（当期 = Deposit Flow v1，未来 = 本概念），不允许业务页面绕开它各自弹充值 UI。

🔴 **射程限定：本条只辖 HL 充值，不辖非-HL venue**（[ADR-0066](../../docs/adr/0066-prediction-deposit-account-model-and-per-venue-funding.md) 决策 3；照 ADR-0008「唯一 WS 连接」被 ADR-0065 限定射程的先例）。**这是澄清、不是让路**——上面「对应 Polymarket … 的三档 UX 模型」那句是把 Polymarket 当作 **HL 充值 UX 的灵感来源**，**从来不是**说要把 Polymarket 纳管进来；而「所有充值入口必须统一」防的是**业务页面各自弹充值 UI** 这种散乱，**它从一开始就不是在讲跨 venue 统一**。
⇒ `contexts/prediction` 的 Polymarket 充值（Polygon REST + 13 链 + pUSD 包装 + 4 选 1 钱包模型）**自持一套**，不进本 Flow——两个 venue 的充值在领域上无共性（HL 是 Arbitrum 与 HyperCore 间的 route-aware USDC movement），硬塞只会造出满是 `if (venue === …)` 的假抽象。

_Avoid_: 把呈现形态（Modal / Dialog / 页面）写进本概念——它只约束「入口统一」，web Dialog 与 mobile push 页是同一 Flow 的两种壳层呈现（[ADR-0147](../../docs/adr/0147-mobile-funding-push-pages-transfer-sheet.md)）；旧名 Universal Deposit Modal、把三档 UX 当作当期验收标准、把 Deposit Flow v1 的单渠道形态固化为长期终态、**拿本条去约束非-HL venue 的充值**

**Universal Withdraw Flow**:
Universal Deposit Flow 的反向对应（同为路线图概念）。从 HL 主钱包发起 route-specific withdraw 后，用户可选「停在 Arbitrum USDC」或「续桥到目标链 / 兑换为目标币种」或「续走法币 off-ramp」。所有提现入口走统一的 Withdraw Flow（当期 = Withdraw Flow v1）。
_Avoid_: 旧名 Universal Withdraw Modal、把后续桥/swap/法币出口当作当期验收标准、业务页面绕开统一 Flow 自弹提现 UI

**USDC Funding Routes**:
同一 network 下有两条 Arbitrum 原子 route 加一条 HyperEVM route：默认 **Circle CCTP** 使用 Circle 原生 USDC、EIP-3009 + `CctpExtension` deposit、`sendToEvmWithData` withdraw 与 Circle USDC 到账；**Legacy Bridge** 显式兼容 USDC2、ERC-20 `transfer(legacy bridge)` deposit 与 `withdraw3` withdraw。HyperEVM route 即 Core↔EVM transfer 的 USDC 实例。route 一次性绑定 token/balance query identity、fee/minimum、executor、到账资产与 HyperCore equity credit detection，禁止从全局 getter 拼接 wire。**默认 Arbitrum route 由 HL 按方向裁定**（`usdcRouting`：deposit 与 withdraw 各自一个值，二者可不同），读不到或值未知按 Legacy；Legacy 只在不是默认时才作为显式选项出现，Withdraw 不给用户手选。**用户可见网络标签按角色、不按 route id**：本方向默认 Arbitrum route（CCTP 或 Legacy）恒标链名 `Arbitrum` / `Arbitrum Sepolia`，`(Legacy Bridge)` 后缀只给非默认兼容项；警示只讲该 route 对用户成立的事实（mainnet bridge2 与 CCTP 同收 Circle 原生 USDC，无额外警示；testnet Legacy 到账 USDC2 才提示）。签名活路径 testnet 四路 QA 完成前 mainnet CCTP fail closed。见 [ADR-0106](../../docs/adr/0106-funds-route-aware-usdc-cctp-and-legacy.md)、[ADR-0145](../../docs/adr/0145-multi-asset-funding-unit-lifi-and-hl-usdc-routing.md)。
_Avoid_: 把 route id 泄露进用户可见标签 / 说明（如唯一选项仍挂 `(Legacy Bridge)`）、壳按「选项只有一个」自行去后缀、把 legacy 当无条件默认、在客户端静态决定默认 route、假设 deposit 与 withdraw 默认 route 相同、让余额 token 与 executor token 交叉、Circle fee 不可用时回退错误地址、把 Polymarket funding 纳入本 route

**Funding Route 报价（Funding Route Quote）**:
CCTP / Legacy 两条 Arbitrum route 在某个方向上的 `{fee, minimum, netFor}`（`fundingRouteQuote`，全 BigNumber）。费用规则只此一处：充值 CCTP = Circle 报价、Legacy = 0；提现 CCTP = Circle 报价、Legacy = route 自带费。**算不出就是 null**（CCTP 报价未到 / HyperEVM route）——不猜默认费。表单对输入的裁决 `depositAmountVerdict` / `withdrawAmountVerdict` 产出 `{issue, net, canSubmit}`：报价未就绪恒 `nan`、净到账对非法金额按 0 算、**充值钱包余额未知不可提交**（失败关闭）。两壳只做格式化；签名路径（executor）仍直接调同一组 `fundingRouteAmount` 函数。
_Avoid_: 壳内手写 `route.id === "cctp" ? cctpFee : …` 费用分支、壳内重算最低额 / 净额、余额未到时放行提交

**USDC 提现会话（USDC Withdraw Session）**:
CCTP / Legacy USDC 提现的唯一入口 `useUsdcWithdraw`（壳经 [[出入金会话]] 间接使用）：报价、mode-aware 可提上限（向下量化，账户摘要或模式未解析即 null——不铺 max=0 的死表单）、守卫提交（读态 / 签名者未就绪或在途不发）、mutate 时刻的资金口径快照、执行计划进度。账户摘要按结构子集 `WithdrawableAccount` 入参（perps `AccountSummary` 天然满足，funds 不依赖 perps）。**写后回读 `afterWrite` 必填**，挂在 mutation 上、成功与失败都调（分离账户 spot→perp 第一腿落地后第二腿才失败时，不回读就重试会按陈旧 withdrawable 重复划转）；`useUnitWithdraw` 同口径。回读集合不归 funds，由壳注入 portfolio 的 [[资金动作写后回读]]。
_Avoid_: 壳直接调 `useWithdraw` 自拼快照与守卫、把回读挂在 `mutate` 级回调（观察者被 reset / 卸载后不触发）、只在成功时回读

**出入金会话（Funds Session）**:
`useWithdrawSession` / `useDepositSession` 是两壳充提宿主的唯一编排：capability 选择、USDC / HyperEVM 写 mutation、Flow、渲染分支（`view` 判别联合）、重置规则与自动桥阻断门（`autoBridgeAllowed`）都在这里判一次。统一口径：**进行中的 mutation 一律不 reset**（reset 摘掉观察者，之后的拒签收不到）；**签名中留在表单**（CTA 承载签名态），签名之后才切 Flow 阶段页。perps 账户摘要 / spot 读 / portfolio 写后回读经端口 `FundsAccountSources` 注入——类型归 funds，壳的 `useFundsAccountSources` 只把读 hook 结果原样塞进来，demand 门由 `fundsSourcesDemand` 给出。壳保留鉴权门、渲染、弹窗开关 / 路由返回、离开守卫，以及各自形态的自动桥（与 `autoBridgeAllowed` 相与）。
_Avoid_: 壳内再拼选择 → mutation → Flow 链或自写 reset 规则、把读 hook 当参数注入 funds（React Compiler 判动态 hook）、壳内重算 `depositFlowBlocksNewDeposit && withdrawalFlowBlocksAutoDeposit`

**资金能力发布（Funding Capability）**:
充提流程**能提供哪些资产 / 链 / 形态**这件事本身的读模型，是充提流程资产 / 链选项的唯一来源——壳（web / mobile）不得再持有任何静态资产清单。官方弹窗当日观测到的 Deposit 16 项 / Withdraw 15 项**不是协议常量**：Unit 文档资产表（13）、其 address-generation 枚举（14）与官方 UI 当日清单三者互不相等，且 Unit 明说 Guardians 可能调整 minimum。故 capability 由 `resolveFundingCapabilities` 从**三方交叉**推导——① owner 授权开关（Unit 与 USDT swap 两个 vendor 均已由 owner 授权，ADR-0145）② 已批准的 manifest（与官方弹窗同集）③ 实时 vendor 报价（Unit `/v2/estimate-fees`、LI.FI quote）。asset / chain / minimum / fee / ETA / availability 任一读不到或漂移 ⇒ 该 capability 只进 `rejected` 不进 `published`，壳据此**fail closed**（不显示 route，不铺表单）。两条 USDC route 走 first-party 分支不受 vendor 门约束，minimum / fee 仍由既有 Circle 报价 reader 派生。`usdt-swap` 的 LI.FI quote **按金额**给出、发布时无额可报（且公共配额仅 75 次 / 2h），故其发布门改为「owner 授权 + manifest + 仅 mainnet + 放量前白名单」，quote 读不到 / 被 ACL 拒收时在表单阶段标「报价不可用」并禁提交——同样 fail closed，只是闸的位置后移（SIGLA-879）。
_Avoid_: 把某日观测到的 16/15 清单硬编码进壳或 domain、未授权就让 vendor route 可见或可达、报价读不到时给默认值顶上、拿 `rejected` 当「可以放行」的软提示

**首发资产范围（Funding Launch Scope）**:
已批准 manifest 中**当期对外发布**的 vendor 资产子集，按网络给出（可为「全开」）。它是资金能力发布的第四道门，与 vendor 授权、签名活路径闸（如 Unit 提现是否已在该网络留证）三者**相互独立**：签名路径闸回答「这条路径验过没有」，首发范围回答「这个资产对外开不开」——翻开签名路径闸不等于放出该路径下的全部资产。不在范围内的资产进 `rejected`，不进 `published`。USDC route 是 first-party，不受首发范围约束。
_Avoid_: 为收窄首发面去删 manifest 条目（丢掉已批准的数据）、把首发范围与签名路径闸并成一个开关、壳按自己的清单过滤资产

**Unit 第三方桥（Unit Bridge）**:
除 USDC / USDT 外的充提资产（BTC / ETH / SOL / SPL 代币 / AVAX / MON / XPL / VIRTUAL / ZEC …）在 HL 官方走的是 [Unit](https://docs.hyperunit.xyz) 这个独立第三方协议。**Unit 充值**=为「源链 × 资产 × 用户 HL 地址」生成专属**收款地址**，用户自外链转入，本端不签名；同链系资产共用一个地址。**Unit 提现**=为「外链 × 资产 × 用户填的**目的地址**」生成 HL 侧 **protocol address**，master wallet 签 `spotSend` 转入，属签名活路径。两者的地址信任**严格对齐 HL 官方**：直接采用 Unit API（浏览器直连、HTTPS）返回值，**不做 guardian 验签**，只在内存缓存、不落盘（[ADR-0146](../../docs/adr/0146-unit-address-trust-follows-hl-official.md)）；防丢币靠最小额 / 只收某链某资产的红框警示（结构化读模型 `unitDepositSafetyNotice`：资产 / 链 / 最小额 + 资产专属风险标记，壳按 i18n 渲染）与提现目的地址格式校验。**Unit operation** 是一笔 Unit 充提的生命周期（`done` / `failure` 为终态，未知 state 落 `unknown` 且**不算终态**），待到账的 operation 在弹窗内可见。凡展示**收款地址**必附 QR（地址 + QR + 复制不可拆），不看钱包类型、不按壳——Unit 资产对 embedded 与 external 都是地址模式。见 [ADR-0145](../../docs/adr/0145-multi-asset-funding-unit-lifi-and-hl-usdc-routing.md)。
_Avoid_: 把 Unit 地址持久化缓存（与官方不一致且多一层篡改面）、在 Unit 响应 `status` 非 OK 时仍展示地址、把未知 operation state 当成已完成、按钱包类型或按壳（web/mobile）决定收款地址附不附 QR、目的地址格式不校验就签 `spotSend`、让 `apps/server` 保存或伪造 Unit 到账状态、在收款地址下挂不绑定 operation 生命周期的静态「等待到账」CTA（Unit API 未收录前本端无「等待」这个态可言，pending 只能由 operation 驱动）、分享 / 导出裸地址（导出物必须随附资产 / 链 / 最小额与丢币警示，数据取 `unitDepositSafetyNotice`，ADR-0145 Addendum 2026-09-29）、按名字在 spotMeta 里定位 Unit 提现要发的 wrapped token（同名 token 可并存、两网命名不同，身份只认当前网络的 tokenId，ADR-0145 Addendum「按 tokenId 定位」）

**USDT 兑换充值（USDT Swap Deposit）**:
官方 USDT 充值不是桥 USDT，而是在 Arbitrum 上经 [LI.FI](https://docs.li.fi) 把 USDT **兑换**成原生 USDC，确认后再走默认 USDC Funding Route；到账资产是 USDC。approve 只批本笔精确额度。LI.FI 不支持 Arbitrum 测试网，故**只在 mainnet 存在**；放量前 capability 只对白名单地址发布（`getUsdtSwapAllowlist`，ADR-0145 硬规则豁免）。三步 approve / swap / deposit 由 `UsdtSwapDepositProgress` 对外发布：执行时重取 quote 并在 ACL 校验链 / token / 输入额 / 收款方 = 用户钱包；deposit 金额 = swap 后**钱包 USDC 余额实测增量**（不是 quote 预估）；swap 已确认而 deposit 失败 ⇒ 资金是钱包 USDC，只许单独重试 deposit，不许整条重来（会再花一笔 USDT）；swap 结果未确认 ⇒ 先核钱包。quote 的最坏到手额（`toAmountMin`）须 ≥ 当前 deposit route 最小额才给签。integrator 用 Sigla 自有 id `sigla`（LI.FI 对未注册 integrator 收 0.25% 固定费，已含在到手额）。见 [ADR-0145](../../docs/adr/0145-multi-asset-funding-unit-lifi-and-hl-usdc-routing.md)。
_Avoid_: 称之为「USDT 桥」或以为到账资产是 USDT、让兑换产出直接打给 bridge2（bridge2 按发送方入账＝入到聚合器合约）、无限授权、在 testnet 发布该 capability、拿 quote 预估额当 deposit 金额、deposit 失败后引导重走 swap、embedded 自动桥与兑换 deposit 腿同时抢钱包 USDC

**移动端充值（Mobile Deposit，apps/mobile）**:
本 context 的第二个消费方（`@sigla/funds` 单 `.` headless 门，ADR-0049 纯 headless 内核后 web/mobile 皆只引 `.`、web JSX 回 `apps/web`）。复用 domain/infra/headless hook（`validateDepositAmount` / `DepositExecutor` / `useDeposit` / `useDepositFlow` / `useWalletUsdcBalance`），UI 在 `apps/mobile` 内另写（RN 充值屏）；到账判定读同一条 Deposit Flow（HL 账本条目，与 web 同一判据，SIGLA-933），funds runtime（WS 单连接）与设备 storage 由 mobile 壳注入。差异点：①签名方恒为 `useAccountContext().masterWallet`（`DepositWallet` 即 `SessionWallet`，与 mobile Withdraw / web 同源，SIGLA-921）——mobile 的 master 只有本地钱包（金库确认档，ADR-0177 / ADR-0182）；HL bridge 按发送方入账，签名方不得是 master 以外的钱包；②**与 web 同一分支判据**——按「能否静默签名」分叉：静默签名钱包走 B1（显地址 → 到账自动桥，无金额框）；mobile master 恒为静默签名（`local`），故恒走 B1。
⚠️ **embedded 充值真相（[ADR-0043](../../docs/adr/0043-embedded-wallet-deposit-auto-bridge-no-backend.md)）**：官方 HL embedded 充值里 USDC 以外的资产走的是 Unit（见 Unit Bridge，ADR-0145 已接入）；**USDC** 这一支没有可复用的入账后端、亦无 gas 赞助。设计稿「纯收款地址 + Done」对我们等于骗钱。**embedded 分支 = 「显地址 → 到账后自动执行当前 route」（B1）**：收款地址是「先充钱包（route token + 少量 ETH gas）」前置；余额≥route minimum 且 ETH≥gas 时执行当前 route deposit，桥 tx 上链即进 Deposit Flow，按 HL 账本判到账（ADR-0155 取代原 equity 检测）。自动逻辑归 headless hook（`@sigla/funds` 默认门），web/mobile 复用。B1 只适用于 USDC；Unit 资产的收款地址直接入账 HL，不经 embedded 钱包中转。
_Avoid_: 让 mobile 引 `apps/web` 的 funds 壳组件（web UI 进 RN bundle）、把「纯收款地址 + 假成功」当作完整充值（漏了自动桥这步=丢钱）、在 mobile 重造金额校验/calldata/到账检测/自动桥（应复用 headless）、把 B1 自动桥套到 Unit 资产上、mobile embedded 分支退回「按余额=0 双态 + 手动输金额」（ADR-0043 的次选 B2，粉尘余额即失效）、在逐笔签名的手动分支挂钱包收款地址 / 二维码 / Receive address 入口（把「给自己钱包收款」伪装成充值地址）

**统一账户提现（Unified-Account Withdraw）**:
提现路径**按账户抽象模式分叉**（HL `userAbstraction` 端点：`unifiedAccount` / `portfolioMargin` / `default` …）。**统一账户（unified / portfolio margin）**下余额合并在 spot、HL **禁用 `usdClassTransfer`**（报错 "Action disabled when unified account is active"）→ 提现须跳过 spot→perp 划转，直接执行当前 route（CCTP=`sendToEvmWithData(sourceDex="spot")`；legacy=`withdraw3`），可提上限按 spot USDC `total - hold`（clamp 为非负，不计 perp `withdrawable`），协议 MAX 向下量化到资金 action 支持的精度。**分离账户**才走「缺口先 `usdClassTransfer` 补 perp 再提」的双签编排。模式判据 `isUnifiedBalanceMode` 与读 hook `useAccountMode` 由 `@sigla/account` 发布，funds executor 收 `isUnified` 入参。
⚠️ **「unified 下禁用 `usdClassTransfer` + 报错 "Action disabled when unified account is active" + 须直接 `withdraw3`」未经官方文档证实**：HL 官方 gitbook 仅记载账户抽象模式（unifiedAccount / portfolioMargin / default）概念本身（[account-abstraction-modes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes)），**未记载该禁用规则与确切错误串**（仅第三方 API 镜像佐证 `userAbstraction` 端点/模式枚举存在）。语义上合理，但按 CLAUDE.md「签名活路径需 testnet QA」铁律——本分叉逻辑须 testnet 跑通确认，勿凭此声明写死错误处理。
_Avoid_: 无脑对所有账户走 spot→perp 划转编排（统一账户必撞 disabled）、把 perp `withdrawable` 当统一账户的可提口径（unified 下「不再有意义」、相加会重复计算）、凭账户「看着有 spot 余额」就假设需要划转、把上述未验证的 disabled 规则当文档背书的既成事实写死

**提现落地口径（Withdraw Submission Disposition）**:
一次提现写失败到底「确定没提交」还是「结果未知」，由本 context 按**失败发生的位置**裁决并发布，壳一律不得从异常文本自己猜。执行器给每次 wire 调用的失败标注 `preDispatch`（签名前校验失败 / 用户在钱包拒签——签名发生在 POST 之前）、`rejected`（HL 回了结构化拒绝包，确定没成交）或 `ambiguous`（传输层在途失败，请求可能已经落到 HL）；`withdrawSubmissionDisposition()` 把它们收敛成两档：`notSubmitted` 允许安全重试；`unknown` 不让用户自己去核历史，而是让提现流程进入 `confirming`，由 HL 账本核实——查到对应出账即转 `processing`，确认没有才回到可重试。未被标注过的错误 fail closed 到 `unknown`。
_Avoid_: 拿「确定没提交」当默认值、壳按 `error.message` 关键词分档、把 `submitted` 讲成「已到账」、在 `unknown` 态引导用户直接再提一次、把 `unknown` 留给用户手动核历史

**Perps ⇄ Spot 划转（USD Class Transfer）**:
分离账户模式下，master wallet 在 Perps 与 Spot 两个 USDC 余额类别之间发起的双向内部划转；统一余额模式已合并两类余额，因此该能力不适用。
_Avoid_: 把它称为充值或提现、在统一余额模式下暴露入口、只做入口而不完成真实划转

**Deposit/Withdraw v1.5（Plan B，未启动）**:
v1 与 fun.xyz 之间可能的过渡扩档：跨链 USDC 走 **Across SDK**，法币入口走 **MoonPay HL Onramp**（HL-native，跳过用户钱包中转），非 EVM 链兜底走 **LiFi Widget**。是否启动视 fun.xyz 商务进度而定；完全不依赖自建后端；fun.xyz 集成完成后整层下架，不算技术债。
_Avoid_: 把 Plan B 当作长期实现优化、为 Plan B 写复杂抽象层、Plan B 与 fun.xyz 长期并存

**充值到账检测（Deposit Credit Detection）**:
判定一笔已提交的 Deposit 是否被 HyperCore 入账。判据是 HL 账本里出现一条与本次 Deposit 对得上的入账条目，而不是账户 equity 上涨。条目形态按路线不同：Legacy Bridge 是 `deposit`（`hash` 即 Arbitrum tx hash，精确匹配）；CCTP 是 CoreDepositWallet → 本账户的 USDC `send`（提交时刻之后、金额落在 [提交额 − maxFee, 提交额]，扣费后到账）。实测见 [FINDINGS](../../docs/spikes/hl-deposit-ledger-shape/FINDINGS.md)。见 [ADR-0155](../../docs/adr/0155-deposit-flow-outlives-dialog-and-credit-by-ledger.md)。
_Avoid_: 拿 equity / accountValue 上涨当入账（未实现 PnL 会造出假阳性、也会掩盖真入账）、在 app/trade 里实现到账状态机、把 tx 发出误判为资金已到账

**充值流程（Deposit Flow）**:
一次 Deposit 从用户发起到入账的完整生命周期，按阶段推进：`signing`（等钱包签名）→ `crediting`（tx 已上链，等 HyperCore 入账）→ `slow`（超出常规入账时长，仍在等，非终态）→ `credited`（已入账）。Deposit Flow 属于用户的 master 账户，不属于充值弹窗：关弹窗、换页、刷新都不终止它，只有 `credited` 后用户确认、Deposit 在签名阶段被拒、或来源链 tx 回滚（`sourceReverted`，资金未动）才结束。同一账户同一时刻至多一条进行中的 Deposit Flow。覆盖所有 HL 充值 route：Arbitrum（CCTP / Legacy）与 HyperEVM（[ADR-0158](../../docs/adr/0158-hyperevm-deposit-joins-deposit-flow.md)）；`slow` 阈值与预期时长按 route 取。签名阶段可有子步骤（HyperEVM USDC 需 approve 时为 approve → deposit 两签），须如实逐步呈现。
_Avoid_: 关弹窗即清空进度、把 `slow` 讲成失败、把 `crediting` 讲成「已到账」、签名阶段提供「取消」按钮（钱包请求无法从 dApp 侧撤回，只能在钱包里拒绝）、把两次签名合并成一个「Confirm in your wallet」、HyperEVM 入金另起组件内状态机或用余额轮询判到账

**提现流程（Withdrawal Flow）**:
一次 Withdraw 从用户提交到资金落到目标链钱包的完整生命周期，是「充值流程」的镜像，按阶段推进：`signing`（等用户签 HyperCore 提现动作）→ `confirming`（提交结果未知，正用 HL 账本核实是否已发出；仅在结果未知时出现）→ `processing`（HyperCore 已接受并扣款，资金在桥上）→ `slow`（超出常规时长，仍在等，非终态）→ `arrived`（目标链钱包已实际收到）。提现流程属于用户的 master 账户，不属于提现弹窗：关弹窗、换页、刷新都不终止它。所有提现 route（Arbitrum 的 CCTP / Legacy、HyperEVM）都走它，同一账户同一时刻至多一条进行中的提现流程（跨 route 共用一个名额）；只有 `arrived` 后用户确认、签名被拒（含提交前闸挡下）、核实确认没发出、或 HyperEVM 到账后复查翻转（`unverified`，不宣称已到账）经用户确认才结束；另有一个兜底出口**结束跟踪**：`processing` / `slow` 等到账超过 route 的结束阈值（远超常规时长，判据失配或读源长期失败时才会碰到）后，用户可显式结束跟踪，流程结束、名额放回、可再次提现——这只是不再等，不代表没到账，钱可能仍会到，须引导用户到 HL 历史 / 区块浏览器自行核对。`confirming` 不提供结束跟踪（结果未知时放行重提可能双重提现）。
_Avoid_: 把 HyperCore 接受提现讲成「已到账」、关弹窗即丢进度、只给一句预计到账时间就结束、进行中再发起第二笔、静默丢弃一笔还在路上的提现、超时自动结束流程、把结束跟踪讲成「提现失败」或「已取消」、让某条 route 绕开提现流程自管提交后状态

**提现到账检测（Withdrawal Arrival Detection）**:
判定一笔已被 HyperCore 接受的 Withdraw 是否已落到目标链钱包。判据来自目标链上对本笔**提现目的地址**的实际入账，而不是 HyperCore 侧的扣款；HL 账本核实与回执则按发起方 master 读（[ADR-0160](../../docs/adr/0160-withdraw-destination-forks-by-wallet-custody.md)）。Arbitrum 上是对目的地址的 USDC 入账（Legacy bridge 事件按 master 索引、收款人字段即目的地址）；HyperEVM 上是 HyperCore 发起的 **system tx**（system address 调用该资产 linked contract 的 `transfer(钱包, 金额)`），它不出现在普通的日志与回执查询里（[ADR-0159](../../docs/adr/0159-hyperevm-withdrawal-joins-withdrawal-flow.md)）。
_Avoid_: 用 HyperCore 扣款 / 账本出账当作到账、用固定时长倒计时当作到账、用目的地余额变化当作到账、凭账本形态区分 CCTP 与 HyperEVM 提现（两者出账同形，只能靠签名 nonce）

**提现目的地址（Withdraw Destination）**:
一笔提现在目标链上的收款地址，属于该笔提现流程本身（随流程持久化，到账检测盯的就是它），不等同于 master 钱包。按钱包托管形态的 `canSpendOutsideApp` 分叉（ADR-0160）：现役托管形态（`local` / `phone`）皆为假 ⇒ Arbitrum route 上必须由用户显式填写、无默认值——master 在目标链上的地址对用户不可直接动用；谓词为真的托管形态才固定为已连钱包自身。HyperEVM route 只能到账户自身地址，不可指定他人。用户填写的目的地址须避开会丢币的协议地址（零地址、bridge、CCTP 与 USDC 合约、HyperCore system address）与受制裁地址，读不到制裁结论即不可提交；填的是自己 master 地址时放行但警示。
_Avoid_: 把 master 地址当作提现目的地址的同义词、预填 master 地址（预填用户自己上次用过的地址不在此列）、称之为「Connected wallet」（对 app 内 / 配对手机签名的 master 不成立）、到账检测盯 master 钱包而非本笔目的地址、按「是否合约」拦截（智能合约钱包是合法收款方）、提现在途时让内嵌自动桥把到账资金桥回 HyperCore

**入账目的地（Credit Destination）**:
Deposit 最终落入的 HyperCore 余额类别，由**账户模式 + route** 共同决定：统一余额模式下一律是统一后的交易余额；分离账户模式下 Arbitrum route 落 Perps、HyperEVM route 落 Spot（`deposit` 的 `destinationDex` = spot，ADR-0158 决策 6）。用户可见的路线标签（「Arbitrum → …」「HyperEVM → …」）必须按这两个维度取，不得写死。
_Avoid_: 一律写「Perp account」、只看账户模式不看 route

**Deposit/Withdraw v2 实现（fun.xyz Orchestration）**:
Universal Deposit/Withdraw Flow 的长期形态。由 fun.xyz 提供「Wallet / Transfer Crypto / Connect Exchange / Use Cash」全档位 widget，本前端只负责传入 master 钱包上下文与目标 HL 账户地址。Connect Exchange（直连 Binance / Coinbase / OKX 等用户 CEX 账户一键划转）是本方案的核心差异化，无任何 SDK 等价替代。商务接入周期 4-12 周，与工程并行推进。
_Avoid_: 自建 Polymarket 同款 `bridge.ourapp.com` 后端、把 fun.xyz 当作可有可无的可选项、用 Plan B 永久替代 fun.xyz
