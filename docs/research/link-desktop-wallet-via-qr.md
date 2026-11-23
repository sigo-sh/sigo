# 调研：扫码关联桌面钱包（桌面 master 授权 agent 给手机）

- Linear：SIGLA-1461（父 map SIGLA-1456「mobile 内置钱包技术路线」）
- 日期：2026-10-16
- 判官：HL 官方文档（各条结论附 URL）；Based / HL 官方前端 bundle 为「实际行为」证据；本仓 `contexts/account/CONTEXT.md` 为次级源。

## 0. 一句话结论

**Based 与 HL 官方 app 的「Link desktop wallet」都是「秘钥搬运型」——桌面生成 agent 私钥、master 签 `approveAgent`，QR 里直接装 agent 私钥让手机导入。** Sigla 不该抄这一点：手机已经有 Keychain 本地 agent key（ADR-0058 方案 B），应改成**「公钥授权型」**——手机出示 agent 公钥，桌面 master 签 `approveAgent`（缺 builder fee 时顺手签 `approveBuilderFee`）直接 POST HL，手机用 `userRole(agentAddress)` 发现 master、再用 `extraAgents(master)` 确认存活，**全程零后端**。私钥永不离开手机，QR 被截获无害；钓鱼 QR 的唯一防线是桌面侧「展示 agent 地址 + 设备名 + 指纹并要求二次确认」，这一点两种拓扑都躲不掉，但公钥型把危害上限压在「只能交易、不能提款」。

## 1. HL 协议事实（判官）

