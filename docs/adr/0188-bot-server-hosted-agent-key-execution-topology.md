---
status: accepted
date: 2026-10-23
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0310-bot-session-revocation-pushed-from-server
  - 0320-trade-execution-environment-own-context-and-worker
  - 0325-session-assertion-revocation-queue-session-rate-limits-worker-dag
codified_in: []
---

# ADR-0188: Sigla Bot 执行拓扑——服务端托管 agent key、每账号一个 Durable Object、账号恒一执行环境 × 多 bot

- 状态：**Accepted**（2026-10-23，M0 spike S1~S4 全绿，大佬拍板）。S4 曾 🔴（§2.4 原「复用 Enable Trading 连签」不成立），按 attestation 方案改写后转绿。24 h 成本整表与 S2 隔天复跑为形式回填，不改结论。
- **Partially superseded by ADR-0320**（§2.1 / §2.7 执行环境的住处：改住 `apps/execution` 的 `ExecutionOwner` DO，委托 key 只绑该 Worker）。
- 日期：2026-10-23（原占号 0187，与同日并行提交的分类回执 ADR 撞号，按 README 约定后到者改号为 0188，SIGLA-1650）
- 决策者：founder
- 来源：[`.scratch/sigla-bot/PRD.md`](../../.scratch/sigla-bot/PRD.md)（D1 / D2 / D3 / D5 / D6 / D13 / D18 ~ D21）· [`.scratch/sigla-bot/FINDINGS-agent-key-boundary.md`](../../.scratch/sigla-bot/FINDINGS-agent-key-boundary.md)（agent key 权限边界实测）· [`.scratch/sigla-bot/SPIKE-M0.md`](../../.scratch/sigla-bot/SPIKE-M0.md)（本 ADR 出口清单）
- 关联 ADR：[0083](./0083-apps-server-standalone-hono-cross-origin-api.md)（server 永不是金融状态权威——**不变**，本 ADR 让服务端持有的是**执行能力**不是状态；执行能力落在独立的 `apps/bot`（§2.7），ADR-0083 同样约束它）· [0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md) / [0096](./0096-strategy-studio-identity-master-address-siwe.md)（身份 = master 地址 SIWE，一钱包一账号、不建「多钱包合并为一人」）· [0013](./0013-read-identity-vs-write-capability-and-locally-controlled-agent.md)（read-identity vs write-capability）· [0045](./0045-wallet-role-purity-account-per-login-identity.md)（角色纯度：一地址非 master 即 agent）· [0108](./0108-trading-write-action-as-the-single-write-interface.md)（TradingWriteAction 单写口） · [0187](./0187-order-submission-returns-classified-receipt.md)（分类回执：M2 bot 交易 tool 是 0108 / 0187 的服务端等价物，不另起写口）· [0174](./0174-offline-fill-notices-product-scope-and-authority-boundary.md)（Workers / SQLite DO / D1 / Queues + push 栈已在仓内落地一次）
- M1 规格：Linear [SIGLA-1649](https://linear.app/forsigner/issue/SIGLA-1649)（Sigla Bot M1 只读队友 spec；其「已裁决」节回写进本 ADR §2.6 / §2.7 / §4）
- 判官：HL 官方 gitbook（[Nonces and API wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets) · [Exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint) · [Rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)）· [Cloudflare Agents SDK](https://developers.cloudflare.com/agents/) · 产品形态参照 [Grok Bot](https://x.ai/bot)

## 1. 背景

Sigla Bot（PRD）要让用户的 bot 在用户离线时研究 / 告警 / 跑 routines / **下单**。下单要签名，签名要 key 在场；端侧 24/7 已毙（手机与浏览器都不常驻）。于是 key 必须在服务端。问题是：**服务端持有什么 key、持在哪、一把 key 服务多大的边界、谁能动它。**

三条事实决定形状（FINDINGS 实测 + 官方原文）：

1. **agent key 只能签 L1 action，不能转出资金。** `withdraw3` / `usdSend` / `spotSend` / `sendAsset` / `approveAgent` / `approveBuilderFee` / `usdClassTransfer` 全是 user-signed action，payload 无 `user` 字段，账户 = 签名恢复出的地址；agent 签了等于操作 agent 自己那个空地址（testnet 实测回 `Must deposit before performing actions. User: <agent>`）。官方 App 原话：「API wallets … can perform actions on behalf of an account without having withdrawal permissions」。
2. **nonce 与限流按地址。** 「Nonces are tracked per signer … the agent address if signed with an API wallet」「a single API wallet signing for a user, vault, or subaccount all share the same nonce set」。地址级 action 额度挂在被代理账户上；WS 用户专属订阅每 IP ≤ 10 个唯一用户。
3. **HL 没有「用户」只有地址。** 资金 / 仓位 / 保证金 / 额度全挂 master 地址；Sigla 也没有地址之上的身份层（ADR-0093 / 0096：一钱包一账号）。

## 2. 决策

### 2.1 拓扑：每账号一个 Durable Object = 一把 agent key = 一条 nonce 流

- **账号 = master 钱包地址 = 用户**（PRD D18）。一个人持多个钱包 = 多个互不相干的用户。不做跨地址关联，不做「人」这一层，不做一个 bot 管多账户。
- 每个账号在 **`apps/bot`**（独立 Worker，§2.7；SIGLA-1618 改写，原为 `apps/server`）有**恰好一个** Durable Object（Cloudflare Agents SDK `Agent`），key 为 lowercase master 地址。DO 持有该账号的 **`ExecutionEnvironment`**：一把服务端生成的 agent key、它的 nonce 流、策略闸实例、日亏 / action 预算、kill switch、审批 inbox、审计流。
- `ExecutionEnvironment` **恒一份、可为空**：未授权 agent 的账号 = 只读队友（PRD M1 形态），bot 照常聊天 / 研究 / 告警 / routines，写动作一律落「需授权」。
- **一账号多 bot，数量不设上限**（PRD D13 / D20）。bot 是**职能单位不是隔离单位**：各有名字 / 职能 prompt / routines / 对话线程（「记忆」按 [ADR-0242](./0242-bot-long-thread-cold-archive-compaction-and-recall.md) §13 统一：只有所有者级的画像，没有 per-bot 记忆），**共享**同一个执行环境。对齐 Grok Bot「Every Grok Bot shares one persistent cloud computer」、隔离 per user。
- **禁止**多实例共用一把 agent key（nonce 流会互踩）；**禁止**一账号多把 bot key（named agent 槽有限，且多 key 不带来任何隔离收益——风险信封本就是账号级的）。
- **账号 DO 必须可休眠**（S3）：账号 DO 只在请求 / alarm / 被 hub 唤醒时活跃。实测每分钟巡检的 cron bot ≈ $0.02/月，idle ≈ 0；成本不是约束。
- **用户流 WS 每 colo 共享**：每个大区若干常驻 **FeedHub DO**（`locationHint` 放置，按 `cf.colo` 归并），每 hub 一条 HL WS 批量订阅名下账号的 `userFills` + `orderUpdates`（每 hub ≤ 400 订阅 ≈ 200 账号，满了 shard），收帧按 `user` 经 RPC 唤醒账号 DO。hub 在 SQLite 持订阅名册，**用 alarm 心跳保活、每次 `onStart` 重连并重订全部名册**（S3 实测：开着出站 WS 的 DO 仍会被回收，WS 随之静默断掉，不能指望连接本身钉住 DO）；hub 收到 `error` / 1008 即把名下账号切 REST 轮询并退避重试。审批 deadline 用 Agents SDK `schedule`（S3 实测跨驱逐准时触发）。hub 只是触发器不是权威（ADR-0083），账号 DO 判定前现读 REST。S3 实测：开着出站 WS 的 DO **并不常驻**（几分钟内被回收、无人唤醒），所以每账号一条 WS 的问题是**可靠性**而非成本；hub 用 alarm 心跳保活后其常驻成本上限 ≈ $4/月/hub（128 MB × 86400 s），每 hub 摊到约 200 账号。

### 2.2 威胁模型（spike S1 复核后定稿）

| 威胁 | 上限 | 缓解 |
|---|---|---|
| T1 agent key 泄露 | 恶意交易（高杠杆对敲 / 自成交转移价值）+ 把资金存入恶意 vault（`vaultTransfer`）+ 账户内 DEX 间划转（`agentSendAsset`，destination 必须 = source）。**不能提现、不能转给第三方、不能改授权** | 信封加密（§2.3）· 签名只在 DO 内存瞬间 · 策略闸（§2.5）· `vaultTransfer` / `agentSendAsset` 默认禁 · 日亏上限 · 按账号 kill switch · `scheduleCancel` 心跳 |
| T2 prompt injection（行情 / 新闻 / 网页进上下文） | 等同 T1 内的「恶意交易」 | tool 结果一律标 untrusted · 写动作只能由结构化 `ToolIntent` 触发且必过闸 · 闸外转审批 · bot 没有转账 / 授权 / 改闸的 tool |
| T3 模型失控 / 死循环 | 烧 LLM 配额 + 打穿 HL 地址级 action 额度 | 每任务步数与 token 预算 · 每账号每日 action 预算 · 全局 kill switch |
| T4 bot Worker 被攻破 | 攻击者拿到**全部**账号的 agent key，上限 = Σ 各账号 T1 | 密钥绑定只在 `apps/bot`，公开 BFF `apps/server` 被攻破拿不到（§2.7）· 主密钥在 Secrets Store 不在代码 / env · 各账号闸独立 · 全局 kill switch · 事故演练进 M2 出口 |
| T5 授权地址被调包（端上 JS 被污染：OTA / 依赖投毒，或 server 响应被篡改） | 用户在「Sigla Bot」确认面上批准攻击者持有的地址 ⇒ 攻击者直接获得 T1 能力，绕过服务端全部闸 | 金库只签**服务端 attestation 签过名**的 bot 授权请求，地址 / master / 名字 / 有效期逐字段比对（§2.4）；bot 专属确认文案只在验签通过后出现，验签失败直接拒、不降级成「外部设备」 |

全自动档（PRD D1 ③）用户的损失上限 = 其自设日亏与 action 预算，产品层明示：**只保「止血」不保「不亏」**。

### 2.3 key 保管与生命周期

- 服务端生成 agent key；**信封加密**：Secrets Store 主密钥（KEK）+ 每账号 DEK 存 DO SQLite；明文只在 DO 内存签名瞬间存在，不落日志、不出 DO、不进 D1 / R2。
- `agentName = "sigla-bot valid_until <ms>"`，有效期 ≤ 90 天滚动（HL 上限 180 天；90 天让续签节奏贴用户活跃度）。到期前 7 天推送续签。
- **激活 / 续签 / 撤销是同一个动作**：master 用同名 `sigla-bot` 的 `approveAgent` 顶替到某个地址——激活与续签顶替到 DO 新生成的 key，撤销顶替到无人持有的随机地址（`valid_until now+90 s`）。user-signed，只能 mobile 本地钱包在原生确认面签；流程见 §2.4。bot 自己续不了，到期静默停写是**可接受默认**（不活跃的账号本不该自动交易）。
- **地址永不复用、存活中也不能重批**：官方「Once an agent is deregistered, its used nonce state may be pruned … previously signed actions can be replayed」；且对**存活中**的地址再批（哪怕同 master 换名）HL 回 `Extra agent already used.`（S4 实测）。⇒ 续签 = 换 key，没有「给原地址延期」这条路。
- 账号「停用 bot」= 服务端**立即**销毁 DEK（生效点）+ 用户在同一确认面签撤销（链上收口）。停用总由用户在手机上发起，故两步同时发生；撤销签名失败或被跳过时 key 已销毁，链上那条授权指向无人持有的地址。**撤销的协议细节（S1 实测）**：HL 无显式 remove；`valid_until now+6 s` 被拒 `already expired`；旧地址异步注销（数十秒后 `userRole` → `missing`）；同一账号同时只允许一个 removal 在途（`User has pending agent removal`），故账号 DO 串行化全部顶替。`extraAgents` 的过期项可能仍在列，也可能已被剪（S1 见在列、S4 见已剪），服务端判就绪必须自己按 `validUntil > now` 过滤。mobile 本地移除账户**不等于**停用 bot（PRD 开放问题 7）。
- named agent 命名：Sigla web 客户端 `sigla-agent`、mobile `sigla-mobile`、bot `sigla-bot`。HL 按**名字**顶替，交易就绪按**地址**认本端 agent，三名并存、互不顶替（S4）。数量上限：官方文档「1 unnamed + up to 3 named」（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet）；mainnet spike SIGLA-1700（[`hl-named-agent-mainnet-cap/FINDINGS.md`](../spikes/hl-named-agent-mainnet-cap/FINDINGS.md)）实测下限 3、满额拒绝不淘汰、随累计交易量上调。testnet 放到 5 把仍放行（[`hl-named-agent-fourth-approve/FINDINGS.md`](../spikes/hl-named-agent-fourth-approve/FINDINGS.md)）是量级差异，不改文档口径。bot 路径不预检名额，HL 拒绝是最终判官。

### 2.4 授权流程（S4 后定稿）

**bot 只在 mobile**（web 不做）。原则：**服务端签发请求、手机只签不发、服务端提交并编排换 key；金库只认服务端签过名的请求**。见 [FINDINGS-S4](../../.scratch/sigla-bot/FINDINGS-S4-approve-agent-external-address.md)。

**不走 Enable Trading 连签**：`AuthSession.enableTrading()` 批完会把地址记成本端交易 agent（顶掉 `sigla-mobile` 的选取）、在 `Ready` 态是 no-op、撞号时在本地生成 key——三处都与 bot 语义冲突。`AuthSession` / 交易就绪 / `AgentSource` 不动。

1. **签发**：账号 DO 生成新 key（激活 / 续签）或随机丢弃地址（撤销），返回 **`BotAgentAuthorization` 请求**——`{ network, master, agentAddress, kind: activate | rotate | revoke, agentName, validUntil, issuedAt, expiresAt, requestId }`，由服务端 **attestation key** 以 EIP-712 签名。约束：`expiresAt − issuedAt ≤ 10 min`；`activate` / `rotate` 的 `validUntil ≤ issuedAt + 90 d`，`revoke` 的 `validUntil ≤ issuedAt + 10 min`；每账号同一时刻至多一个未完结请求。
2. **attestation key**：secp256k1，独立于 KEK，存 Secrets Store，签名只在 Worker 内（与 agent 签名同栈）。公钥地址按网络编译进金库 Rust 策略登记表（同 builder 地址的做法），登记表允许「当前 + 下一把」两个地址，轮换随原生发版。
3. **端上签名**：`contexts/account` 发布**只签不发**的原语 `signAgentApproval`，产出 `{ action, nonce, signature }`。bot 授权经 `nativeConfirmation.signTypedDataBatch`，批内一步 = `approveAgent` 附带 attestation；master 的 builder fee 未批时同批追加 `approveBuilderFee`（bot 授权不以「先开启交易」为前提）。桌面关联手机（`authorizeLinkedDevice`）改为同一原语 + 本地提交。
   > **2026-10-31 · 实现补记（SIGLA-1828）**：批签入口落为 `NativeConfirmation.signBotAgentApproval({ approval, attestation, builderFee })`（wallet 批步骤 `botAgentApproval`），不复用 `signTypedDataBatch`——attestation 是批步骤的一部分、要原样过桥给 Rust，挂在通用 typed data 批上会让「不附 attestation 的 `sigla-bot`」与「附了的」走同一入口。配对手机句柄（Web / 桌面）恒拒。`authorizeLinkedDevice` 改用同一原语未在本票做。
4. **金库策略**（`apps/mobile/modules/sigla-key-vault/rust/src/policy/`）：`ApproveAgent` 的放行改为按名字登记——`sigla-mobile` 维持现规则（180 d ± 10 min，桌面关联的外部地址照旧走「外部设备」警告）；`sigla-bot` **必须**附 attestation，验签地址 ∈ 登记表，且 `master` = 签名者、`agentAddress` / `agentName` / `hyperliquidChain` 与请求逐字相等、原生时钟 ∈ `[issuedAt − 60 s, expiresAt]`（下沿放宽 60 s 容设备时钟落后服务端，同 SIWE 登录与服务端 `APPROVAL_NONCE_SKEW_MS`；上沿不放宽，SIGLA-1828）、`validUntil` 符合该 `kind` 的上限；任一不符 `AgentNotAllowed`。其余名字一律拒。
5. **确认面**：attestation 通过才渲染 bot 专属文案（「授权 Sigla Bot 代你下单 · 不能提现或转账 · 到期 <日期>」/ 撤销文案），不展示原始地址作主信息；不存在「验签失败但降级成外部设备」的路径。
6. **提交与换 key**：手机把签名经已鉴权接口（users 用户会话，§2.6）交回账号 DO；DO 先本地 ecrecover 核签名者 = master、payload = 请求，再自己 POST `/exchange`。DO 状态机：`Requested → Submitted → Active`。`rotate` 时先暂停写单，提交成功并 `userRole(new) = agent` 后切到新 key、销毁旧 DEK；`Extra agent already used.` ⇒ 弃 key、重签发；`User has pending agent removal` ⇒ 退避重试，期间不发新请求。请求过期未签 ⇒ 销毁对应 key。
   > **2026-10-31 · 实现补记（SIGLA-1829，经大佬授权按最佳实践决策）**：① HL 拒 `User has pending agent removal` 时**吃掉 nonce**（同一份签名重发回 `duplicate nonce`），旧地址注销 ≈ 8 s、完成即 `userRole(旧) = missing`（[FINDINGS](../spikes/bot-delegation-pending-removal/FINDINGS.md)）。故「退避重试」落为：DO 记下本所有者上一次被顶下来的地址，顶替前先核它已 missing；没完就把签名扣着不发（当场最多等 20 s，再交巡检按 1 min × 2^(n−1)、封顶 10 min 退避，最多 6 轮），HL 仍回 pending（别处顶替，DO 看不见）⇒ nonce 已没，请求退回 requested、挡到退避点再收手机重签同一份（这一支受请求寿命 10 min 约束，过期即重新签发；撤销则随撤销请求过期落 revoked）。「销毁旧 DEK」落为销毁旧委托 key 的密文：DEK 每所有者一份、名下全部委托 key 共用（ADR-0217），销毁 DEK 会连新 key 一起毁掉。② 就绪判定改读 master 的 `extraAgents` 并自己按 `validUntil > now` 过滤（§2.3），`userRole` 只用于判旧地址是否注销完。③ 撤销：DO 收到撤销即把委托推进 `revoking` 并在同一条 UPDATE 销毁 key（生效点），丢弃地址的撤销请求 `expiresAt = issuedAt + 5 min`、`validUntil = issuedAt + 10 min`（手机在窗口末尾签也留 ≥ 5 min 给 HL）；签名失败 / 取消（`POST /delegations/requests/:id/abandon`）/ 过期 / HL 拒 ⇒ `revoked`。④ 续签不另开入口：同一签发端点在已有在用委托时签发 `rotate`；新 key 核到后旧委托落 `expired(rotated)`。写单只经 `DelegationService.signing()` 取 key，续签提交在途即返回 null（暂停写单）。⑤ 到期前 7 天经推送 `delegation_expiring`（所有者级，data `to = delegation`）深链进 Bot 设置页授权卡。
7. **入口**：mobile bot 设置面的「授权 / 续期 / 停用」卡片（显示 `validUntil`，≤ 7 天高亮）；到期推送深链进同一卡片。不进 Enable Trading 说明窗、不进下单门。

### 2.5 策略闸

> **2026-10-30 · Superseded in part by [ADR-0218](./0218-bot-write-action-pipeline.md)**：管线扩为六段、`ToolIntent` 改名 `WriteIntent`、闸维度改为「核心 + venue 声明」两组（本节维度全部保留）、PRD D1 三档收为两档。

DO 内 TypeScript 硬校验，BigNumber 全程（铁律 3）。LLM → 结构化 `ToolIntent` → 闸 → 内核校验（走对应 context `/server` 门的 `TradingWriteAction` 服务端等价物）→ 签名。闸拒绝即回提案给用户。闸的维度：单笔 notional / 杠杆上限 / coin 白名单 / 日亏上限 / reduce-only / 每日 action 预算 / **每分钟 action 上限（暂定 10，保地址额度与同 IP 邻居）** / `vaultTransfer` + `agentSendAsset` 禁用 / `scheduleCancel` 心跳（已由 [ADR-0218](./0218-bot-write-action-pipeline.md) 2026-10-31 修订移出：HL 要求累计成交 $1M 才可设、且撤账户全部挂单）。 每日 action 预算注意：agent 的 L1 action **扣 master 地址级额度**（S1 实测），bot 与用户手动操作共享一个池子，预算须给手动操作留余量，耗尽时 bot 停写、用户不受影响。**档位归账号**：账号级默认档，bot 级可覆盖但只能更严不能更松（PRD D1）。

### 2.6 存储与身份

- 身份（SIGLA-1617 改写，取代原「ADR-0096 SIWE → JWT」）：复用 [ADR-0189](./0189-mobile-user-foundation-stable-identity-and-social-profile.md) 的 users 用户会话（SIWE 兑换的不透明 token，30 天、可撤销），bot 不自签 JWT、不另走 SIWE。DO 名 = `user_id`，master 地址是属性。bot Worker 经 service binding RPC 调 `apps/server` 验会话，server 内走 `@sigla/users/server` 门直查 `USER_DB`（不缓存；`USER_DB` 只绑 server，§2.7）；WS 升级不带长 token，先用 Bearer 换 DO 铸的一次性 ticket（≤ 60 s，绑 `user_id` + `bot`）；每个用户发起的轮次复验会话，失效即断开。会话只管连接，不管 Routine / 推送。mobile 连该账号 DO（bot 只在 mobile；同一账户多台手机连同一 DO）。[[观察账户]]建不了用户会话，**没有 bot**。
- **M1 现状（SIGLA-1649 裁决 2）**：热态与 Run 记录只在所有者 DO SQLite；全局配置在 KV `BOT_CONFIG`（`quota` 配额 / `paused` 全局暂停，读失败 fail-closed）。原有的 `allowlist` 白名单已由 SIGLA-1666 取消：测试人数由 TestFlight 控制，持有效 users 会话即可用 Bot；模型走 BYOK，平台成本只剩 Exa / Tavily 检索，由每所有者每日检索配额兜底；WS ticket 改由 Worker 用 KEK 经 HKDF 派生的 HMAC 自证前缀，防伪造前缀实例化任意 DO（原先由白名单兜住）。M1 没有任何跨所有者查询态，故**不建 bot 侧 D1、不建 R2**——二者为「M2 按需」。**不存任何 HL 金融状态作权威**（ADR-0083）。模型费用走 BYOK、由用户自己的凭证承担（SIGLA-1635），平台只按 [[配额]] 限检查 / 检索 / 推送等平台成本（SIGLA-1625）；原「免费 LLM 配额挂有存款账号、零余额给试用额」已被二者取代。

### 2.7 部署拓扑（SIGLA-1618）

- **独立 Worker `apps/bot`**，不并入 `apps/server`。决定性事实：Worker 发版会重启其名下全部 DO、断开全部 WebSocket（[CF：WebSocket disconnection on deploy](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) · [DO Lifecycle](https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/)：在途请求一旦碰 storage 立即报错）。并入则每次 BFF 发版都打断所有 bot 对话与生成中的轮次。其余三条：密钥隔离（T4）、`agents` experimental 依赖面不进 BFF、LLM 长轮次与 BFF 短请求故障域分开。bot 的全部 DO（`BotRouter`、账号 DO、M2 的 FeedHub）都在 `apps/bot`。
- **两 env 镜像 server**：`sigla-bot-testnet`（develop 晋升，staging）/ `sigla-bot-mainnet`（main 晋升，生产），Custom Domain `bot.testnet.sigla.pro` / `bot.sigla.pro`，mobile 直连（原生无 CORS）。env = 部署环境 + 对应的 users 库，**不等于 HL 网**：M1 两 env 的研究 / 告警都读 mainnet HL info；M2 的 `/exchange` 签名随 env 走对应网。
- **与 server 的边界 = service binding RPC，单向 bot → server**（`WorkerEntrypoint` 命名入口；server 不调 bot）。
  > **2026-11-17 修订（[ADR-0310](./0310-bot-session-revocation-pushed-from-server.md)，SIGLA-1906）**：改为双向、各自独立命名入口——bot → server 验会话 / 读订阅与活跃度（`SessionRpc`），server → bot **仅**推送会话撤销（`SessionRevokeRpc`，契约 `BotSessionRevoker` 住 `@sigla/bot/server`）。聊天连接的 15 s 续租轮询随之取消。

  会话验证由 server 的 users 入口提供；推送的设备表、Expo token 与发送归 server，bot 只经 Queue 投递推送意图、由 server 消费。冷却 / 每日配额由 bot 判定（被拦下的不投递）；server 按 `intentId` 去重、给该账户的每台设备逐台发、过了 `expiresAt` 就丢弃。推送文案只由 server 按模板渲染，只带事件类型与币种（ADR-0174 修订，SIGLA-1622）。
- **每个 D1 只一个 Worker 绑定并拥有 migrations**：`USER_DB` 与推送表归 server；M1 无 bot 侧 D1（§2.6）；若 M2 需要，按本条归 bot 绑定并拥有 migrations。Secrets Store 绑定（凭证 KEK；M2 的 agent KEK / attestation key）与检索供应商 key 只绑 bot。
- **RPC 契约住 context 的 `/server` 门**（会话验证契约在 `@sigla/users/server`；推送契约 `BotPushIntent` 在 `@sigla/bot/server`，由 bot 发布、server 引入，SIGLA-1622），两端各自 import，不跨 app import。发布全球最终一致、新旧版本会短暂互调（[CF Known issues：Code updates](https://developers.cloudflare.com/durable-objects/platform/known-issues/#code-updates)），契约须前后兼容；改契约时先发 server 后发 bot。
- **代码落点**：`apps/bot` 只是壳（wrangler、DO 类装配、路由、bindings）；领域与应用在 `contexts/bot` 新开的 `/server` 门；HL 读经各 context 的 `/server` 门。
- **发布与闸**：Workers Builds git 晋升，与 server 同形（root `apps/bot`，watch paths 覆盖它依赖的 contexts / packages）。CI 新增：`wrangler deploy --dry-run` 打包闸（bundle 上限）、`wrangler types` 漂移检查、`agents` 必须精确版本、DO migrations 只增不改。本地开发同时起两个 Worker（`wrangler dev -c apps/bot/... -c apps/server/...`），service binding 才能本地跑通。

## 3. 否决项

| 方案 | 否决理由 |
|---|---|
| 端侧 24/7（浏览器 / 手机常驻签名） | 不常驻；PRD 已毙 |
| bot DO 并入 `apps/server` | 发版重启 DO、断全部 WS：BFF 每次发版都打断 bot 对话；密钥与公开 BFF 同 Worker，T4 半径变大（SIGLA-1618） |
| bot Worker 直接绑 `USER_DB` | 一库两写者、migrations 无单一 owner；改走 service binding RPC（SIGLA-1618） |
| 服务端托管 **master** key | 协议层不必要（agent 够用）、产品层不可接受（可提现） |
| 一个 bot 管多账户 / 「人」层身份 | 与 ADR-0093 / 0096 冲突；HL 无用户概念；mobile 账户分组是本地助记词事实、server 不知 |
| 一账号多把 bot key（每 bot 一把） | nonce 流各自独立但风险信封仍是账号级，多 key 零隔离收益；且 agent 的 L1 action 共享 master 地址级额度（S1），多 key 也不扩额度 |
| 多 bot 各自一套日亏上限 | 上限相加等于没有上限；闸必须账号级 |
| 自建 WS 中转服务器 / IP 代理池解「每 IP 10 用户」 | 只是把同一上限搬到别的 IP，形同绕限流 |
| 每账号 DO 各开一条 HL WS 用户流 | S3 实测：开着出站 WS 的 DO 仍在几分钟内被回收，WS 静默断掉、无人唤醒重连——不可靠；要可靠就得每账号 alarm 心跳常驻，那才是每 bot ≈ $4/月。改为每 colo 共享 FeedHub，常驻成本按 hub 数计 |
| 自建 HL 非验证节点做用户流数据源 | $456~956/月 + 运维，V1 用户量撑不起；是否真撞 IP 墙尚未实测，不预支基建（大佬 2026-10-23 否决）。规模上去后再议或向 HL 申请额度 |
| server 缓存仓位 / 余额作判定依据 | ADR-0083；一律现读 L1 或存 `hl_ref` 指针 |

## 4. 架构影响

- 新开 bounded context **`contexts/bot`**（四桶判据：拥有审批档位 / 任务状态机 / 意图校验等不变量 → `contexts/`）。开 `.` 门给两壳（聊天 / 审批 / 审计 UI 的 headless），开 `/server` 门给 DO 运行时。
- 新开 **`apps/bot`**（四桶判据 ADR-0102：能独立部署 → `apps/`），部署拓扑见 §2.7。
- bot 的交易 / 行情 tool **不重写业务逻辑**：经 perps / spot / account / funds / portfolio 等 context 的 `/server` 门调用，按需开门（CLAUDE.md「先开门不是改用 `.` 门」）。棘轮 / lint 对新门的约束要核。
- `CONTEXT-MAP.md` 加 bot；mobile 新增顶级 tab「Bot」且为登录后首页（PRD D17；web 不做 bot）。mobile 现有 `screens/bot/BotScreen.tsx` 是 SIGLA-544 的 coming-soon 占位，届时替换。
- `apps/bot` 持有用户级长期密钥材料（M1 的模型凭证 KEK；M2 加 agent key KEK 与 bot 授权 attestation key，§2.4），`apps/server` 仍只有 builder 密钥。security-review 进 M2 出口。
- **agent 技术栈分两层**（PRD D23）：运行时 = Cloudflare Agents SDK（本 ADR 的 DO / SQLite / schedule / HITL 均建立在它上，S3 验证）；agent loop 用 SDK 内置 **Think harness**（`agents/harness/think`：`ThinkHarness` + `ThinkChat`，`ThinkChat` 原样服务 mobile `useAgentChat` 的流式 / 重连与驱逐后续流 / 取消；驱逐后 alarm 自拉起、`recovery: "rerun"` 只重跑可重跑 tool、保留驱逐前已流出文字），经 `contexts/bot` 的 `AgentRuntime` port 隔离，`agents/harness/pi` 为备胎 adapter、`harness/ai-sdk` 淘汰（SIGLA-1615 原型，[FINDINGS-harness](../../.scratch/sigla-bot/FINDINGS-harness.md)）。一账号一 DO 多 bot：每 bot 一条线程 = 一个 harness session，`BotRouter` 按连接 `?bot=` 分发给各 bot 的 `ThinkChat`。Think 为 experimental，锁 `agents` 精确版本。Think 自带 tool 审批（SIGLA-1615 实测），M1 的 `propose_routine` / `propose_profile_update` 走它并以结构渲染的确认卡落库（SIGLA-1644）；M2 交易审批仍是领域层 `ToolIntent → 闸 → Approval` 流程（§2.5），签名由账号 DO 在批准后执行，harness 只看到「待审批」结果（SIGLA-1649 裁决 5）。HL 能力经 context `/server` 门进程内调用、不包 MCP；交易 tool `cloid` 幂等以承受 harness 重跑。M1 首票 = harness spike，不顺则换 adapter 不换 port。
- mobile 金库：签名策略新增 attestation 验签与按名字登记的 `ApproveAgent` 规则，原生确认面新增 bot 文案（iOS / Android × 全部 native-signing locale）——走 SIGLA-1492 字段约束表审计，随原生包发布。`contexts/account` 新增只签不发的 `signAgentApproval`。

## 5. 后果

- 正：零端侧常驻；一账号一 DO 让 nonce / 限流 / 闸 / 审计四件事天然对齐协议边界；bot 数量不受协议约束；未授权账号也能用只读队友。
- 负：`apps/bot` 成为高价值攻击面（T4）；续签依赖用户动作，不活跃账号 bot 会静默停写；多账号用户在两壳要切账号才能看另一账号的 bot（PRD 开放问题 8 的 push 路由要补）。
- D7 用户流通道**已定**（S2 + S3）：每 colo 共享 FeedHub WS（§2.1）+ 自动降级 REST 轮询；账号 DO 可休眠。残留风险：限流可能按比 60 s 更长的窗口兑现、出口 IP 与其他 Cloudflare 租户共享、HL 可随时收紧——三条都由降级路径兜，按 colo 监控 WS 拒绝率与 REST 429 率。
- **规模边界（S2 §2.1）**：HL 的 IP 轴三道墙（WS 连接数 / REST 1200 权重/分钟 / `/exchange` 1200 次/分钟）按出口 IP 计，而 Cloudflare 出口池按大区差十倍——欧美数十个 IP 起、亚太 HKG 与大洋洲各 4 个。本拓扑**不能靠加 IP 扩容**（出口不归我们控）。故：V1 目标规模 = **千级用户**（任何地理分布都不撞）；**亚洲 colo 是监控红线**，单 colo 活跃用户到数百即触发与 HL 谈 builder 额度 / 出口段加白；**万级以上的前置是 HL 额度，不是技术方案**。bot 定位非高频执行器，每账号每分钟 action 上限写进策略闸（§2.5）。
- 负：bot 授权依赖原生发版（金库策略 + 确认面）；attestation 公钥轮换也要发版，故登记表预留「下一把」。
- 待解：DO 空闲成本（S3）。

## 6. 转 Accepted 的出口条件（= SPIKE-M0 四项）

| # | 项 | 绿的定义 | 状态 |
|---|---|---|---|
| S1 | 已授权 agent 签 user-signed action 复核 | `withdraw3` / `usdSend` / `approveAgent` / `usdClassTransfer` 四个全部 err 且错误落在「签名者无资金 / 不存在」类；`order` 成功作对照。顺带定数：默认有效期、agent 是否共享 master 地址级额度、named 槽上限 | 🟢 2026-10-23，[FINDINGS-S1](../../.scratch/sigla-bot/FINDINGS-S1-authorized-agent-boundary.md)：四个全 err `Must deposit before performing actions. User: <agent>`；`order` ok。默认有效期 90 天；agent 的 L1 action **扣 master 额度**；named 槽当时 testnet 实测 ≥ 6。文档口径已按官方「1 unnamed + up to 3 named」与 SIGLA-1700 更正，见 §2.3 |
| S2 | Cloudflare DO 出口 IP × HL WS 唯一用户上限 | n=15 / 30 个 DO 各订阅一个唯一用户：`egressIps` 分布、`rejected` 清单、REST 429 计数有数；据此 PRD D7 定 V1 通道（WS 直连 or REST 轮询） | 🟢 2026-10-23，[FINDINGS-S2](../../.scratch/sigla-bot/FINDINGS-S2-cf-egress.md)：同 colo 30 DO 共用 ~3 个 IPv4 出口；mainnet 30 并发 / 60 顺序唯一用户 / 持连 60 s 零拒绝、REST 零 429。D7 定案 = WS 直连 + 自动降级 REST |
| S3 | Cloudflare 运行时 | 每 bot 日成本（空闲 / 活跃）；human-in-the-loop 挂起→批准→恢复（含 DO 驱逐后）可用；KEK → DEK → 签名链路不落日志跑通 | 🟢 2026-10-23，[FINDINGS-S3](../../.scratch/sigla-bot/FINDINGS-S3-cf-runtime.md)：Secrets Store 在 DO 内可读；KEK→DEK→签名 testnet `order` ok；HITL 跨驱逐恢复 + schedule 超时准时；成本 cron ≈ $0.02/月/bot、idle ≈ 0（24 h 整表待回填，不改结论） |
| S4 | mobile approveAgent 对服务端地址签名（原「两壳」，D22 后 web 不做） | 可行性 + 改动面估算；若「生成 key」与「签授权」耦死，列解耦方案 | 🟢 2026-10-23（大佬认可 attestation 方案后由 🔴 转绿），[FINDINGS-S4](../../.scratch/sigla-bot/FINDINGS-S4-approve-agent-external-address.md)：§2.4「复用 Enable Trading 连签」不成立——`enableTrading()` 批完会把 bot 地址钉成交易 agent，应改走泛化后的 `authorizeLinkedDevice`（协议层：0x7FEA 签 `sigla-bot` 新地址 ok、`extraAgents` 回读到）。bot 只在 mobile（web 不做）：金库 Rust 策略钉死 `sigla-mobile` + 180 天，`sigla-bot` 一律 `AgentNotAllowed`，需改策略 + 原生确认面文案 + 发原生包。HL 对存活地址重批报 `Extra agent already used.` ⇒ 续签必须每次换新地址。**已据此改写 §2.2（加 T5）/ §2.3 / §2.4**（服务端 attestation + 手机只签不发 + DO 提交换 key），待大佬确认后转 🟢 |

任一项红 → 回 §2.2 / §2.1 改写，附改 ADR 提案，不绕过。
