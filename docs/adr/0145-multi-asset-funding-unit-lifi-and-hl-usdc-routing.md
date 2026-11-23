---
status: accepted
date: 2026-09-26
supersedes: []
amends:
  - 0043-embedded-wallet-deposit-auto-bridge-no-backend
  - 0106-funds-route-aware-usdc-cctp-and-legacy
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0145: 充提多资产对齐官方——Unit 地址模式、LI.FI 换 USDT、USDC 路线听 HL

## 状态

Accepted（2026-09-26，spec [SIGLA-870](https://linear.app/forsigner/issue/SIGLA-870)）。Supersede [ADR-0043](./0043-embedded-wallet-deposit-auto-bridge-no-backend.md) 的「支持范围仅 Arbitrum USDC」与「QR 仅 mobile」两句；其 embedded 钱包 USDC 的 B1（显地址 → 到账自动桥）机制不变。部分推翻 [ADR-0106](./0106-funds-route-aware-usdc-cctp-and-legacy.md) 的 `isCctpFundingEnabled()` 静态开关。

## 背景

官方充值弹窗 16 项资产、提现 15 项，Sigla 只有 USDC。SIGLA-294 已备好 Unit 只读接线与 capability 三方交叉门，但授权开关、manifest、guardian roster 全关。2026-09-26 在 HL testnet 官方站实测（`.scratch/multi-asset-funding/FINDINGS.md`）：

- 非 USDC/USDT 的 14 项全走第三方 [Unit](https://docs.hyperunit.xyz)：`GET /gen/:src/:dst/:asset/:dst_addr` 生成专属地址，响应带三节点签名，[官方建议客户端验签](https://docs.hyperunit.xyz/developers/api/generate-address/guardian-signatures)。提现反向 `/gen/hyperliquid/:chain/:asset/:外链地址` 取 HL 侧协议地址，用户签 `spotSend` 转入。
- USDT 走 [LI.FI](https://docs.li.fi) 公开 `GET /v1/quote`（Arbitrum USDT→USDC，slippage 0.005），`approve` + `transactionRequest`，再走普通 USDC 充值。官方 bundle 把 chain id 与 token 写死为 Arbitrum One——testnet 不可用。
- USDC 默认路线由未文档化的 `POST /info {"type":"usdcRouting"}` 按方向给出。2026-09-26 实测：mainnet `{"depositRoute":"cctp","withdrawalRoute":"bridge"}`，testnet 两向皆 `cctp`。

## 决策

1. **资产集对齐官方，仍由 capability 三方交叉发布。** owner 授权 Unit 与 USDT swap 两个 vendor（法律/合规口径由 owner 承担）；manifest 填官方同集；实时报价（Unit `/v2/estimate-fees`、LI.FI quote）缺失或漂移仍 fail closed。壳不持静态资产表，minimum / fee / ETA 只读实时值。
2. **Unit 地址 guardian 2/3 验签不过一律不展示。** roster 取 Unit 官方 [key-addresses](https://docs.hyperunit.xyz/developers/key-addresses)，与 HL 官方前端 bundle 对拍一致方可落盘，mainnet / testnet 各一份。不做 "Verified" 徽标（官方无）。
3. **Unit 提现纳入。** 目的地址按链在 domain 校验格式（BTC bech32、Solana base58、EVM checksum、ZEC transparent），不过即禁提交。
4. **USDC 默认路线听 HL `usdcRouting`，按方向分开。** 读失败或出现未知值时按 Legacy（文档化的 bridge2）处理。Deposit 链：Arbitrum（route = `depositRoute`）/ Arbitrum (Legacy Bridge)（显式兼容 USDC2，仅当默认不是 legacy 时出现）/ HyperEVM。Withdraw 链：Arbitrum（route = `withdrawalRoute`，用户不手选）/ HyperEVM。HyperEVM 复用既有 Core↔EVM transfer。
5. **USDT 走 LI.FI，只在 mainnet 发布。** `integrator` 用 Sigla 自己的 id；`approve` 只批本笔精确额度，禁止无限授权；swap 链上确认后再执行当前 USDC deposit route。禁止让 LI.FI 直接把 USDC 打给 bridge2——bridge2 按发送方入账，发送方会是 LI.FI 合约。
6. **QR 按钱包类型，不按壳。** embedded 钱包显示 QR；external 钱包只显示地址 + 复制。mobile 目前只有 embedded，故恒显示。**（判据已被文末 Addendum 修订为「凡展示收款地址必附 QR」。）**
7. **去掉 "→ Perp account" 目的地文案**（官方无；Unit 资产入 spot，该文案不成立）。

## 放行门

| 路径 | 签名 | mainnet 放行条件 |
|---|---|---|
| USDC CCTP（`usdcRouting` 选中时） | 有 | ADR-0106 安全门已于 2026-10-02 解除：mainnet 遇 `cctp` 即走 CCTP（此前按 Legacy） |
| Unit Deposit | 无（用户自外链转入） | 随发布即开，两网同开 |
| Unit Withdraw | 有（`spotSend`） | testnet 真跑一笔 BTC 提现到账留证后 |
| USDT swap Deposit | 有（approve + swap + deposit） | 见下「硬规则豁免」 |

**硬规则豁免（CLAUDE.md「签名活路径需 testnet QA」）**：LI.FI 不支持 Arbitrum Sepolia，USDT 路径无 testnet 可跑。改为 mainnet 白名单地址小额（≈ $5）真跑 approve → swap → deposit 全链路并留证，通过前 capability 只对白名单地址发布。豁免仅限本路径，不外推。

## 考虑过、未选

- **不做 USDT**：直接背离「对齐官方」；硬规则要防的是「未经真跑上生产」，小额 mainnet 真跑满足其意图。
- **Withdraw 另票**：会留下「充得进、提不出」的不对称；差异只在放行门，不在代码。
- **`usdcRouting` 读失败时 fail closed**：该端点未文档化，一旦改名会让全部 USDC 充提不可用；Legacy 兜底更稳。
- **web 一律不做 QR**：embedded 钱包用户常从另一设备扫码转入，按钱包类型判才对。

## Addendum（2026-09-28）：QR 判据从「钱包类型」改为「凡展示收款地址必附 QR」

- 状态：Accepted
- 触发：web 钱包登录（external）选 BTC 充值只给地址、不给二维码的实测反馈（grill-with-docs 会话）
- 影响：修订上文**决策 6** 与「考虑过、未选」的「web 一律不做 QR」一条的理由；其余决策不动

### 背景

决策 6 用钱包类型当 QR 判据，理由是「embedded 钱包用户常从另一设备扫码转入」。但要不要扫码，由**资金从哪来**决定，不由登录方式决定：

| 场景 | 资金怎么进来 | 需要 QR |
|---|---|---|
| USDC · external | 浏览器钱包本页签名 | 否（无收款地址） |
| USDC · embedded | 从别处转入展示的地址 | 是 |
| Unit 资产 · external | 从别处转入展示的地址（EVM 浏览器钱包发不了 BTC） | **是——决策 6 漏了这格** |
| Unit 资产 · embedded | 从别处转入展示的地址 | 是 |

Unit 资产对两种钱包都是地址模式，用户多从手机钱包 / 交易所 App 转入，恰是最需要扫码的场景。

### 决策

**凡展示收款地址必附 QR，不看钱包类型、不按壳。** 收款地址块 = 地址 + QR + 复制，是一个不可拆的单元。USDC · external 不受影响：它没有收款地址，走本页签名；也不能为它补地址模式——bridge2 按发送方入账，从别处转入会入不到用户账户。

与主流 CEX（Binance / OKX / Coinbase / Kraken）充值页一致：桌面端也恒给地址 + QR。

### 后果

- web `UnitDepositAddressCard` 删 `walletType` prop，loading 骨架与 ready 态恒带 QR 位。
- mobile 只有 embedded，行为不变。
- 今后新增任何地址模式充值（新 vendor / 新链），直接沿用本规则，不再引入钱包类型分支。

## Addendum（2026-09-29）：收款地址对外导出必须携带上下文

- 状态：Accepted
- 触发：web Unit 充值删除静态「Waiting for deposit…」CTA（`963cf70cd`）后，大佬裁决 mobile 底部改为真实动作「Share address」（[SIGLA-914](https://linear.app/forsigner/issue/SIGLA-914)）
- 影响：补充上文**决策 6** 与 2026-09-28 Addendum；其余决策不动

### 背景

收款地址只在「某链上的某资产、不低于最小额」这组上下文里才安全。站内展示时红框警示与地址同屏，上下文天然在场；一旦地址被分享 / 存图离开本端，接收方只拿到裸地址，就会从别的链、用别的资产或低于最小额转入——Unit 对这些情况直接丢币，无从追回。

### 决策

1. **导出携带上下文。** 收款地址凡对外导出（分享、存图），必须随附资产、链、最小额与丢币警示（含资产专属风险句，如 ETH 的 L2 丢币句）。这组数据以 `@sigla/funds` 的 `unitDepositSafetyNotice` 为唯一来源（数据 + 风险标记，React-free、不含文案），站内红框与导出物共用，壳按 i18n 渲染。
2. **两壳底部 CTA 形态。** mobile 收款页底部 CTA = 导出动作「Share address」（分享卡图 + 文字）；web 不设底部 CTA（桌面端地址 + QR + 复制已够，另起导出无独立价值）。
3. **禁用静态「等待到账」CTA。** 收款地址下不挂与 Unit operation 生命周期无关的「Waiting for deposit…」类按钮 / 文案；pending 态只由 Unit operation 驱动（Unit API 收录前本端没有「等待」这个态可言）。
4. **收款分享卡文案随 locale，不套 ADR-0099 决策 2。**（SIGLA-915 落地补记）仓位分享卡恒定英文，判据是「谁阅读」：它的读者是时间线上的陌生人。收款分享卡的读者是用户本人（换一台设备扫码）或他指定的转账方，丢币警示必须用他读得懂的语言，所以卡内标题、警示、服务方注记全部走 mobile i18n。品牌字样（`SIGLA`）与网络标记（`TESTNET`）仍用字面量。其余 ADR-0099 约束照旧适用：恒定深色色板（`platform/share-card/shareCardColors.ts`）、客户端出图、卡内 / 卡外边界。

### 后果

- 资产专属判断从两壳各一份的 `UnitDepositAddressCard` 上提到 `@sigla/funds`；新增专属风险 = 在 domain 加一个标记 + 两壳各补一条文案，壳不再按 asset 字面量分叉。
- mobile 分享卡（[SIGLA-915](https://linear.app/forsigner/issue/SIGLA-915)）直接消费同一读模型，不另起资产 / 链 / 最小额拼装；mobile `DepositScreen` Unit 分支现存的静态「Waiting for deposit…」底部按钮是本条决策 3 的已知违例，由该票替换为「Share address」（已落地，`5fc8701d3`）。
- 最小额未知时 mobile 不开放导出（「Share address」置灰），否则卡面只能印占位符，违背决策 1。随图文字在 Android 上带不出去（`expo-sharing` 没有文字槽），所以决策 1 的上下文**必须由卡面图片自己带齐**，随图文字只作补充。

## Addendum（2026-09-29）：Unit 提现 wrapped token 按网络配置、按 tokenId 定位

- 状态：Accepted
- 触发：mobile testnet 提现 BTC / ANSEM 显示「not available on this network」，web 同资产出一张永远点不了的表单，HL 官方 testnet 15 项全部正常（[SIGLA-924](https://linear.app/forsigner/issue/SIGLA-924)）
- 影响：修订 manifest 的 `coreTokenName` 口径（SIGLA-876）；其余决策不动

### 背景

manifest 只记了一份 mainnet 的 wrapped token 名，两网都按**名字**在 spotMeta 里找。HL 官方前端两网 bundle（`config-*.js` 的 `<chain>.tokens.<unitSymbol>.spotSendTokenName`）按网络各配一份 `<name>:<tokenId>`，2026-09-29 逐项对账：mainnet 14 项与我们一致；testnet 有 6 项不同——BTC `UNIT`、ANSEM `ANSEM`、SPX `USPXS` 按旧名查不到（不可用），ZEC `XZEC`、VIRTUAL `UUVIRT`、BONK `BONK` 按旧名查到的是**同名的另一枚 token**（`UZEC` / `UVIRT` / `UBONK` 在 testnet 上都存在，tokenId 不同），会把错的 token `spotSend` 给 Unit protocol address。mainnet Unit 提现当时被 `isUnitWithdrawEnabled` 关闭，资金风险只在 testnet。

BONK 的 testnet 值 HL 官方 bundle（`BONK:0xff6d…`）与 [Unit testnet token 表](https://docs.hyperunit.xyz/developers/key-addresses/testnet/token-metadata-testnet)（`UBONK:0x0725…`）不一致；mainnet 两源一致（XPL 在 Unit 文档里写 `XPL`，但 tokenId 与链上 `UXPL` 相同，是文档笔误）。

### 决策

1. **身份是 tokenId，不是名字。** manifest 逐网络记 `{ name, tokenId }`（`coreTokens: Record<Network, UnitCoreToken>`），`resolveFundingCapabilities` 按当前网络只发布一枚 `coreToken`；壳在实时 spotMeta 里**按 tokenId** 匹配，余额按 token index 取，对不上即 fail closed（不可用态，绝不拿同名 token 组 wire）。名字只用于展示与交易页币名反查（`fundingAssetForCoin`，同样逐网络）。
2. **数据源 = HL 官方前端两网 bundle 的 `spotSendTokenName`。** 两源冲突时（BONK testnet）以 HL 官方为准：用户在官方 App 里实际发的就是它。两网全表由 `unitWithdrawSpotAsset.test.ts` 逐字钉死，改表必须重新对账官方 bundle。
3. **解析归 `@sigla/funds`。** `resolveUnitWithdrawSpotAsset`（React-free、结构入参、不依赖 `@sigla/spot`）两壳共用，壳 hook 只接 spot 两条读与余额就绪态。
4. **两壳同一套提现门。** 最小提现额校验两壳都走 `validateUnitWithdrawAmount`（web 此前只查余额，低于最小额的单向 `spotSend` 签出即丢）；ZEC 目的地址须知（只收 transparent）由 `unitWithdrawDestinationNotice` 发布，两壳按 i18n 渲染。

### 后果

- 加一个 Unit 提现资产 = 从 HL 官方两网 bundle 各抄一条 `spotSendTokenName` + 在对账表里加一行；只填一网即类型报错。
- testnet 上的 Unit 提现活路径需在两壳各真实提现一笔留证后，才能作为 mainnet 开闸（`isUnitWithdrawEnabled`）的依据。

## Addendum（2026-09-29）：USDC 网络标签按角色定，不按 route id

### 背景

决策 4 写的是「Arbitrum（route = `depositRoute`）/ Arbitrum (Legacy Bridge)（仅当默认不是 legacy 时出现）」——`Arbitrum` 指**本方向的默认 route**，后缀只属于非默认兼容项。实现却把 `labelKey` 按 route id 写死（Legacy 恒 `arbitrum-legacy`）。mainnet 因 ADR-0106 安全门默认即 Legacy，于是唯一可选项显示成 `Arbitrum (Legacy Bridge)` 并配「This compatibility route uses the legacy bridge.」——把实现细节漏给用户，且「兼容」对唯一路径不成立。

HL 官方 [USDC](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/usdc) 文档：mainnet bridge2（`0x2df1…3df7`）收的是 Circle 原生 USDC（`0xaf88…5831`，与 CCTP 同币）；testnet 是 USDC2（`0x1baA…34d5`）。

### 决策

1. `labelKey` 由 `getFundingRoutes` 按角色赋值：默认 route → `arbitrum`（不论 CCTP / Legacy）；Legacy 作为 CCTP 默认下的兼容项 → `arbitrum-legacy`。壳只按 `labelKey` 渲染，不自行按选项个数去后缀。
2. `warning` 可空，只表达对用户成立的事实：删除 `legacy-route`；Legacy 在 mainnet 为 `null`，testnet 为 `legacy-usdc2`。
3. mobile 网络 sheet 说明句同样按 `labelKey` 取，不按 route id。

### 后果

- mainnet 当前两壳 Deposit / Withdraw 都显示 `Arbitrum`；日后 CCTP 开闸、Legacy 退为兼容项时后缀自动回来，壳不改。
- 不涉签名 / wire，不触发 testnet QA 硬规则。

## Addendum（2026-10-04）：mainnet 首发资产范围只开 ETH（SIGLA-961）

### 背景

对外推广首发，产品要求充提只开 USDC + ETH。当时 mainnet 充值发布 14 项 Unit 资产，而 Unit 提现在 mainnet 关闭（`isUnitWithdrawEnabled` 仅 testnet）——即「能充 BTC 不能提」。长尾资产（SPL / MON / XPL / ZEC …）未逐项在 mainnet 实测。

### 决策

1. 新增与 owner 授权、签名活路径闸**相互独立**的门：**首发资产范围**（`NetworkConfig.getFundingLaunchAssets()`，`null` = 全开）。`resolveFundingCapabilities` 统一过滤，不在范围内的 vendor 资产进 `rejected`（`not-launched`）。first-party USDC route 不受约束。
2. mainnet = `["USDT", "ETH"]`（USDT 仍受放量前白名单约束）；testnet = 全开，后续资产继续在 testnet QA。
3. 不删 manifest：manifest 是 owner 已批准的数据（含两网 tokenId），收窄是发布决策，不是批准撤回。
4. `isUnitWithdrawEnabled` 只表示「Unit 提现签名路径已在该网络留证」。mainnet ETH 充提闭环（web 外部钱包 + mobile 内嵌钱包各充、提一笔）通过后单独翻闸；翻闸只放出范围内的 ETH。
5. ETH 收款红框追加「到账为现货 UETH，不能直接作永续保证金，需先卖成 USDC」（`eth-credited-as-spot-not-perp-margin`）。依据：[account-abstraction-modes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes)（standard 模式 perp/spot 余额分离；unified 账户余额只为同资产计价仓位作保证金）、[portfolio-margin](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin)（抵押资产仅 HYPE / BTC / USDC / USDT）。
6. 退路：推广前 3 天 mainnet ETH 充提 QA 未全过 ⇒ 范围撤掉 ETH，只开 USDC；不出现「能充不能提」的中间态。

### 后果

- 放开一个资产 = 该资产 mainnet 充提留证后加进 `FUNDING_LAUNCH_ASSETS.mainnet`，manifest 与壳不动。
- 范围是编译期常量，mobile 放量需要发版；放量本就跟 QA 走，故不做远程配置（避免 `apps/server` 左右资金面 + 拉取失败的 fail closed 设计）。
- staging（testnet）资产清单与生产不同，推广截图须取 mainnet。
