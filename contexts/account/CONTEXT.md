# Account & Authorization

上游 Supplier context(`@sigla/account`)：拥有 Master/Agent Wallet、[[账户来源]]与能力谓词、Builder Fee 授权、Enable Trading 状态机、单账户不变量。向所有交易 context 发布极小契约 `TradingSigner { accountAddress, agentAddress, exchange, dispatchL1, isCurrent }`（每 (主账户, agent) 一份、唯一 nonce 源、nonce 冲突重试内置，ADR-0323）。mobile 本地钱包的密钥材料（助记词 / 私钥 / 备份 / 签名策略档）**不归本 context**，归上游 Supplier [wallet](../wallet/CONTEXT.md)：本 context 只消费它发布的签名器与静默档 key，HL 语义（谁是 master、谁是 agent）由本 context 独占。见 [CONTEXT-MAP](../../CONTEXT-MAP.md)、[ADR-0177](../../docs/adr/0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md)。

## Language

**主钱包（Master Wallet）**:
用户在 HL L1 持仓与结算的 EVM 地址，是其在 Hyperliquid 全部资产与历史的根权限。本前端仅在 `approveAgent` / `approveBuilderFee` / `usdSend` / `vaultTransfer` 等高权限 action 时调用主钱包签名。Web / 桌面上 master 是扫码配对的手机（[[配对手机签名器]]，ADR-0202 / ADR-0207），浏览器不持 master 私钥，每次 master 签名都是一条[[手机待签请求]]；mobile 上只有本地钱包（[wallet](../wallet/CONTEXT.md) 密钥金库的确认档 key），由活跃账户的[[账户来源]]决定（ADR-0182）。mobile 上 master 只签 user-signed action，且**每签先过原生 WYSIWYS 确认面 + user presence**（ADR-0177 决策 4 / ADR-0178，见[[本地钱包原生确认]]）；**必须是 EOA**——见 [[合约钱包不受支持]]。
_Avoid_: Agent Wallet、subaccount 钱包、登录态、API 凭证、合约钱包（Safe 等）

**账户类型（Account Type）**:
HL 主账户级的余额与保证金共享模式，产品三态为 Manual / Unified / Portfolio Margin；协议读态还兼容 legacy `default` / `dexAbstraction`，两者只读坍缩为 Manual，不作为新写目标。常规切换必须由 Master Wallet 走 user-signed `userSetAbstraction`：Manual→`disabled`、Unified→`unifiedAccount`、Portfolio Margin→`portfolioMargin`。Agent-signed `agentSetAbstraction` 只允许 legacy `default` 账户首次迁移，绝不作为选择器写路径或失败 fallback。读 hook 与写 command 由本 context 发布；Portfolio 只组合读投影，Perps 不拥有本账户级配置。官方协议：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint 。
**已知别名（同一概念的三种叫法）**：本 glossary 的权威名是 **Account Type**；代码里另有两种历史命名——`useAccountMode` / `AccountAbstractionMode` / `AccountModeSummary`（"mode" 一支）与协议层的 `abstraction`（`userSetAbstraction` 的字段名）；设计稿写作 "Account mode"。三者指同一事物。**用户可见文案一律用 Account Type**（复用 `account-type` msgctxt 的已有 msgid），代码命名的分叉不做重命名——改名 blast radius 大且无功能收益，记在此处让后来人知道是一个东西即可。
_Avoid_: 用 TradingSigner/Agent Wallet 做三态任意切换、先 agent 失败再 master fallback、把模式写入 PerpsExchangeRepository、由 Portfolio context 承载写模型、在 UI 文案里写 "Account mode" / 「账户模式」

**切换前置条件（Account Type Switch Requirements）**:
某一次 [[账户类型]] 切换（起点 → 目标）L1 要求先满足的条件：离开 Unified、离开 Portfolio Margin 或进入 Portfolio Margin 都要求无持仓 / 无挂单 / 无进行中 TWAP；进入 Portfolio Margin 另要求无借款、无 Earn 供给；Manual → Unified 无条件。进入 Portfolio Margin 还有资格门槛（账户价值或交易量），它不属于前置条件。前置条件**不在客户端预先拦截**——由 L1 拒单裁决，被拒后按本次起点 → 目标告知用户需满足的全部条件。实测口径见 SIGLA-1015 spike。
_Avoid_: 把 Portfolio Margin 下闲置余额的自动生息当成 Earn 供给、Precheck / 提交前自检、按 HL 拒单原文猜具体是哪一项未满足

**Agent Wallet**:
主钱包通过 `approveAgent` 在 HL 协议层授权的、**仅能交易不能转账**的子密钥；对应的 EVM 地址在 HL 链上以「主钱包的 agent」身份存在。私钥按壳分托管轨（Web / 桌面 = [[设备 agent]]，mobile = 密钥金库静默档，见 [[Agent 密钥托管]]），由 `AgentSource` port 供给——**agent 的选取 / 供给 / 「要不要新建」全在 port 后面**（`application/agentSource.ts`）。`selectAgent` 返回 `null` **就是**「得新建」，不再有第二个 `needsAgentCreation` 布尔与之对口径；壳层装配适配器，**没有 agent 源就注 `null`** ⇒ Enable Trading 停在带判别式的 `NoAgentSourceError`，不是裸 throw。本前端所有下单 / 撤单 / 调杠杆 / 调保证金 action 的签名身份。HL 文档原名为 "API Wallet"，本仓库统一改称 Agent Wallet 避免与旧 "API Key" 概念混淆。
**「我们的 agent」唯一性（关键）**：agent 永远是**我们本地控制的那把密钥**（Web / 桌面 = 本设备会话的设备 agent，mobile = 金库静默档 key，见 [[Agent 密钥托管]]），不是「链上恰好 alive 的某只 agent」。链上 `extraAgents` 只当**批准 / 存活 oracle**——回答「我这把 key 被 master 批了且没过期吗」。同一 master 的仓位可能是用别处的 agent（如官方 HL app 的 key）开的，那只 agent 链上 alive 但**我们签不了**，与本前端就绪无关。详见 [[交易就绪]] 与 [ADR-0013](../../docs/adr/0013-read-identity-vs-write-capability-and-locally-controlled-agent.md)。
**角色纯度（关键，ADR-0045）**：一个地址**要么 master 要么 agent，永不两栖**。agent 一律是另行随机生成的 key（设备 agent / 金库静默档），**不从 seed 派生**，天然不与 master 同址——否则把该地址当 master 时撞 HL「地址即 agent」→ [[钱包角色错误]]（testnet 实证：`0x0F47…926B` 既被 master `0x7fea…d824` 批为 agent、又被另一次登录当 master）。每个 master 配**独立**一把 agent（HL named agent 按「名字+master」唯一、且**官方禁复用 agent 地址**：注销后 nonce 状态会被 prune）。
_Avoid_: API Key、HSM 托管密钥、服务端代签账号、把链上任意 alive agent 误当成"我们的"agent、从链上 alive 列表"挑"一只 agent、用 origin-scoped localStorage 当 agent 批准的真源、**把 master 地址拿去 `approveAgent`**、**复用已注销/过期的 agent 地址当 master**

**撤销待办（Pending Revocation）**:
尚未确认失效的某次设备交易授权所对应的待处理事项；退出本机会话、收到提醒或短期签名请求过期均不代表该事项完成。实际撤销由对应主钱包确认；核实目标授权已撤销或自然失效后结束。
_Avoid_: 把通知送达当作撤销完成、把短期签名请求与撤销事项当作同一生命周期

**Builder Fee 授权**:
用户主钱包对本前端 builder 地址的一次性 `approveBuilderFee` 签名，授权 HL 撮合在该用户订单上抽取最多 N bps 手续费分给本 builder；未授权前订单的 `b` 字段会被 HL 拒绝。授权可被用户随时通过同样 action 重新签名为 0 来撤销。
_Avoid_: 平台手续费、HL maker/taker fee、推广返佣、链下分润