| # | 事实 | 出处 |
|---|---|---|
| P1 | API wallet（文档又称 agent wallet）由 master 通过 `approveAgent` 授权，**只用于签名**；查账户数据必须传 master 地址，传 agent 地址会得到空结果。 | [nonces-and-api-wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets) |
| P2 | `approveAgent` 字段：`hyperliquidChain` / `signatureChainId` / `agentAddress` / `agentName`（可选）/ `nonce`。**一个账户 1 把 unnamed + 最多 3 把 named**（每个 subaccount 另加 2 把 named）。名字后缀 `valid_until {timestamp}` 设到期，**最多 180 天**。 | [exchange-endpoint#approve-an-api-wallet](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet) |
| P3 | **同名顶替**：发 `approveAgent` 带已存在的名字 → 旧 named agent 被注销；发 unnamed → 旧 unnamed 被注销。注销 / 过期 / 账户没钱 三种情况 agent 及其 nonce 状态会被 prune；**强烈建议不复用 agent 地址**（nonce 集被 prune 后旧签名可重放）。 | [nonces-and-api-wallets#api-wallet-pruning](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets#api-wallet-pruning) |
| P4 | nonce **按签名者**（agent 地址）独立跟踪，每地址存最高 100 个；手机 agent 与桌面 agent 互不抢 nonce。 | 同上「Hyperliquid nonces」 |
| P5 | `approveBuilderFee` **必须由 master 签，不能由 agent 签**；builder 需 ≥100 USDC perps 权益且为 standard 账户模式；用户最多同时批 10 个 builder。 | [trading/builder-codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes) |
| P6 | `approveBuilderFee` 字段：`maxFeeRate`（百分比字串如 `"0.001%"`）/ `builder` / `nonce` + chain 字段。 | [exchange-endpoint#approve-a-builder-fee](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-a-builder-fee) |
| P7 | 带 `hyperliquidChain` + `signatureChainId` 的 **user-signed action 一律 master 才能签**：`approveAgent` / `approveBuilderFee` / `usdSend` / `spotSend` / `withdraw3` / `sendAsset` / `usdClassTransfer`（spot↔perp）/ `cDeposit` `cWithdraw`（staking）/ `tokenDelegate` / `userSetAbstraction` / `sendToEvmWithData`。agent 可签的转移只有 `agentSendAsset`（**destination 必须等于 source**，即同账户内 perp DEX ↔ spot 挪仓）。 | [exchange-endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint)（按各 action 的字段表归纳；`agentSendAsset` 原文「Similar to send asset, but can be signed by an agent. Destination must match the source address」） |
| P8 | `userRole` info 请求：传 agent 地址返回 `{"role":"agent","data":{"user":"0x<master>"}}`——**agent 可以反查自己的 master**。权重 60（其他 info 默认 20，IP 聚合上限 1200/min）。 | [info-endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)（`userRole`）· [rate-limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits) |
| P9 | `extraAgents` info 请求 `{type:"extraAgents", user}` → `[{address, name, validUntil}]`。**官方文档未收录**（gitbook 全文无此词），事实源是官方前端 bundle（`ApiPage` chunk 直接调用）与 nktkas SDK；本仓 `AuthSession` 已在用。 | [nktkas `extraAgents.ts`](https://github.com/nktkas/hyperliquid/blob/master/src/api/info/_methods/extraAgents.ts)（`@see null`）· app.hyperliquid.xyz `assets/ApiPage-*.js` |
| P10 | `maxBuilderFee` info 请求 `{type:"maxBuilderFee", user, builder}` → 整数（tenths of bp）；手机可用它判断「桌面有没有批过 builder fee」。 | [info-endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) |
| P11 | 官方 QR 入口文档只写流程四步（桌面连钱包 → 手机「Link Desktop Wallet」→ 桌面点 💻 签弹窗 → 扫码），**不写 QR 内容与权限边界**。 | [onboarding/connect-mobile-via-qr-code](https://hyperliquid.gitbook.io/hyperliquid-docs/onboarding/connect-mobile-via-qr-code) |

> 注：agentName 的长度上限 16 字符来自 nktkas SDK 的校验与官方前端 `authorize.api.wallet.name.too.long`（`m.length>16`），官方文档未写。

## 2. 实际流程取证

### 2.1 HL 官方 app「Link Desktop Wallet」（bundle 实证）

来源：`https://app.hyperliquid.xyz/assets/config-*.js`（2026-10-16 抓取；函数名为混淆后的）。

1. **桌面**点 💻（组件 `wy`）：`Pg()` = `secp256k1.utils.randomPrivateKey()` 本地生成 agent 私钥；立刻走 `I6(...)` 让 master 签 `approveAgent`，**agentName 固定 `"Mobile QR"`、`validUntil: null`（不设到期）**；签名经 EIP-712 `HyperliquidTransaction:ApproveAgent` POST `/exchange`。
2. 成功后弹 `Cy` 模态（文案 id `link.mobile.device` / `approve.qr.code.with.wallet`）：**hold-to-reveal 4 秒**才显示 QR，**60 秒倒计时**后自动关闭。
3. **QR 内容** = `Mle({address, key})` = `` `${origin}/trade?link=${btoa(JSON.stringify({address: <master>, key: <agent 私钥>}))}` ``。**QR 里是 agent 私钥明文（base64）**。
4. **手机**（组件 `Sy`，摄像头扫码）：`I8(rawValue)` 解析 `?link=` → `JSON.parse(atob(...))` → `t("hyperliquid.api_wallet", {address, key})` 写进本地存储，此后以该 agent 签单；启动时若 `extraAgents` 查不到该地址则清掉（日志「Could not find api wallet in extra agents. Removing from local storage.」）。
5. 官方 API 页（`ApiPage` chunk）的「Remove」= 对同名发 `approveAgent` 且 `agentAddress = 0x000…000`（`delete_default` 对 unnamed）。**这是官方 UI 的撤销路径**，与本仓 CONTEXT「HL 没有独立 revoke action」不矛盾（确实没独立 action，是复用 approveAgent 零地址），但说明**撤销是可做的**——待 testnet spike 确认零地址对 named agent 的语义。

### 2.2 Based（app.based.one）「Link to Hyperliquid wallet」（docs + bundle 实证）

文档：[Adding Agent Wallet](https://basedapp.gitbook.io/docs/guides-and-faq/adding-agent-wallet.md)——桌面 `app.based.one/accounts` →「Add Hyperliquid account」连 MetaMask → 填 nickname（示例 "BasedApp"）→ Add → **桌面出 QR** → 手机 Home → 头像 →「Create new wallet」→「Link to Hyperliquid wallet」扫码 → 两端都能交易。

bundle（`/_next/static/chunks/page-9196096b54552549.js`、`64353-*.js`，2026-10-16 抓取）：

1. 桌面 `createRandom()`（ethers）生成 agent 钱包。
2. 若无 referrer 先 `setReferrer`（Based 自己的推荐码）。
3. `maxBuilderFee(user, builder)` **低于所需则 master 先签 `approveBuilderFee`**（builder `0x1924b8561eeF20e70Ede628A296175D358BE80e5`，见 [API Traders](https://basedapp.gitbook.io/docs/integrations/api-traders.md)）。
4. master 签 `approveAgent({agentAddress, agentName: <nickname>})`。
5. **QR 内容与 HL 官方同构**：`"https://app.hyperliquid.xyz/trade?link=" + base64(JSON{address: master, key: agent 私钥})`——即 Based 手机端兼容扫 HL 官方 QR，反之亦然。「Click to show」才显示。
6. accounts 页列出 `extraAgents(master)`，按 **name 匹配本地钱包**；`validUntil` 过期或**同名但地址不同**（被顶替）标 expired。
7. 错误分支里有 `"Too many extra agents"`（撞 P2 的 3 把 named 上限）。

能力边界（[Based FAQ](https://basedapp.gitbook.io/docs/guides-and-faq/faq.md)「What can I do with an Agent Wallet?」）：agent 账户**能** perps / spot / swap；**不能** 设 trailing stop（Based 服务端功能）、transfer、withdraw、经 Arbitrum 入金、用 EVM 浏览器——「这些去 Hyperliquid 官网做」。

### 2.3 两家的共同点与我们不该抄的点

- 共同点：都由**桌面生成 key、桌面 master 签 approveAgent、QR 搬运私钥**；Based 顺手把 builder fee 也批了；都用 `extraAgents` 当存活 oracle；都「同名顶替、最后设备赢」。
- 不该抄：**QR 装私钥**。HL 的 hold-to-reveal + 60s 倒计时就是在补这个洞；屏幕共享 / 截图 / 第三方扫码 App 的历史记录都会泄露 agent 私钥。Sigla 手机端已有本地 Keychain agent key（`apps/mobile/src/platform/auth/agentKeyStore.ts`，ADR-0058 方案 B），没有任何理由再从桌面搬一把进来。

## 3. 拓扑选择：秘钥搬运型 vs 公钥授权型

| | A. 秘钥搬运型（HL / Based 现状） | B. 公钥授权型（本票提案） |
|---|---|---|
| key 在哪生成 | 桌面浏览器 | 手机 Keychain（已有 `loadOrCreateAgentKeyWith`） |
| QR 里有什么 | **agent 私钥** + master 地址 | agent **地址**（公钥派生）+ 设备名 + 过期时间（无秘密） |
| QR 被截获 | 攫取者直接拥有 agent → 可任意下单 | 无害（公钥公开信息） |
| 手机如何知道 master | QR 自带 | `userRole(agentAddress)` 反查（P8），或桌面批准后第二个 QR |
| 桌面签几次 | approveAgent（+approveBuilderFee） | 同 |
| 实现成本 | 低（一个 QR 组件） | 中（手机 QR 展示 + 轮询；桌面扫码/贴码 + 批准 UI） |
| 与现有架构 | 要新增「导入外来私钥」路径，违背 CONTEXT「agent 永远是我们本地控制的那把密钥」的精神（key 是桌面生成再搬入） | 完全对齐 ADR-0013 / ADR-0058 B：agent = 手机本地 key，`agentOverride` 零改 |

**选 B。** A 唯一的优势是手机不用轮询，用「QR 带私钥」换来的，不值。

## 4. 信道选项：零后端 vs `apps/server` 中转

### 4.1 零后端（推荐）

- 上行（手机 → 桌面）：QR = `https://sigla.pro/link?agent=<addr>&name=<device>&exp=<ts>&v=1`（深链形态，官方 HL 同样用 `/trade?link=`；非 Sigla 扫码器扫到也只是打开我们的页面）。桌面摄像头稀缺，所以**桌面侧用「粘贴 / 输入」+「手机扫桌面」双向都要能走**：桌面也可以展示一个只含 `master` 地址 + 一次性 nonce 的 QR 让手机扫，手机把 agent 地址贴到桌面——二者取其一即可，MVP 建议 **桌面展示 QR、手机扫**（手机有摄像头、桌面没有），QR 内容 = master 地址 + 短期 nonce；手机扫后把 `agentAddress` 显示成 6 位指纹，用户在桌面输入 / 确认；再简单的变体是**手机展示 QR、桌面摄像头扫**（需要 webcam）。两种都不经后端。
- 桌面动作：读到 agent 地址 → 展示「授权设备：<name> · agent 0x1234…abcd · 指纹 ◆◇◆」→ 用户确认 → master 连签：`maxBuilderFee` 不足则 `approveBuilderFee`（P5）→ `approveAgent({agentAddress, agentName: "<name> valid_until <now+180d>"})`（P2）→ 直接 POST HL。复用 web 的 `AuthSession.enableTrading` 连签编排（先 agent 后 fee 的顺序对本流程无所谓，但 web 现有 missing 判定可直接复用）。
- 下行（HL → 手机）：手机轮询 `userRole(agentAddress)`（权重 60，建议 5s 间隔 + 5 分钟超时 → 最多 60 次 = 3600 权重 / 5 分钟，远低于 1200/min 上限）直到 `role === "agent"` 拿到 `data.user` = master；随后 `extraAgents(master)` 确认 `{address, name, validUntil}`（P9），`maxBuilderFee(master, siglaBuilder)`（P10）确认 fee 已批 → 手机写入「已保存账户」（ADR-0173 模型，类型 = linked，master 永远 [[主钱包离线]]）→ Ready。
- 注意：**master 未入金时 `approveAgent` 会被拒**（P3 第 3 条 + 本仓 `needsDeposit` 错误档）；桌面侧沿用现有 needsDeposit → 充值引导映射。

### 4.2 经 `apps/server` 中转

形态：手机 POST `{agentAddress, name}` 换 6 位 code → 桌面输 code 取回 → 桌面批准后 POST 结果 → 手机长轮询 / SSE。

- 优点：手机即时知道 master、不打 HL `userRole`；可顺带传「fee 已批」「拒绝原因」。
- 代价：需要新的短期存储 binding（KV / Durable Object）——`apps/server` 现只有 ratelimit binding，D1 已随 ADR-0093 退役，且宪法/ADR-0083 立场是「不建设第一方用户会话」；**中转服务进入授权路径 = 新的信任面**：被攻破的 relay 能把手机的 agent 地址换成攻击者的，桌面照样批——这正是公钥型要防的钓鱼本身，只是把攻击者从「站在旁边的人」换成「我们的服务器」。
- 结论：**不做**。HL 已经就是我们的「公共事件总线」（approveAgent 上链 → userRole/extraAgents 可查），零后端满足需求且不扩大 `apps/server` 的职责（ADR-0083「永不是金融状态权威源」在这里延伸为「不进授权链路」）。

## 5. agent 名字与多设备顶替

- 配额（P2）：每账户 **3 把 named**。现状 web 用常量 `sigla-agent`（`contexts/account/src/domain/agentAuthorization.ts`，180 天 + 7 天 grace）。
- 手机名字建议：**固定常量 `sigla-mobile`**（≤16 字符，P2 附注），不按设备拼名——理由：(1) 配额只剩 2 把，按设备取名两台手机就把账户的 named 槽位占满，用户在官方 app 的 API 页也会被挤；(2) 与 web「单一常量、最后授权的设备赢」策略对齐（CONTEXT「Agent 密钥托管」）。**后果**：第二台手机关联会顶掉第一台（P3），第一台在下次 `extraAgents` 对账时发现本地地址不在列表 → 摘除 key、回 `NeedsApproval`（`externalAgentSource.reconcileAgent` 现有行为），文案要讲清「另一设备已接管，重新扫码即可」。
- 顶替后旧 key 的 nonce 状态会被 prune（P3）→ **旧手机绝不能复用旧地址再申请**，必须 `generate` 新 key（本仓 `rotateAgentOverride` 已是这个语义）。
- 若产品真要「两台手机并存」，才用 `sigla-mobile-2`，但要提示配额；不建议 MVP 做。
- 名字还是手机对账的匹配键之一（Based 就是按 name 匹配本地钱包再比地址）：手机本地记 `{master, agentAddress, name}`，对账三元组全等才算 alive。

## 6. 手机侧「关联账户」的能力边界

按 P7 归纳，一台只持 agent key、master 永远离线的手机：

| 能 | 不能（master 才能签，手机显示「去桌面完成」CTA） |
|---|---|
| 下单 / 撤单 / 改单 / TWAP / trailing stop（协议版）/ 调杠杆 / 调逐仓保证金 / 预约撤单 | `withdraw3` 提款 · `usdSend` / `spotSend` / `sendAsset` 转账 |
| vault 存取（`vaultTransfer` 无 chain 字段，agent 可签——待 spike 核实） | `usdClassTransfer`（spot↔perp，user-signed）；**但** `agentSendAsset` 允许 agent 做同账户内 perp DEX↔spot 挪仓（P7），可覆盖多数「划转」需求——待 spike |
| `agentSendAsset`（同账户内挪仓） | staking `cDeposit` / `cWithdraw` / `tokenDelegate` |
| 读一切（传 master 地址，P1） | `approveAgent`（再授权 / 续期 / 撤销）· **`approveBuilderFee`**（P5）· `userSetAbstraction` 切账户类型（agent 版 `agentSetAbstraction` 只给 legacy 首次迁移，CONTEXT「账户类型」） |
| — | 入金（往 Bridge2 转 USDC 是 master 的 Arbitrum 交易） |

**Builder fee 谁批、何时批**：只能 master（P5）⇒ **必须在桌面关联会话里一并签**（Based 正是这么做：`maxBuilderFee` 不足即先 `approveBuilderFee`）。手机侧：Ready 判定继续沿用「agent alive ∧ fee 已批」（CONTEXT「交易就绪」），fee 缺失时手机**无法自救**，门 morph 成「在桌面重新关联」而不是 Enable Trading。续期（180 天到期前 7 天 grace）同理回桌面。

## 7. 安全

### 7.1 QR 截获

- 公钥型：QR 里只有 agent 地址 / 设备名 / 时间，公开信息，截获无害。
- 秘钥型（HL / Based）：截获 = 拿到 agent 私钥 = 可任意下单直到 180 天 / 被顶替。这是我们弃 A 的核心理由。

### 7.2 钓鱼 QR（诱导桌面批错 agent）——公钥型的真风险

攻击：攻击者让受害者在 Sigla 桌面扫 / 贴**攻击者的** agent 地址 → 受害者 master 签了 approveAgent → 攻击者能用受害者账户下单（不能提款，但可用对手盘自成交 / 极端价吃单把权益转走）。防线（层层叠加，没有银弹）：

1. **只接受 Sigla 自己生成的载荷**：QR 深链域名固定 `sigla.pro`，`v`/`exp` 字段校验，过期（建议 ≤5 分钟）拒绝；桌面页面明示「这个码是你手机上的 Sigla App 刚刚生成的吗？」。
2. **双端指纹对照**：手机展示 agent 地址 + 一段可读指纹（如 4 词 / emoji 哈希），桌面批准弹窗同样展示；文案要求用户核对「与手机屏幕一致」再签。这是公钥型防钓鱼的**主防线**，同时也是秘钥型防不了的（秘钥型根本没有「桌面核对」环节）。
3. **桌面展示授权后果**：「该设备将能以你的账户下单，不能提款；最长 180 天；可随时在设置里撤销（同名零地址 approveAgent，§2.1 第 5 条，待 spike）」。
4. **名字配额天然限流**：named 槽位 3 把，攻击者顶替也会在受害者自己手机上触发「被顶替」告警（对账摘除 → NeedsApproval + 文案），是一道事后检测。
5. **不走中转服务**（§4.2）：少一个能替换 agent 地址的中间人。
6. 手机侧完成关联后**展示 master 地址让用户确认**是自己的桌面账户（防反向钓鱼：攻击者的桌面批准了你的 agent，让你以为关联成功、然后替你操盘——危害在攻击者一方，低优先级）。

### 7.3 其它

- 手机 key 不进 iCloud（`WHEN_UNLOCKED_THIS_DEVICE_ONLY`，现状）。
- 轮询 `userRole` 不泄露任何秘密；只暴露「某 agent 地址正在等批准」。
- 关联期间不要在 QR 里放 master 地址以外的账户信息（金额等）。

## 8. 流程图（推荐方案）

```mermaid
sequenceDiagram
    autonumber
    participant M as 手机 Sigla App
    participant D as 桌面 Sigla Web（master 钱包已连）
    participant HL as Hyperliquid L1

    M->>M: loadOrCreateAgentKey（Keychain，新 key；无 master 维度，先挂 pending）
    M->>M: 展示 QR = sigla.pro/link?agent=0x…&name=sigla-mobile&exp=…&v=1 + 指纹
    D->>D: 「关联手机」入口：webcam 扫 QR 或粘贴链接 / 地址
    D->>D: 校验 v/exp/域名；展示 agent 地址 + 设备名 + 指纹 + 后果说明
    Note over D: 用户核对手机屏幕上的指纹一致后确认
    D->>HL: info maxBuilderFee(master, siglaBuilder)
    alt fee 未批 / 不足
        D->>HL: exchange approveBuilderFee（master 签，EIP-712）
    end
    D->>HL: exchange approveAgent{agentAddress, agentName:"sigla-mobile valid_until T+180d"}（master 签）
    HL-->>D: {status:"ok"}
    D->>D: 展示「已授权，手机几秒内自动完成」
    loop 每 5s，最长 5min
        M->>HL: info userRole(agentAddress)
        HL-->>M: {role:"agent", data:{user: master}} 
    end
    M->>HL: info extraAgents(master) → 命中 {address,name,validUntil}
    M->>HL: info maxBuilderFee(master, siglaBuilder)
    M->>M: 保存账户{master, type:linked, agent}（ADR-0173）；Keychain key 重键为 network+master
    M->>M: 展示 master 地址请用户确认 → Ready（主钱包离线态）
```

异常分支：
- `approveAgent` 被拒 `needsDeposit` → 桌面引导充值后重试；
- 撞 `Too many extra agents` → 桌面提示去设置 / 官方 API 页清理 named agent；
- 手机轮询超时 → 重新生成 QR（**新 key**，旧 key 作废，避免复用地址，P3）；
- 手机日常启动对账 `extraAgents`：本地地址不在 → 被顶替 / 过期 / 账户清零 → 摘除 key、回「需在桌面重新关联」。

## 9. 推荐与落点

1. **拓扑 = 公钥授权型（B）；信道 = 零后端**（HL 即总线：`approveAgent` 上链 → `userRole` / `extraAgents` 可查）。不做 `apps/server` 中转。
2. **agentName = 常量 `sigla-mobile` + `valid_until` 180 天**；最后设备赢；第二台手机顶替第一台并在其对账时提示。
3. **builder fee 在桌面关联会话里一并批**（Based 同款）；手机 fee 缺失 / 到期续签一律「回桌面」。
4. 手机侧「关联账户」= ADR-0173 已保存账户的新类型：master 永远离线，入金 / 提款 / 转账 / 授权类入口显示「去桌面完成」。
5. 安全 MVP 必做：QR `exp` ≤5 分钟、双端指纹对照、桌面后果说明、手机完成后展示 master 地址确认。
6. 落点（按 CLAUDE.md 判据）：QR 载荷编解码 + 指纹算法 + 关联状态机 → `contexts/account/src/domain|application/`（React-free，两壳共用）；`userRole` 轮询的 port → `application/authPorts.ts` 扩一个方法、infra 走 shared-kernel info 客户端；桌面扫码 / 批准 UI → `apps/web`；手机 QR 展示 / 轮询 hook → `contexts/account/src/headless/` + `apps/mobile`。
7. 需要先跑的 testnet spike（写 FINDINGS）：
   - `userRole(agentAddress)` 在 approveAgent 落块后多久可查、unnamed/named 都返回 `agent` 吗；
   - 同名 `approveAgent` 零地址是否真注销 named agent（官方 UI 的 Remove 路径）；
   - `agentSendAsset` / `vaultTransfer` 由 agent 签是否放行（决定手机「划转」「vault」入口开不开）；
   - 顶替后旧 agent 的首笔签名被拒的 reject 原文（映射到 `classifyWalletError.agentInvalid`）。

## 10. 与本仓现状的对照

- `contexts/account/CONTEXT.md`「Agent Wallet」「Agent 密钥托管」：agent = 本地控制的 key、`extraAgents` 只当存活 oracle、同名顶替最后设备赢、HL 无独立 revoke action——本调研全部沿用；新增认知两条：(a) 官方 UI 以同名零地址 `approveAgent` 实现撤销；(b) `userRole` 可由 agent 反查 master，是零后端信道的关键。
- ADR-0058 方案 B（Keychain 本地 agent key、`agentOverride` 注入 AuthSession）正好是 B 拓扑手机侧的现成基座；差别只在「master 不是 Reown 连接而是扫码得知、永远离线」，这与 ADR-0173 决策 4 的 [[主钱包离线]] 相容。
- `apps/server` 零改动。