**Builder Code（订单字段）**:
HL 订单 action 中的 `b: { b: <builderAddress>, f: <feeTenthsBps> }` 字段；其中 `f` 是**无符号整数**、单位 **tenths of basis point**（如 `50` = 5 bps = 0.05%；nktkas SDK 注释「0.1bps，1=0.0001%」），perps 上限 100（0.10%），spot 上限 1000（1.00%）。⚠️ 占位名勿写成 `feeBps`——单位是 0.1bps 不是 bps，差一个数量级。只有在用户已完成对应 builder 的 Builder Fee 授权时该字段才会被 HL 接受。本前端**所有**下单 action 必须携带本字段，缺失即视作产品缺陷。字段唯一由本 context 的 `builderFeeField(network, { venue, side })` 组装（outcome 买单不带，HIP-4），交易 context 与 bot 只调它、不手拼 `{ b, f }`（ADR-0323）。
_Avoid_: 推广码、邀请链接、Referral Code、UTM 参数

**钱包托管形态（Wallet Custody）**:
`SessionWallet` 上的**单一判别式**——master 签名器的托管形态，由壳适配层填、domain 只读。**值域（ADR-0177，ADR-0207 §1）= `local | phone`**：`local` = wallet 密钥金库确认档签（mobile 本地助记词 / 导入私钥；另有 Web DEV / E2E 的 `DEV_AUTO_AUTH` 本地私钥 master，只进 DEV 构建）、`phone` = 配对手机签（Web / 桌面扫码登录：每签一条[[手机待签请求]]，手机原生确认面 + Face ID，浏览器不碰 master 私钥）。🔴 mobile 上 `SessionWallet` **只为能签 master 的来源构造**（[[账户来源]]的 `canSignMaster`）。它是**变化维度**；「能不能」的**读法**建模成具名谓词，收在 `domain/walletCapabilities.ts`：`signsSilently`（无钱包弹窗 = `local`；仍有本机确认面 + user presence，进度文案按相位不按类型）· `needsChainSwitch`（签前是否要切链；两者皆无活动链，恒假）· `canExportPrivateKey`（是否露导出入口 = `local`，走 wallet 的原生导出 view；`phone` 的私钥在手机金库里，浏览器无入口）· `canSpendOutsideApp`（两者皆假：外链无 gas、本 App 无外链转出界面，ADR-0160）· `signerProvesPresence`（签名器自证人在场，两者皆真）· `approvesOnPhone`（= `phone`，等待文案与「等待手机」弹窗用）· `canSignOnChainTransactions` / `canSignStakingActions` / `canSignAccountModeChange`（皆 = `local`；`phone` 签不了链上交易 / staking / `userSetAbstraction`，Web 改交接态，SIGLA-1800）。这几条能力今天都与 `custody` 100% 相关，故**不开成字段**（那是造一个不存在的变化维度）；将来真分家只改这一个文件、调用点一行不动。已退役的取值：`embedded`（SIGLA-1489）、`social`（Privy）与 `external`（外部钱包）（ADR-0207 §1，SIGLA-1706），连同 `SessionWallet.walletIndex` 与 `walletClientType === "privy"`，lint `wallet-custody/no-retired-custody-vocabulary` 全仓含测试拦回流。
_Avoid_: 在 `walletCapabilities.ts` 之外直接比较 `.custody`（lint error，白名单只此一个文件；两条闸的实现与白名单同住 `tooling/eslint-rules/wallet-custody.mjs`，捕获率红绿环 `pnpm arch:custody-fixtures`，#108）、把能力位开成 `SessionWallet` 字段、在 domain 里嗅探钱包字符串、把 `embedded` / `social` / `external` 或 `walletIndex` 带回仓内（**含测试**）

**DEV 本地主钱包广播 seam**:
`createLocalWalletSource` 默认仍是只签名、不可移动资金的本地钱包；只有 web DEV auto-auth 组合根显式注入 `LocalWalletTransactionRequest` sender 后，master 才能把 `eth_sendTransaction` 广播到当前环境的 HyperEVM RPC。sender 必须核对活动 chain ID、from 地址与交易十六进制字段；生产构建不注入该 seam，mobile agent 也不继承资金写能力。
_Avoid_: 让本地 agent 获得转账能力、在 account context 写死 HyperEVM RPC、未核对 chain/from 就广播、把 DEV 私钥路径带入生产构建

**Agent 密钥托管（Agent Key Custody）**:
[[Agent Wallet]] 私钥的托管轨，经 `AgentSource` port 多态，两壳各一轨、选取 / 对账 / 摘除 / 替换的状态机共用 `createPersistedAgentSource`（`infrastructure/agent-keys/persistedAgentSource.ts`），各壳只换托管与持久层：
- **mobile（ADR-0177）** = wallet 密钥金库的**静默档**，**`localSeed` / `importedKey` 两种可持 agent 的来源同一轨**。key **随机生成、不从 seed 派生、不备份**（派生会让恢复出同一 agent 地址，撞 HL agent 地址禁复用）；每 (master, network, 设备) 一把，named `sigla-mobile`，`valid_until` 180 天；换机 / 重装 / 云恢复后一律重新授权。adapter = `createVaultAgentSourceWith`（金库静默档托管，槽位索引存本机 KV、只存地址）；续期一律换新地址（`freshKeyOnRenewal`）。原 mobile 的 `agentKeyStore`（expo-secure-store 明文）与 `agentOverride` 旁路已删（SIGLA-1482），旧明文键冷启扫删。
- **Web / 桌面（ADR-0207 §5）** = [[设备 agent]]：本机生成的 secp256k1 私钥，用**非可导出的 AES-GCM `CryptoKey`** 包裹后存 IndexedDB，**持久键按设备会话** `sigla.deviceAgent.<network>.<sessionId>`——一条设备会话一把，每次登录换新 key，登出 / 被顶掉即整把删除，不跨会话复用。adapter = `createDeviceAgentSourceWith`（`infrastructure/agent-keys/deviceAgentSource.ts`，WebCrypto 托管），壳**只注入持久层** `RemovableAgentKeyStorage`（`idb-keyval` 只准进 `apps/web`）。配对时先只在内存生成、兑换出会话才落盘；未入金登录时这把 key 还没上链，启动对账不摘它（`retainUnregistered`），第一次开启交易授权的正是它；`valid_until` = 30 天，续期一律换新 key（`freshKeyOnRenewal`）。
两轨共同纪律：IndexedDB / KV 读取失败时可在当前 adapter 内复用已缓存 record，但**新建 / 替换 key 必须落盘成功才准进入 `approveAgent`**；失败则整个 Enable Trading 失败，绝不批准刷新即丢的内存-only key，也不回退明文。每次启动拿到权威 `extraAgents` 后由 `AgentSource.reconcileAgent` 对账；本地地址不在列表中即先从当前 source 摘除、再删除持久记录，状态保持 `NeedsApproval`，绝不揣着死 key 放行（`retainUnregistered` 的未上链设备 agent 除外）。**到期前 7 天翻 `NeedsApproval`**（GRACE）+ 拒单兜底映射。
🔴 **AES 包裹挡的是被动读取面（浏览器扩展 / devtools 社工），对能执行 JS 的主动攻击者零效果**——这句必须留着，别让后来人以为包裹等于安全。Web 的兜底是 agent 动不了资金、30 天到期、可从手机撤销。
撤销：🔴 **HL 没有独立的 revoke action**——撤销 = 同名 `approveAgent` 指向**零地址**（带短效 `valid_until` 后缀）：HL 当场移除该名字并释放名额；指向无人持有的随机地址只是顶替，新 agent 照占名额到到期 + 剪枝（testnet 实测，[`hl-agent-zero-address-removal/FINDINGS.md`](../../docs/spikes/hl-agent-zero-address-removal/FINDINGS.md)，SIGLA-1394）。Web 本机退出时，设备 agent 已上链才自动给手机发撤销请求（[[手机待签请求]]），从没上链的不撤（同名重批反而多挂一把短效 agent）；手机可远端登出电脑（ADR-0207 §6 及其修订）。
_Avoid_: 明文落 storage、多台设备共用一把 agent、跨设备会话复用 key、新建「撤销 agent」action（HL 无此 action）、复用已注销的 agent 地址、把 `idb-keyval` 拖进 `contexts/*`、宣称包裹能挡 XSS

**API Wallets**:
账户在 HL 上全部 named [[Agent Wallet]] 的读模型（`domain/api-wallets/apiWallets.ts`，SIGLA-1394）：链上 `extraAgents` 全量，每行标归属——本机（地址 = 本机 agent 地址）/ Sigla 电脑（地址对上本人设备会话，或名字是设备 agent 格式）/ 另一台手机（`sigla-mobile`）/ 浏览器钱包腿（`sigla-agent`）/ Sigla Bot（`sigla-bot`）/ 第三方；过了 `validUntil` 未剪枝的标已过期（不能交易、仍占名额）。这是 Sigla 唯一「管理别人的 agent」的地方，**只看与撤销，不生成 / 不授权第三方 agent**（2026-11-03 裁决：在 Sigla 里生成私钥交给第三方脚本违背「钥匙始终在你手里」，自动化需求归 bot / strategy，ADR-0232）。撤销 = 零地址同名 `approveAgent`（见[[Agent 密钥托管]]「撤销」），一次一把；mobile 由金库原生确认面签（金库对零地址撤销不设名字白名单：签出去的东西不给任何人交易权），Web 送手机一条 `revokeAgent` [[手机待签请求]]、签名回来由 Web 提交。有会话的 Sigla 电脑走设备登出（连会话一并结束），`sigla-bot` 走 Bot 委托撤销（金库只认带 attestation 的 `sigla-bot` 授权）。撤掉本机那把 ⇒ 刷新会话、对账后进 `NeedsApproval`。
**named agent 名额（以实测为准）**：文档写「1 unnamed + up to 3 named（子账户另各 2）」（[exchange-endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet)）；mainnet 实测上限 3、**随累计交易量上调**、满额**直接拒绝不淘汰**（`Too many extra agents for cumulative volume traded. Current limit is 3`），到期 agent 剪枝前仍占名额（约 36 min）；testnet 不强制（放行到 5）（SIGLA-1700，[`hl-named-agent-mainnet-cap/FINDINGS.md`](../../docs/spikes/hl-named-agent-mainnet-cap/FINDINGS.md)）。故前端**不硬编码上限、不预拦**，HL 拒绝时归类 `agentLimitReached`，两壳开启交易错误态与扫码登录「没有空位」页直达 API Wallets。
_Avoid_: 在 Sigla 里生成 / 授权第三方 API wallet、前端硬编码 3 个上限、用随机地址「撤销」来腾名额、把 API Wallets 当成设备管理（电脑会话归 users 设备页）

**配对手机签名器（Paired Phone Signer）**:
Web / 桌面的 master 签名器（[[钱包托管形态]] `phone`，ADR-0207）。Web 构造 user-signed action，交给配对手机在原生确认面上所见即所签，签名回传 Web 提交。Web 永远不持有 master 私钥。
_Avoid_: 远程钱包、把它说成 Web 内置钱包、Web 侧只发「意图」由手机构造 payload

**手机待签请求（Phone Sign Request）**:
Web / 桌面发起、送到手机等用户确认的一次 master 签名请求：开启交易、提现、转账、续期、撤销设备、撤销 API wallet（`revokeAgent`，SIGLA-1394）都是它。一次性，2 分钟过期，绑定发起它的设备会话；手机经推送或 App 内收件箱收到（ADR-0207）。
_Avoid_: 推送审批、远程签名（含义太宽）、和 Bot 的交易审批（M2）混用

**设备 agent（Device Agent）**:
每台 Web / 桌面设备自己的 named [[Agent Wallet]]，名称按设备独立、有效期与该设备的[[设备会话|users 设备会话]]同时到期，每次登录换新 key。登出设备 = 结束会话 + 在链上把这个名字同名批到零地址、当场移除（ADR-0207；零地址写法见 SIGLA-1394）。
_Avoid_: 多台设备共用一把 agent、复用旧 agent 地址

**合约钱包不受支持（Contract Wallet Unsupported）**:
智能合约钱包（Safe 等）**不能当 master**，且**拦在连接那一刻**，不等到 Enable Trading。协议事实：HL `/exchange` 鉴权是**纯 ecrecover、不认 EIP-1271**（testnet 实测：HL 把 recover 出的地址原样念回来当 `User`，而请求里根本没有这个地址；`signature` 只收 `{r,s,v}`，变长 hex 直接反序列化失败 ⇒ 线格式层面就没有合约签名的位置）。🔴 **拦在连接层的理由不是「签不了单」，是资金锁死**——充值 = 往 Bridge2 转 USDC，合约钱包完全做得到，而「连上 → 充值」中间**不经过任何签名**，钱按该地址记账后提现永远签不出。两层检测：**防线 1** = 连接那刻经 `targetChain` 的 public client 查 `eth_getCode`，不依赖钱包当前链（🔴 **EIP-7702 必须豁免**：Pectra 后 EOA 也能有 code `0xef0100 ‖ address`，仍能 ecrecover）；**防线 2** = 签完 POST 之前本地 ecrecover 自检，不等于 master 就中止绝不 POST——🔴 只能用 viem 的**工具函数** `verifyTypedData`（纯 ecrecover），**Action 版 `publicClient.verifyTypedData` 会走 1271/6492 上链验 ⇒ 合约签名验过、闸恒绿**。
_Avoid_: 裸判 `code !== "0x"`（误伤 EIP-7702）、用 `publicClient.verifyTypedData` 做这道闸、等到 Enable Trading 才拦、用登录证明绕过“不支持合约钱包 master”的资金安全边界、复用「连接被拒」的文案

**第一方用户会话（First-party User Session）**:
Sigla 自己的用户会话（SIWE 签发、按设备分的设备会话、Bearer token）**不归本 context**，归 [users](../users/CONTEXT.md)（ADR-0196 / ADR-0207）：本 context 只消费它给出的设备会话 id（Web 设备 agent 的持久键按它分），不签发、不校验会话。会话只是用户 API 凭据，**不是金融权威**——master 动作仍要 master 签名，agent 是否有效以链上 `extraAgents` 为准（ADR-0083）。`/api/builder/v1/sign` 的会话门 = users 会话 Bearer（ADR-0207 §8）。
_Avoid_: 在 account 里另建一套会话 / JWT、拿用户会话代替 master 签名、按会话判 agent 是否有效、匿名开放通用 `{method,path,body}` 签名器、把 builder secret 放进客户端

**登录会话（AuthSession）**:
account context 的**唯一真聚合**（对齐交易侧 `OrderSession` 的地位，ADR-0009/0055）——React-free 状态机，收编登录到可交易的全部编排：agent 选取（[[Agent Wallet]] 角色纯度；master 由壳直接给定，聚合不做选取）、agent 供给（每次命令至多新建一把）、「已批 agent 待钱包列表收敛」记录、带版本守卫的链上就绪刷新、Enable Trading single-flight 连签与命令生命周期（pending / step / error；全部并发调用复用同一 operation，直到 refresh settle 才解锁）。对外只发布 **`SessionState`** 判别联合：`Initializing`（会话来源加载中、身份未知）/ `SignedOut`（**确已未认证**，唯一该显「连接钱包」的态）/ `Preparing`（**已认证、master 尚未就绪**——master 句柄未到位 / 与壳声明的账户地址不符；登录后**绝不退化成 SignedOut 闪「连接钱包」**，ADR-0055 Addendum）/ `WrongRole` / `Resolving`（master 在场、就绪解析在飞）/ `NeedsApproval{missing}`（差 1~2 道授权，数据即连签序列）/ `Ready`。壳层（Web 配对手机 + 设备 agent / mobile 账户来源 / DEV 本地签名身份）只当**输入适配器 + 快照订阅者**，不得在 React 层二次编排或另造 status 词汇；跨壳交易门仍走中性 [[交易就绪|TradingGateKind]]，由 `SessionState` 派生。
**输入（ADR-0207 §1）**：`AuthSessionInputs = { providerReady, authenticated, masterWallet }`——壳直接给定本机的 master 签名器（Web = 配对手机，mobile = 金库确认档，DEV = 本地私钥），**AuthSession 不做 master 选取**，一台设备一次只登一个 master；agent 来自 `AgentSource` port（见 [[Agent 密钥托管]]），选取 / 对账上下文只收 `masterAddress`。**七态一态不加**。Web 切账户 = 重新扫码。
**mobile：按账户来源装配、一账户一实例（ADR-0177）**：输入是活跃账户的[[账户来源]]经 `MasterSignerProvider` port 产出的 master（`SessionWallet | null`）+ 静默档 `AgentSource`。master 直接作为 `masterWallet` 灌进输入——装配代码对两种来源是同一行、不分支。切换账户 = 作废旧实例（在途连签作废：在途调用方拿 `false`、之后的签名一律不再拉起——不借新账户的 master 签旧连签的下一道）→ 按新来源装配 → 新实例以链上 `extraAgents` / `maxBuilderFee` 为准刷新，本机缓存不当权威（离开期间被摘掉的 agent 切回即落 `NeedsApproval`）。「实例」是会话的作废边界，不是对象个数：聚合单例经 `disconnect` 复位全部本地裁决即一次换实例（SIGLA-1488，`AuthSession.accountSwitch.test.ts` 整机钉住）。**七态一态不加**。
_Avoid_: 在 React provider 里补状态机缺口（override/ref 贴膏药）、第二套对外 status 枚举、把 refresh 错误做成会吞掉 `Ready` 的全局 Error 态、agent 供给策略写进 UI mutation、绕过会话直接调 onboarding action、在聚合里重新引入 master 选取 / 多钱包仲裁

**钱包错误分类（classifyWalletError）**:
viem / 金库 / HL 三层错误在本 context 的**唯一**归类点（`domain/walletError.ts`），出**闭合枚举 10 档**：`userRejected｜chainSwitchFailed｜needsDeposit｜builderApprovalLimit｜extraAgentAlreadyUsed｜agentLimitReached｜nonceConflict｜agentInvalid｜contractWalletUnsupported｜unknown`（`agentLimitReached` = named agent 名额满，见 [[API Wallets]]）。壳只读枚举、用一张 `Record<Kind, MessageDescriptor>` 映文案（文案 catalog 落各壳，本 context 一个串不加）。原 `classifyApprovalError` 已折入。**拒签判 viem `UserRejectedRequestError` 类型，不裸判 `code === 4001`**；`nonceConflict` 重试由 signer 内置，覆盖所有 L1 写（`TradingSigner.exchange` 每个方法与 `dispatchL1` 都包「非 `TransportError` 的 nonce 冲突 ⇒ 重新取 nonce 重签重发一次」，ADR-0323 §4；多标签页各持一个计数器，同毫秒下单会撞，靠这层兜底）。
_Avoid_: 在壳里裸判 `error.name === "ChainSwitchError"` 之类（lint error，白名单同 `walletCapabilities.ts`）、第二处文案嗅探

**Enable Trading（开启交易）**:
把 master wallet 的 `approveAgent` 与 `approveBuilderFee` 两道 HL 授权坍缩成的**单一用户动作**——一次点击**按当前 [[登录会话|SessionState]] 的 `NeedsApproval.missing` 连签**（缺 agent→先 agent 后 builder fee；只缺 fee→只 builder fee），任一步拒签/失败即停在该步可重试。用户感知为「开启交易」一件事，而非两道授权。协议层仍是两个独立 action，仅 UI/交互层合并。是主钱包高权限签名的集中入口之一；Prediction 的同名授权流程属于另一协议与 context，不在本术语内。
**唯一真源 = [[登录会话|AuthSession]]`.enableTrading()`（account application）**：下单门 CTA、账户面 popover、说明窗皆经 `headless/hooks/useEnableTrading` 这一份平台中立薄绑定（连签流程与门裁决 `useTradingIntentGate` 分家，ADR-0108 决策 2：写入口只看门裁决三字段，连签成员只给授权 UI），禁在壳层各写一遍编排（行为漂移 = bug 来源）。`AccountContext` 由各壳 auth adapter 注入快照与命令；`TradingWriteIntentProvider` 通过 render seam 接收壳侧说明窗，内核不 import JSX 渲染器或 Lingui。命令本身是 single-flight：在途时重复调用返回同一 Promise，不重启授权；登出或换到另一个 master 时在途连签作废（调用方立即得 `false`，旧流程晚到的结果不回写、不再拉起后续签名），免得挂死的钱包请求一直占着位；停在等切链 / 等签名（含等手机确认）时，用户也可经 `cancelEnableTrading()` 主动放弃（同样作废，并复核链上态收窄 `missing`），签名一旦交出（submitting）就撤不回、取消为 no-op——web 说明窗挂「Cancel request」，mobile 暂未接入口；一次调用内 `provisionAgent()` 至多一次。按钮文案 helper 属壳层表现，留 apps/web。
_Avoid_: 拆成两个独立 CTA 让用户点两次、把它当成一次签名、误以为能合并成单笔链上 action、FOK 式全有全无语义、**无脑总是先 agent 再 fee（NeedsBuilderFee 时会重复弹 agent 签名）**、在 popover 与下单门各写一套编排

**交易写意图（Trading Write Intent）**:
用户通过按钮、菜单、行内编辑、快捷操作或图表手势等入口，表达要发起一个依赖 `TradingSigner` 的 HL 交易 action，包括下单、改单、撤单、调杠杆 / 保证金、仓位行动、TWAP 行动、Spot Repay 与 Lending Supply / Withdraw；它不包含充值、提现、转账、Vault、Staking 或 Prediction 等使用其他写能力的动作。处于 `NeedsApproval` 时，任何交易写意图都先进入 [[Enable Trading 说明窗]]；若在原动作最终提交前才失去 [[交易就绪]]，原确认流程随即作废，再进入说明窗，不叠窗、不保留待执行动作。授权成功后不自动重放原动作，由用户按最新状态重新表达意图。
_Avoid_: 所有写操作、仅下单、把充值 / 提现等 Master Wallet action 算作交易写意图、授权后自动续接或提交原动作

**TradingWriteAction（交易写动作）**:
一个 [[交易写意图]]入口的**成品动作**，也是交易写路径对壳的**唯一** interface（ADR-0108）：`{ disabled, reason?, isPending, run() }`。四个成员就是壳能知道的全部——门裁决（可表达 / 可提交）、动作侧裁决（有没有目标、输入合不合法）、in-flight、确认框决策，全部折在动作里；`run()` 恒安全，门没开时它自己打开对应门 UI（登录弹窗 / [[Enable Trading 说明窗]]）并返回 `{ ran: false, reason }`，不接收也不保存原动作。折叠工厂两版：纯核 `createTradingWriteAction`（逐行按钮，hook 调不了的地方）与 hook `useTradingWriteAction`（多接确认与跨 `await` 的门重验）；跨市场批量入口用 `combineTradingWriteActions` 组合成品，不重折门。落点是各交易 context 的 `headless/actions/`（Lending 当前为 `headless/useLendingWriteActions`）——**account 只发布契约与工厂，不知道任何具体写按钮**。完整写门与原始 `TradingSigner` 不向壳的业务面开放；被动生命周期观察者只消费 `useTradingGateKind()`，明确的 Enable Trading CTA 只消费 `useRequestEnableTrading()`，平台接线只经 `TradingWriteIntentAdapterProvider` 注入。

动作自己持有真实 mutation；壳只可注入按业务命令定型的确认与呈现（下单类写动作的结果是[[交易写回执]]，壳只呈现，不判定状态，ADR-0187）。打开编辑器或 sheet 统一走不接 callback 的 `useTradingWriteEntryAction()`，成功后壳再执行本地 UI effect，避免 per-context 再发布可注入任意副作用的第二套入口。

ADR-0115 / SIGLA-573：纯核也可由 React-free 订单运行时提供动态 verdict、同步 pending 所有权与确认意图租约。`TradingWriteIntentProvider` 的就绪租约直接订阅 AuthSession，失去 Ready 或切身份后永久失效；`TradingIdentity` 在同一接收边界推进代次，React 尚未发布的 A→B→A 也会使旧运行时失效。这里不新增最低协议授权分支，授权完成仍不自动重放。
_Avoid_: 壳里直接读门裁决的可表达 / 可提交两个布尔量、壳里自拼 `disabled`（`gate.canSubmit && !isPending && …`）、在写入口前另写一套就绪判断分支（`if (!ready) { 关窗; guard(); }`）、把 exchange repository 或 `TradingSigner` 拿进壳自己发写、授权成功后重放原动作

**交易写回执（Trading Write Receipt）**:
一次交易写提交（下单类 ADR-0187、非下单类 ADR-0311）的分类结果，由交易 context 产出、壳只呈现。四态 status：`notSent`（请求未发出，可安全重试）· `rejected`（HL 明确拒绝）· `accepted`（已受理）· `unknown`（结果不明，只引导核实、永不重发）。可带一个授权类 effect：`refreshAuthorization`（[[Builder Fee 授权]]被页外撤销）或 `invalidateAgent`（本次签名的 [[Agent Wallet]] 失效）——这两类拒单的识别属账户语义。反馈 code 闭合集归各交易 context。另带一个[[终局]]。见 ADR-0187 / ADR-0204 / ADR-0311；outcome 的「提交回执」是它在 outcome 票据里的实例。
_Avoid_: 壳调 `run()` 后自判 accepted / rejected / unknown、把「未发出」与「被拒」混成一态、壳自行识别 builder / agent 拒单、壳传入签名 agent 地址

**写回执处置（Write Receipt Disposition）**:
拿到一张[[交易写回执]]后，写确认面该怎么办，只有三种：`close`（已受理，关闭）· `retry`（未发出或被拒，留面可改可重提）· `verify`（结果不明，留面且禁止提交，只能核实或关闭）。由回执的 status 唯一决定，壳只执行不判定。见 ADR-0204。
_Avoid_: 各调用点自写 `status === "accepted"`、结果不明时关窗、把「未发出」并进「被拒」、用几个布尔拼处置

**终局（Finality）**:
一次下单类写提交在用户眼里「落到哪一步」：`filled`（已成交，含部分成交）· `working`（已受理但未成交：挂单、chase 已启动、TWAP 运行中）· `failed`（未发出、被拒或结果不明）。由交易 context 判定、随[[交易写回执]]给出，壳据此定触觉档。见 ADR-0204。
_Avoid_: 壳从反馈 code 反推是否成交、从触觉档反推提示严重度

**未决写尝试（Unresolved Write Attempt）**:
一次结果不明（`unknown`）的写提交，在弄清它到底有没有落地之前，对同一写目标（票据的市场 × 方向，或某个持仓）构成的锁：期间该目标不可再提交。一个写目标可同时挂多次尝试，任一仍未决即锁；每次尝试可带订单身份（cloid）。权威回读得出结论只结案**那一次**尝试，用户确认「已核实」清掉该目标全部尝试；切账户 / 切网络即作废；不跨重启。它是「结果不明永不重发」的承载者。登记与回读由 `runTrackedWrite` 统一编排。见 ADR-0204、ADR-0215。
_Avoid_: 靠弹窗 / sheet 的状态防重发、关窗即解锁、把锁落盘、给撤单 / 改杠杆也套这把锁、按写目标直接解锁（晚到的回读会解掉更新的尝试）

**动作输入就绪（Action Input Readiness）**:
某个 [[交易写动作]] 所必需的目标、用户输入和领域数据已足以评估该动作的状态；它与账户级 [[交易就绪]] 的签名能力是两个条件。某动作缺少必需输入只影响该动作，界面展示延迟不改变输入就绪，满足自身条件的其它动作仍可用。
_Avoid_: 全局行情就绪、用展示刷新状态判断能否交易、把签名授权与各动作必需数据混成一个就绪状态

**Enable Trading 说明窗（Signing Explainer）**:
[[Enable Trading]] 连签触发**之前**展示的一次性**透明度说明**，并在用户确认后继续承接签名进度 / 失败态：用大白话讲清这次要签的 1~2 道授权各是「为了什么」：授权 [[Agent Wallet]] **代你下单、从此免逐单签名**（且代理动不了资金），以及授权本平台收取**最高 0.05%** 的 [[Builder Fee 字段]]（明示数字，平台运营来源）。它是**信任开示，不是法务 gate**——不持久化「已同意」、不阻断。用户点「确认」后留在窗内显示签名进度，成功才关闭；失败统一在窗内展示并允许重试。`needsDeposit` 错误在窗内映射为充值激活引导，不直接透出底层 `User: 0x...`。**签名进度文案按相位、不按钱包类型**：`EnableTradingState` 带子相位 `switchingChain | awaitingSignature | submitting`，[[钱包托管形态]]的 `signsSilently` 只决定前两个相位是否显示，`approvesOnPhone` 决定等待文案是「在手机上确认」——按钱包类型静态二分是拿类型代理猜「用户此刻要不要动手」，**签名返回之后就是谎话**。

**只由明确用户意图触发**：用户主动点 Enable Trading 入口，或在 `NeedsEnableTrading` 时表达任何 [[交易写意图]]，立即打开且不先进入原动作的编辑 / 确认流程；页面进入该状态本身不自动弹窗。全局同一时刻只有一个说明窗实例；窗已打开或授权进行中时，后续写意图只复用该实例，不重启授权、不记录来源、不排队。关闭、失败或成功均不续接原动作。
_Avoid_: 做成必须勾选同意的法务/ToS gate、持久化用户同意、把 0.05% builder fee 藏成「平台手续费」糊过去、每道签名各弹一个窗、在 perps 下单门与账户 popover 各塞一套（须归 account 发布复用，对齐 [[Enable Trading]] 单一真源）、确认后立刻关窗再把签名进度 / 错误散落到按钮或外部 toast、进入 `NeedsEnableTrading` 就自动弹、嵌套或重复打开说明窗、保存 / 排队来源意图、**硬编码两步（NeedsBuilderFee 只签 builder fee 一道时仍展示「授权代理」那步、进度按钮标「2/2」）——展示的步数与进度计数须随 walletState 自适应（NeedsBuilderFee 只显示 builder fee 那道、标「1/1」），对齐本术语「这次要签的 1~2 道授权」**

**Lazy 下单门（Onboarding Gate）**:
本前端 order form 的具体 onboarding 交互：**不强制 wizard**，用户点「下单」时才检查 master 钱包状态、缺啥补啥（未登录→登录、未充值→Deposit、缺授权→Enable Trading），补齐后**不自动重发原单**，仅解锁买 / 卖让用户按当前价重新确认。下单面板的买 / 卖按钮在未就绪时 morph 成单颗全宽上下文 CTA。它是通用 [[交易就绪]]门的一个 UI 消费者，不定义其它 [[交易写意图]]入口的形态。对标 based.one 的 CEX-like 低摩擦体验（「点交易，剩下交给我们」）。下单门 UI 由各交易 context 调用本 context 的 Enable Trading 逻辑实现。
_Avoid_: 强制前置 wizard、未就绪时只把买/卖按钮置灰当唯一反馈、onboarding 跑完自动按旧价发市价单、把充值塞进状态机当第 7 个 state（充值是独立 Modal）

**交易就绪（Trading Ready）**:
HL 交易门控的 `Ready` 态，判据是**我现在真能签依赖 `TradingSigner` 的 HL 交易 action** = `TradingSigner` 可构造 = master 在场 + **我们的** agent（[[Agent Wallet]]）已链上批准且未过期 + builder fee 已批。它**不等于**「链上存在某个 alive agent」——后者可能是别处的 key、我们签不了。`Ready` 是所有 [[交易写意图]]可继续的统一判据，不按 action 拆分最低协议能力；未就绪时下单门 morph 成单颗「开启交易」CTA（见 [[Lazy 下单门]]）。与[[读账户身份]]解耦：读身份先到（连接即有），交易就绪后到（授权后才有）；Prediction 有自己的交易门，不复用本状态。
_Avoid_: 用「链上有 alive agent」当 Ready、用 `canTrade` 门控只读数据显示、显示买/卖却其实签不了（幽灵 Ready）、把 Ready 判定散到 React provider 里二次裁决

**账户状态面（AccountPopover）**:
Header 右侧账户入口承载的 Account context **快捷操作菜单**（非管理面）：Ready 态只放高频入口——master 地址 + copy、Deposit、Withdraw、跳 [[账户管理页]] 的「设置」、Logout；WrongRole 拦截并提示换 master 钱包。低频/只读的**账户管理明细**（agent 地址、Builder Fee 授权 bps、Revoke、网络）一律归 [[账户管理页]]，popover 不重复承载。它**不是** onboarding 的主驱动（那是 Lazy 下单门的职责），也**不是**账户管理面；三者（下单门 / popover / 设置页）复用同一套 Enable Trading 逻辑与 [[登录会话|SessionState]] 真源。
_Avoid_: 让 popover 主动推着用户走完充值/授权、在 popover 与下单门各写一套授权逻辑、把它做成 6 状态向导、把账户状态 UI 当成 app layout 私有组件、**在 popover 里重复设置页的只读状态/Revoke、挂指向旧路由（/account/v2、/keyManagement/v2）的死链**

**账户管理页（Settings / Account Management）**:
`/settings` 单页，账户**低频管理与只读明细**的唯一归宿：`NetworkSection` + `WalletSection`（master/agent 地址 + SessionState 状态）+ `BuilderFeeSection`（当前授权 bps + 默认费率 + Revoke）。[[账户状态面|AccountPopover]] 的「设置」入口指向它。与 popover 的分工 = **高频操作在 popover、低频管理/明细在设置页**，同一信息不两处都放。
_Avoid_: 把设置页明细复制进 popover、断开/切换钱包逻辑搬进设置页（仍走 popover 的 Logout）、给它做 sub-route 向导

**本地钱包私钥导出（Local Wallet Key Export）**:
master 私钥的自托管逃生口，只对 [[钱包托管形态]] `canExportPrivateKey` 为真的 master 露出（= `local`，即 mobile 本地钱包）；导出走 wallet 的**原生导出 view**，私钥不进 JS（[[账户来源]]的 `canExportKey`）。Web / 桌面的 master 在配对手机金库里（`phone`），浏览器不渲染导出入口——要导出去手机上导。与交易门控**完全解耦**：卡死态（如 [[WrongRole]]）同样可导出，恰是逃生口的主用例（ADR-0044 的这条结论不变）。
_Avoid_: 把私钥读进 JS、在 Web 上做导出入口、把导出挂到下单就绪之后（卡死态用户反而导不出）

**读账户身份（Read Account Identity）**:
account 向交易 context 发布的**只读身份**——「当前主账户地址」，在连上 master wallet 即可得，**不依赖** Enable Trading / agent / builder fee。与写契约 `TradingSigner`（要 agent 才存在）并列但解耦：交易 context 拉持仓 / 余额 / 挂单 / 成交（公开 `/info` 查询）只认本身份；只有真正发 action（下单 / 撤单 / 改杠杆）才用 `TradingSigner`。二者地址值相同，但**就绪时机不同**（读身份先到，写身份后到）。
**账户 = master 地址**：Web / 桌面 = 扫码时手机上选定的那个账户（切账户 = 重新扫码，ADR-0207 §3）；mobile = [[活跃账户]]。
_Avoid_: 把读身份和 `TradingSigner` 合成一个对象、让读查询等 signer、用 agent 地址当读身份（读身份永远是 master）

**恢复身份（Restored Identity）**:
冷启时从本设备上次登录的记录中恢复、**尚未经钱包栈回水确认**的[[读账户身份]]——内容只有地址（及进入它的方式），不含任何凭据、不含任何金融数值。它是对「这台设备上次是谁登录的」这条历史事实的乐观复用：**可用于读，不可用于签名**。回水到达即裁决——确认则原样转正，否定则该身份作废、记录清除。与之对称的否决项是**金融数值绝不乐观**：净值 / 持仓 / 订单不从本地恢复，因为陈旧数字会被当作真实资产状况，误导成本高于少看一瞬骨架；金融状态的权威源只有 Hyperliquid L1。详见 [ADR-0141](../../docs/adr/0141-optimistic-restored-identity-not-optimistic-financial-values.md)。
_Avoid_: 拿它去选签名器或合成 [[登录会话]] 输入、顺带恢复净值 / 持仓 / 挂单、把它当作登录凭据、给它设过期时间（有效与否只有回水说了算）、登出后留着不清

**身份来源（Identity Provenance）**:
一个已认证身份**从哪来**的判别：`restored`（本设备本地恢复，待回水确认，即 [[恢复身份]]）| `live`（已经钱包栈回水确认）。它是**来源**而非阶段——对所有「拿地址去读」的消费点两者等价（地址就是地址），只有签名路径需要区分。刻意不做成新的身份状态：多一个状态会逼每个消费点多一条分支，而消费点各自发明分支正是「已登录冷启闪『连接钱包』」那类缺陷的成因。
_Avoid_: 把它升格成第五个身份状态、在读路径上按它分支、用它表达「加载进度」、让不需要区分的消费点被迫穷尽它

**本地收藏集合（Device-local Favorites Set）**:
Perp/Spot 收藏是**设备本地偏好**，不属于账号域：web 与 mobile 各用平台 storage 持久化，按 network 与市场 context 的稳定 key 隔离；登录、登出、切账户不迁移、不合并、不清空。没有远端 adapter、FIFO 同步队列、D1 或第一方用户身份；不承诺跨设备同步，清除站点/App 数据可能丢失。市场 context 继续拥有 Perp `coin` / Spot `wsCoin` 等 key 语义，壳只负责平台 storage 接线。详见 ADR-0093 与 #123。
_Avoid_: 把收藏重新挂到登录账号、静默承诺跨设备同步、让 Perp 与 Spot 共用同一个集合、用展示名充当持久化身份、为本地偏好引入后端用户体系

**主账户视图（Master Account View）**:
本前端用户唯一可见的账户上下文，对应其 HL Master Wallet 的 HyperCore 账户。所有持仓 / 余额 / 历史 / 资金费 / Builder Fee 授权状态均以该账户为唯一维度呈现(跨 perps / spot / vault / staking 全产品)。HL 协议层存在的 named subaccount 与 isolated 仓位底层的隐式 subaccount 一律**不暴露**到 UI。
_Avoid_: 暴露 named subaccount、named subaccount 切换器、跨账户 USDC 转账 UI（注：在多个[[已保存账户]]之间切换**不是**本条禁止的「账户切换器」——那是换一个 master，主账户视图仍只有一个，见 [[账户切换]]）

**隐式 Isolated Subaccount**:
HL 协议层每个 isolated margin 仓位在底层都是一个独立 subaccount，由 HL 自动创建与计费。本前端**仅作为协议事实承认其存在**，不在 UI 中给用户「这是子账户」的概念暴露——用户感知的就是「一个 isolated 仓位」。domain 与 hooks 不感知该层结构。
_Avoid_: 给用户看 isolated 仓位的 subaccount 地址、做隐式 subaccount 资金面板、把 isolated 仓位列为「子账户列表」的一项

**单账户上下文（Single Account Context）**:
全 context 的硬性架构不变量：所有 use case / repository / hook / store **不接收** `accountAddress` 参数，永远默认主账户。该不变量是隐藏派 subaccount 策略在代码层的体现，任何引入「账户切换」「按账户分页」「跨账户对比」需求时必须先在 CONTEXT 推翻本术语再动代码。
**与多账户的关系（ADR-0173）**：[[账户切换]]**不推翻**本不变量——同一时刻仍只有一个[[活跃账户]]，「主账户」这个指针整体换掉，use case / hook 依然不收 `accountAddress`。被推翻的只有 ADR-0058 §4「单一活跃身份 = 本机只有一个已登录身份」那半句：本机可**记住**多个，**活跃**的仍只有一个。「按账户分页」「跨账户对比」「多账户同时在线」仍属本条禁止范围。
**地址源（关键，不要再搞错）**：这个唯一主账户地址 = 已连接的 **Master Wallet 地址**（auth context 在连上 master 的那一刻即可得），**不是** `TradingSigner.accountAddress`。`TradingSigner` 携带的是同一个地址，但它要 agent 授权才存在、是**写路径**身份；**只读账户数据（[[读账户身份]]）绝不等 signer 建好**——否则未开启交易时 Available to Trade / 持仓全空（与官方 HL 行为相悖，曾是真实 bug）。
_Avoid_: hook 签名出现 `accountAddress: string`、为 named subaccount 预留参数、`AccountContext` 抽象提前引入、**把只读查询的地址绑死到 `TradingSigner`（写身份）上**

**账户来源（Account Source）**:
mobile [[已保存账户]]上「本机凭什么进入这个账户」的判别联合，二元（ADR-0177，ADR-0182 决策 1，SIGLA-2077 修订）：`localSeed { vaultId, index }`（wallet 本地助记词派生的第 `index` 个地址）· `importedKey { vaultId }`（wallet 导入私钥）。观察账户（`watch`）已于 SIGLA-2077 删除。合成稿 [SIGLA-1476](https://linear.app/forsigner/issue/SIGLA-1476) 原定六元（另含 `social` / `linkedDesktop` / `external`）与「主钱包离线只对 external」——ADR-0182 把社交 / 外部 / 关联桌面**彻底删除**（不是只藏入口）后，mobile 不再有「主钱包离线」。能力位是 **domain 具名谓词、不开字段**（与[[钱包托管形态]]同一手法，调用点读意图不读判别值）：

| 谓词 | localSeed | importedKey |
|---|---|---|
| `canSignMaster` | ✓ | ✓ |
| `canHoldAgent` | ✓ | ✓ |
| `canBackup` | ✓ | ✓ |
| `canExportKey` | ✓（原生 view） | ✓（原生 view） |

二元下两种来源都持有 key，谓词恒真，保留是为了将来加来源时只改一处；全部能力只有一条结构事实——本机金库里有没有该账户的 key；实现不再立能力表，各谓词都从这一条读出，谓词名保留调用点的意图。
签名身份统一：**交易 action 一律由本机 agent（wallet 静默档）代签；master 只签 user-signed action**（批准 agent / builder fee、提现、转账、vault / staking 资金动作），且每签先过[[本地钱包原生确认]]（同一件事的多签一面确认、一次 presence）。可在本机 [[Enable Trading]] 的来源受**顺序硬门**约束：先 ≥5 USDC 到账，再两签（未入金地址的一切 `/exchange` action 都被 HL 拒，`needsDeposit` 映射已有）。本地钱包来源的收款 / 入金入口另受 wallet 的「资金入口硬门」（未备份不展示收款地址）。
**收款入口（Receive Access，SIGLA-1483）**：`receiveAccess({ account, savedAccounts, localWallets })`（`domain/saved-accounts/receiveAccess.ts`，纯函数）是入金入口的唯一判官——`canBackup` 的来源按 `vaultId` 找本地钱包：元数据未读回 ⇒ `pending`、找不到 ⇒ `walletMissing`（fail closed）、`!isBackedUp` ⇒ `backupRequired`（壳弹回该钱包的备份屏，备份完回到收款屏）；否则 ⇒ `open`，路径按 `RECEIVE_ROUTES` 顺序（Arbitrum USDC → Unit → 本机另一账户 → HyperEVM USDC）列出，「本机另一账户」只在列表里另有 `canSignMaster` 的账户时列出（能走到 `open` 的来源都能签 master，桥入项不再按来源过滤）。派生账户共享 vault 的备份状态。mobile 的收款屏与 Deposit 屏（交易页入口直达）都过这一道门。
实现 = `domain/saved-accounts/accountSource.ts`（五个谓词，`Record<AccountSourceKind, …>` 由 tsc 管穷尽）；master 签名器经 `MasterSignerProvider` port 按来源产出（`createMasterSignerProvider({ local })`，`localSeed` / `importedKey` 同走 `local` 适配器；适配器给出的地址与账户不符同样 `null`）。来源判别值上的**取数**（`source.kind === "localSeed"` 后读 `index`）是数据收窄，不是能力判定。
_Avoid_: 把能力位开成字段、在谓词文件之外比较来源判别值、从 seed 派生 agent、让某个来源的 master 直签交易 action、把社交 / 外部钱包 / 关联桌面加回 mobile 来源（ADR-0182 否决）

### 本地钱包原生确认（Native Confirmation）
本地钱包（`local`）master 的每一次签名只经 wallet 的[原子批签](../wallet/CONTEXT.md) `confirmAndSign`（ADR-0178，SIGLA-1504）：句柄 `createVaultMasterWallet` 带 `nativeConfirmation`，**不亮任何 JS 确认面**；确认面是原生整屏渲染 Rust preview，JS 只交 payload。一件事的整批 payload 必须在确认**前**一次构建好：[[Enable Trading]] = 两个单调递增的 nonce + 确认前时刻的 `agentName` + 按刷新结果决定是否含 builder fee，HL typed data 由 SDK「干跑」截取、原生签完后同参同 nonce 回放，只对 digest 完全相同的 typed data 交出预签名（`presignedUserAction.ts`）；agent 撞号（`extraAgentAlreadyUsed`）⇒ 整批作废、换新 agent、重新确认，不在同一批内换内容。`eth_sendTransaction` = 确认前读好 nonce（pending）/ gas / fee 的完整交易单步批，广播失败不自动重签（重试 = 重新确认）。CCTP 入金走 wallet 的 [CCTP 入金意图](../wallet/CONTEXT.md)（`nativeConfirmation.sendCctpDeposit`），不再自己拼 EIP-3009 授权与桥 calldata；提现（分离账户需 spot→perp 补足时 = `[UsdClassTransfer, Withdraw|SendToEvmWithData]` 两步一批，SIGLA-1508）/ 转账 / staking / 账户模式 = 1–2 步批。整批签名按序广播，中途失败即停、余下签名丢弃。策略拒签 ⇒ `SigningPolicyRejectedError`（mobile 谓词 `isSigningPolicyRejected`，preDispatch，不归 userRejected）；原生面上取消 ⇒ viem `UserRejectedRequestError`（4001）。
_Avoid_: 本地钱包再亮一层 RN 确认面（被攻破的 JS 有处可演）、确认后再现取 nonce / 现算 `agentName`、同一批内换 agent 地址、自己拼 HL typed data 与 SDK 双份编码

**账户名 vs 助记词名（ADR-0181，SIGLA-1528）**：助记词名归 wallet 的本地钱包元数据（默认「Recovery phrase N」，建 / 导入助记词时由 wallet 起，导入可选填）；账户名归 account 的已保存账户 `nickname`，入列时按 `domain/saved-accounts/accountNaming.ts` 自动命名——派生「Account {index+1}」· 导入私钥「Imported Account N」（用户填了用填的）。建钱包不再命名；已在列表的账户昵称永不被入列改名。


**钱包（Wallet）**:
mobile 上本机的**整套**内置钱包：全部[[助记词]]、导入私钥及其账户的总和。[[重置钱包]]的对象就是它；云备份开关也是钱包级（一个开关覆盖全部，含今后新增）。web 不建模钱包（单账户，dApp 语义）。
_Avoid_: 用「钱包」指一粒助记词（那是[[助记词]]）、把钱包叫「账户来源」（来源是判别值）

**助记词（Recovery Phrase）**:
mobile 上一粒助记词及其派生出的账户——唯一成组的来源。有名字（默认「Recovery phrase N」，N 只增不减，可改名），整组可删除（连同其全部账户）；组内的派生账户只能[[隐藏账户|隐藏]]、不能单独移除。分组只在备份与恢复页呈现，账户切换页是平铺列表、各行标注来源类型。账户名默认「Account N」（按助记词各自计数）。
_Avoid_: 叫它「钱包」或「Wallet N」、给非助记词来源建组、在组内单独移除某个派生账户

**添加账户（Add Account）**:
账户切换页的唯一入口，下分：**Create account**（有助记词时默认在现有那粒内派生下一个账户，名字预填「Account N」可改，有多粒时选归属，立即成为[[活跃账户]]；没有助记词时新建一套；「Use a separate recovery phrase」另起一套）· **Import wallet**（进导入页再分段选助记词 / 私钥）· **Restore from iCloud**（仅在云端有本机缺的已备份钱包时出现，副标题带数量）。mobile 不提供社交登录、外部钱包、关联桌面。本机无账户时的首次使用入口 = 新建 / 导入助记词 / 云恢复（发现云备份时恢复排第一）。
_Avoid_: 把派生藏在助记词管理深处、新建账户时复用已隐藏的索引（取消隐藏只在助记词详情里）

**已保存账户（Saved Account）**:
本设备记住的一个可进入的 HL 账户：**一个 master 地址** + 进入它的方式 = 它的[[账户来源]]（实现 `SavedAccount.source: AccountSource`；mobile 落盘 schema v2，已删来源的条目解码时丢弃，v1 与旧「上次登录身份」键不再读——ADR-0182 决策 5 不迁移、不留兼容层），外加纯本地的展示元数据（昵称、加入时间、最近使用时间）。身份键 = master 地址：同一地址只有一条，不论从哪条路进来；添加一个已在列表里的地址 = 切换过去，不新增。条目数有上限。它不是凭据——凭据（wallet 密钥金库里的助记词、私钥与 agent key）留在金库里，列表只引用。一粒助记词派生的多个地址 = 多条 `localSeed` 条目共享同一 `vaultId`，各自占上限。删除本地钱包来源的账户**不销毁 seed**（删除钱包是 wallet 的显式命令）：`localSeed` 账户不能移除、只能[[隐藏账户|隐藏]]，随所属[[助记词]]整组删除；`importedKey` 账户的地址就是整个本地钱包，不能只移除账户——拒绝（`deleteWalletRequired`），壳把同一位置的入口换成「删除钱包」（SIGLA-1485）。删除 = 本设备遗忘（删本机 agent key 与本机态、移出列表），**不在链上撤销 agent**。详见 [ADR-0173](../../docs/adr/0173-mobile-saved-accounts-and-switching.md)。实现 = `domain/saved-accounts/savedAccount`（去重 / 上限 / 落位规则）+ `createSavedAccountRegistry`（列表 + 活跃指针的单一持有者，经 `SavedAccountStore` port 同步读写，KV 适配器在壳）。三元来源都没有可失效的登录会话，「需重新登录」标记随社交来源一并删除。
_Avoid_: 以钱包连接或会话为键、把凭据或金融数值存进列表、删除时顺带链上撤销 agent、把它和 HL named subaccount 混为一谈、称作「子账户」、把「本地钱包」与「钱包」混用（「本地钱包」专指 wallet context 的密钥实体，「钱包」是本机整套内置钱包）

**隐藏账户（Hidden Account）**:
[[助记词]]派生账户上的展示状态：不出现在账户切换页，key、备份、资金都不变，在助记词详情里可取消隐藏。至少留一个可见账户；隐藏活跃账户 ⇒ 落到最近使用的另一个可见账户。隐藏状态随云备份恢复。资产汇总只算可见账户；[[重置钱包]]清单与云备份照常包含隐藏账户。存量里被移出列表的派生地址即视作已隐藏。
实现（SIGLA-1547）= [[已保存账户]]条目上的 `hidden: boolean`（只有 `localSeed` 可为真；落盘缺省读作可见）+ `domain/saved-accounts/savedAccount` 的 `hideSavedAccount` / `canHideSavedAccount` / `visibleSavedAccounts`（切换页列表与跨账户汇总的唯一口径）+ 账户切换命令的 `hide` / `hideGate`（隐藏活跃账户 = 一次切换，过同一道前置闸）。条目留在列表里，故照常占已保存账户上限、照常进重置清单；派生上限与「下一个索引」由 wallet 的本地钱包元数据算，隐藏不碰它们。列表不变量：非空时至少一个可见、活跃账户恒可见——落位一律跳过隐藏账户；万一可见账户被删光，取消隐藏最近使用的那个并落到它上面（取消隐藏入口不在切换页，全隐藏 = 卡死）。隐藏账户不能被切换过去（`hiddenAccount`）；再次导入命中一个隐藏账户 = 用户要用它，取消隐藏再切过去。取消隐藏（SIGLA-1548）= `unhideSavedAccount` + 切换命令 `unhide`：只翻回可见，活跃账户与会话不动、不过闸；入口只在 Backup & recovery → 助记词详情的组内账户列表。
_Avoid_: 把隐藏当删除（不动 key、不出备份）、新建账户时回填已隐藏的索引、隐藏最后一个可见账户、汇总 / 列表自己按 `hidden` 过滤（走 `visibleSavedAccounts`）

**活跃账户（Active Account）**:
[[已保存账户]]中**此刻**作为[[主账户视图]]的那一个；同一时刻恰好一个或没有（列表为空 = 未登录）。全部读路径（[[读账户身份]]）与写路径（[[登录会话]]）都只认它。冷启恢复为上次的活跃账户；活跃账户被删除时，自动落到**最近使用**的另一个。**最后一个账户不可移除**（先添加另一个）——列表回到空只有[[重置钱包]]一条路。
_Avoid_: 多个账户同时在线 / 同时收推送、删除后留下「有列表但无活跃账户」的悬空态、让任何 context 绕过它直接持有某个账户地址、靠移除最后一个账户「登出」

**重置钱包（Reset Wallet）**:
清空本机整套[[钱包]]（全部[[助记词]]、导入私钥、账户）与设置、回到首次使用的唯一出口。执行前逐项列出本机每粒助记词 / 每个账户的可找回性（已云备份 · 未备份 → 就地备份或导出私钥），用户勾选知情 + 一次 user presence 后执行。**不删云备份**，重置后可从中恢复。
_Avoid_: 重置时顺带删除云备份、链上撤销 agent、未列出未备份项就放行

**账户切换（Account Switch）**:
把[[活跃账户]]换成另一个[[已保存账户]]的单一应用层命令：旧账户的会话、推送订阅与在途授权全部作废，新账户的身份就绪前不渲染任何旧账户数据；**免重新认证**（两种来源都没有登录会话可切，身份就是列表里那一条）。切换前若旧账户有正在本地驱动的下单进程（如 Chase）或在途写动作，须先结束或经用户确认放弃。添加新账户 = 写入列表 + 切换过去，**不登出当前账户**。实现 = `createAccountSwitcher`：进切换态（`publishedAccount()` 恒空，身份未定）→ 作废旧 AuthSession → 切活跃指针并刷新「最近使用」→ 回 idle。新建本地钱包账户同归此命令（`createLocalWallet`，SIGLA-1483）：过闸 → 满额先拦 → wallet 命令在密钥金库里生成助记词（设备安全门不过 ⇒ `rejected`、金库零写入）→ 入列为 `localSeed` index 0、成为活跃账户并起本机昵称；壳拿 `vaultId` 立即进备份流程。导入（`importLocalWallet`：助记词 / 私钥句柄来自原生输入 view，JS 不经手秘密）与派生（`deriveLocalAccount`：同一粒 seed 的下一个索引，共享 vault 与备份态）同一形状（SIGLA-1485）：过闸 → 满额先拦 → wallet 命令动金库 → 地址已在列表 ⇒ 切过去（`existing`），否则入列（助记词 = `localSeed`、私钥 = `importedKey`）并成为活跃账户；导入私钥回报 `backupRequired`（壳立即进备份流程）。从云备份恢复（`restoreFromCloud`，ADR-0183 决策 6：一次密码恢复全部，密码句柄来自原生密码输入 view）同一形状：过闸 → 满额先拦 → wallet 命令打开云端全部条目、落金库 → 恢复出的账户带备份里的账户名与隐藏状态逐个入列（已在列表的跳过），第一个可见的新账户成为活跃账户；全在列表 ⇒ 切过去（`existing`）；列表中途满了 ⇒ 余下回报 `skipped`（金库里已有）；伪造 / 篡改的云端条目被拒、回报 `rejectedEntries`；错误密码等业务拒绝原样回报、什么都不变。agent 不在备份里，恢复出的账户照链上重查落 NeedsApproval、要重新开启交易（builder fee 在链上，不用重签）。删除本地钱包（`deleteLocalWallet`）：名下账户的删除会动到活跃账户时先过闸 → wallet 的删除前备份检查不过 ⇒ `rejected`、金库与列表都不动 → 一次认证销毁全部 key 与 seed → 名下仍在列表里的账户整批本机遗忘。前置闸 = `gate()`（SIGLA-1437）：在途写动作数自写意图门的 `captureReadiness` 租约（`createTradingWriteAction` 必填此键，放行到结局落定即在途，`createInFlightWrites` 计数）⇒ 拒绝（`writeInFlight`），压过 Chase；本机活跃 Chase（壳合成 perps + spot runner 的 `ChaseSessionsPort`）⇒ 须带 `stopChaseSessions` 确认，确认后先被动停机再切；过闸后经 `resetAccountSurfaces` 收起打开的 sheet 与排队 / 在屏的反馈 toast。进入添加账户流程前在入口处 `passGate`。删除（`remove`，SIGLA-1438）同归本命令：移出列表 → `forgetLocalState` 删本机 agent key 与本机态 → 删活跃账户则落到最近使用的另一个；只有删活跃账户过同一道闸（`removalGate`），删非活跃账户不碰活跃会话、不过闸。本地钱包命令（新建 / 导入 / 派生 / 恢复 / 删除 / 重置）是「金库元数据先落盘、已保存账户后入列 / 移除」两步：要「本地钱包 × 已保存账户」一致快照的读者（云备份静默同步）经 `whenLocalCommandsSettled` 在整段编排完的那一刻取，中途取会把还没入列的账户当成无名可见（SIGLA-1564）。
_Avoid_: 切换时登出旧账户、让旧账户的成交 toast / 在途结果落到新账户界面、各 context 自己监听「地址变了」各自清理（清理归切换命令统一编排）、切换中途允许发起写动作
