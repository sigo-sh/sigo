---
status: accepted
date: 2026-11-15
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0306. Channel v1：Telegram 私聊双向对话，一次绑定两向开通、一个 bot 一个 topic、一次性动作可在 IM 批、资金写恒回手机

Date: 2026-11-15

## Status

Accepted（大佬授权按原则代拍：「结合产品形态和技术栈，借鉴竞品，不背历史包袱，按最佳实践」）。竞品与平台事实见调研 `docs/research/channel-competitors.md`（分支 `research/channel-competitors`，commit `dfc0f0913`，不合并；开源钉 commit 读源码，闭源读官方文档）。

**补充**：

- [ADR-0291](./0291-connector-v1-catalog.md) §3.5「webhook 只处理绑定，不处理对话——对话是 Channel，不在本 map」：Channel 由本 ADR 建模，同一个 Telegram webhook 开始处理对话（§8）。`telegram` connector 与 `send_message` 不变。
- [ADR-0197](./0197-bot-on-all-shells-and-client-scoped-session-capabilities.md) §2 的能力分级表加一列 Telegram（§7）。§1「三端看到同一组 bot、同一条线程、同一份未读」不变，未读多一条规则（§5）。
- [ADR-0292](./0292-tainted-run-autonomy-funds-never-own-write-additive-inert.md) §1 污染来源集合新增 `channel`（§6）。
- [ADR-0305](./0305-routine-inbound-webhook-trigger.md) §5「审批只能由所有者会话里的端上动作结算」：已绑定的 Telegram 身份点按钮算所有者的端上动作，只限 §7 表里的一次性动作。外部来件仍永远不算批准。

## Context

「聊天是主入口」（ADR-0232）。现在用户一离开 App，就没法和 bot 对话。OpenClaw、Hermes 的核心形态是常驻 Gateway 接二三十个 IM；Lindy、Poke 走短信 / iMessage；Grok Bot、ChatGPT、Claude 进 Slack。这是 Sigla 和竞品差距最大的一项。

已有的基础：Telegram 平台 bot 两网都已建（SIGLA-2382）；SIGLA-2400 做了 `telegram` connector 的 `account_link` 绑定（`/start <所有者 id><nonce>`），以及 `send_message` 给所有者自己发消息（自有写），webhook 只处理绑定。

调研里决定形状的平台事实：

- **WhatsApp**：Meta 条款 4.7 禁止「AI 是主要而非附带功能」的 AI Provider 使用 Business Platform；ChatGPT、Copilot 已于 2026-01-15 退出。例外只有意大利、巴西、EU/EEA、土耳其。开源方案用 Baileys 模拟 WhatsApp Web，有封号风险。
- **iMessage**：没有个人用的官方 API。Apple Messages for Business 必须经 MSP，FAQ 写明不批没有真人坐席的部署（Poke 获批只有二手报道）。开源方案都要一台常开、登录 Messages 的 Mac，富功能要关 SIP；Lindy 自述用 BlueBubbles 时 Apple 账号被永封（二手）。
- **Slack**：没上 Marketplace 的商业 app，读历史限 1 次/分钟、每次 15 条；上架前要先有 10 个以上活跃 workspace，审核最长 10 周。
- **短信**：美国未注册 10DLC 的流量全拦；AI chatbot 用例是否允许，Twilio / TCR 都未写明；每条收费。
- **Discord**：收普通消息只能走常驻 Gateway WebSocket。
- **Telegram**：纯 webhook（`secret_token` 头校验）。私聊支持 topic，bot 可以自己建（Bot API 9.3 / 9.4），且能禁止用户自建或删除。原生流式 `sendMessageDraft`（9.5 起所有 bot 可用，10.3 加停止按钮）。inline 按钮的 `callback_data` 1–64 字节。不收费、不审核。

竞品共识（调研 TL;DR 1–4）：

- 身份锚定在 IM 平台的数字用户 ID，不认用户名。
- 群里按发送者门控，不按群门控。
- 所有者亲手发的话等同 App 里的话；转发、引用、群里他人的内容一律当不可信，但没有一家声称防住了注入。
- IM 里能批 tool 审批。没有一家写过资金或签名类审批能否在 IM 里批。

## Decision

### 1. 领域模型：Channel 是入口，不是新的对话

- **Channel**：所有者与 bot 对话的入口。App（三壳）是内置入口；v1 唯一的外部 Channel 是 Telegram 私聊。
- **线程不变**：一个 bot 恒一条线程（不变量不动）。从 Telegram 进来的消息就是这条线程里的用户消息，额外记一个**入口**（`app | telegram`）。Run 来源仍是 `user`，不新增来源。
- **Channel 身份**：一个外部账号（Telegram 数字 user id）与一个所有者之间的绑定关系。它在入站方向证明「这是所有者本人」，是 Telegram 侧一切权限判断的锚点。
- **Channel 只是入口，不加能力**：模型能看到的输入种类与 App 一致（§10 的语音只是把语音变成文字，等同键盘听写）；App 没有的输入（图片、文件）Channel 也不收。

### 2. 平台范围

| 平台 | 结论 | 理由 |
|---|---|---|
| Telegram 私聊 | **v1** | 平台 bot 现成；webhook 正好落在 Worker 上；有 topic、原生流式、inline 按钮；不收费、不审核 |
| 邮件 | 以后再定 | Cloudflare Email Routing 原生能收，`Authentication-Results` 可信，几乎零成本；但没有按钮、没有流式，审批要回 App |
| Discord 私聊 | 以后再定 | 私聊不需要 Message Content 特权；但收消息要常驻 Gateway WebSocket，Workers 不擅长 |
| WhatsApp | 不做 | 条款 4.7；非官方接法有封号风险 |
| iMessage | 不做 | MSP 要求真人坐席；Mac 中继要常开 Mac、关 SIP，Apple ID 有被封风险。桌面节点（ADR-0261 起）不做 iMessage 入口 |
| 短信 | 不做 | 10DLC 注册、每条收费、AI 用例是否允许未写明 |
| Slack | 不做 | Marketplace 门槛（同 ADR-0291 §4 推迟 Slack connector 的理由） |
| Telegram 群聊 | 不做 | 群里他人的内容能影响所有者发起的那一轮，竞品自认挡不住；Sigla 自有群聊（ADR-0279 起）已在 App 内 |
| Telegram Business（Secretary Mode） | 不做 | 那是 bot 读所有者和别人的私聊，属于 connector 方向，且条款 §5.4 限制交给第三方 |

条款或政策变了（如 WhatsApp 例外扩大），另起决策，不在本 ADR 里预留。

### 3. 身份与绑定

- **一次绑定，两个方向都开通**：沿用 SIGLA-2400 的 `t.me/<bot>?start=<nonce>` 流程（nonce 10 分钟、一次性）。绑定成功即同时得到 `telegram` 连接（connector 推送）和 Channel 身份（对话），不另设配对码。理由：Sigla 的「审批人」就是 App 里那个已登录的所有者，OpenClaw / Hermes 那种「陌生人拿码、运营者在终端批」的流程在这里多余。
- **锚点是 `from.id`**：入站消息一律按 `message.from.id` / `callback_query.from.id` 认人。不认 username（可改、可转让），也不认 `chat.id`（私聊里两者相等，但判据只写一个）。只认 `chat.type == "private"` 且发送者不是 bot 的消息。
- **1:1**：一个 Telegram 账号只能绑一个所有者，一个所有者每个网络只绑一个 Telegram 账号。已被别的所有者绑定的 Telegram 账号再走绑定，直接拒绝并提示先在原账户解绑。connector 层的多账号能力不用于 Channel。
- **未绑定的发件人**：只回一句固定话术（「请先在 Sigla App 的连接页绑定」），不处理内容、不进任何 DO 的业务逻辑。按 `from.id` 限频，最多每小时回一次，免得被当成回声器。
- **反查索引**：`from.id → 所有者` 必须强一致且唯一。用**以外部身份为名的 Durable Object**（`getByName("telegram:" + from.id)`）存所有者 id：按名天然唯一、强一致，不新增 D1。绑定、解绑由所有者 DO 发起，在两边各写一次，所有者 DO 是权威，身份 DO 是索引。不用 KV：KV 最终一致，保证不了唯一。
- **BotFather**：关闭「可被拉进群」（`/setjoingroups`）；开启私聊 topic，并禁止用户自建或删除 topic。

被盗风险明确接受：Telegram 账号被盗，攻击者就能以所有者身份和 bot 对话。上限由 §7 的分档封住。另外，所有者在 App 线程里看得到每条 Telegram 消息（带入口标记），在 App 里解绑立即生效。

### 4. 路由：一个 bot 对应一个 topic

- 每个 bot 在所有者与平台 bot 的私聊里对应**一个 topic**，topic 里的消息进这个 bot 的线程。映射（bot id ↔ `message_thread_id`）存在所有者 DO。
- **生命周期**：绑定时为现有每个 bot 建 topic（`createForumTopic`，名字 = bot 名）；App 里新建 bot 即建 topic；改名同步改 topic 名；删 bot 即删 topic；topic 被删或找不到时，下次需要时重建并更新映射。
- **主聊天**（不在任何 topic 里）只做系统用途：绑定回执、`/help`、bot 列表。bot 列表的每一项都是 topic 链接（`https://t.me/<bot>/<message_thread_id>`，Bot API 10.4）。在主聊天里发自由文本，回 bot 列表，不猜要发给哪个 bot。
- **不需要切换 bot 的命令**：换 topic 就是换 bot。不提供 `/new`，因为一个 bot 只有一条线程。
- `send_message`（connector）发出的消息落在**调用它的那个 bot 的 topic** 里，所有者在下面回复就自然接着这条线程聊。

### 5. 同步、未读与推送

- **App 线程是全量**：Telegram 进来的用户消息和对应的 bot 回复都落进线程，用户消息带「via Telegram」标记。
- **Telegram 不是镜像**：只有两类内容会出现在 topic 里：(a) 从 Telegram 发起的那一轮的 bot 产出（回复、审批卡、回执）；(b) bot 经 `send_message` 主动发的消息。App 发起的对话、Routine 的普通产出不发到 Telegram，避免刷屏，也避免在所有者没选择的地方暴露内容。
- **未读**：从 Telegram 发起的那一轮，bot 产出成功送达 Telegram 时视为所有者已读（服务端前移读位置）。这一轮不产生 App 未读，也不再发 App 推送。Telegram 没给 bot 已读回执，「送达即已读」是能拿到的最近信号。
- **运行中又来新消息**：与 App 里同一时刻发消息走同一套处理（以现行实现为准），两个入口不分叉。

### 6. 污染

| 内容 | 结论 | 记法 |
|---|---|---|
| 所有者在已绑定私聊里亲手打的文本 | 用户消息，不污染 | 入口 `telegram` |
| 所有者本人语音的转写（§10） | 用户消息，不污染 | 标「语音转写」 |
| 所有者点的 inline 按钮 | 端上动作（§7），不是模型输入 | — |
| 转发消息（带 `forward_origin`），整段 | untrusted，开局污染 | `channel`，ref = Telegram message id |
| 引用的外部消息（`external_reply`）、引用片段 `quote` 里不是本线程的部分 | untrusted，开局污染 | 同上 |
| 链接预览的标题和描述 | 不进模型 | — |
| 图片、文件、贴纸、位置、联系人 | v1 不收，回「暂不支持」 | — |

转发内容按 ADR-0292 §3 处理：作者是所有者，内容是第三方的，一律污染。untrusted 内容沿用现有的 nonce 分隔包裹。确认卡的来源一栏显示「Telegram 转发内容」。Telegram 平台元数据（转发来源名、频道名）也是第三方写的，同样包进 untrusted 块。

### 7. 能力分档与审批

| 能力 | mobile | web / desktop | Telegram |
|---|---|---|---|
| 聊天、研究、查看 Run | ✓ | ✓ | ✓ |
| **一次性对外写审批**（发出、自有写、connector 单次调用、云电脑的对外副作用） | ✓ | ✓ | ✓ inline 按钮 |
| **持久变更**（画像写入、建 / 改 Routine、模拟部署管理） | ✓ | ✓ | ✗ 回 App |
| 连接授予、自有写自动开关、bot 配置、BYOK、删数据、停用所有者 | ✓ | ✓ | ✗ 回 App |
| 桌面节点动作确认 | 按 ADR-0274 | 按 ADR-0274 | ✗（按 ADR-0274 在电脑或审批手机上批） |
| **M2 交易审批、启用 / 撤销 agent 授权、调高策略闸** | ✓ | ✗ 推到手机 | ✗ 推到手机 |

- **分档原则**：IM 账号比 Sigla 会话更容易被盗（Telegram 可用短信验证码登录）。一次性动作批错的影响只限那一次；持久变更会让被盗的影响长期留下来，所以回 App；动钱和改授权边界仍只在手机上（ADR-0197 不变）。Telegram 身份泄露的上限：读数据、批一次性对外写、烧所有者的模型额度。**动不了钱，也改不了任何授权和持久配置。**
- **按钮**：`callback_data` 只放审批引用（不放意图）。结算时依次校验：点按钮的 `from.id` 等于本所有者绑定的身份；审批属于本所有者且仍待定；动作属于 Telegram 列为 ✓ 的那几类；未过期（沿用 ADR-0290：聊天来源 5 分钟）。一次性，App 和 Telegram 谁先结算算谁；结算后把 Telegram 那条消息改成结论并撤掉按钮；在 App 里结算的，Telegram 那条同步更新。
- **回 App / 推到手机**：Telegram 上显示卡片摘要，不带批准按钮。持久变更类给「在 App 中处理」深链；手机类显示「已发送到你的手机」，状态变了就更新这条消息。手机推送照旧走 ADR-0197 §2。
- **只在本轮出卡**：Telegram 只显示从 Telegram 发起的那一轮产生的审批卡。Routine 等其他来源的审批照旧推到 App。
- 污染规则照 ADR-0292：污染的 Telegram 轮次里，发出照样逐次确认并加警示；放宽权限的提议直接拒绝。

### 8. 运行时

- **入站**：扩展现有 `apps/bot/src/routes/telegram.ts`。
  1. 常数时间比对 `X-Telegram-Bot-Api-Secret-Token`。
  2. `setWebhook` 的 `allowed_updates` 只订阅需要的几类：`message`、`callback_query`、`my_chat_member`、`stopped_message_generation`。
  3. 按 `from.id` 查身份 DO，再交给所有者 DO，立即回 200。
- **去重**：所有者 DO 按 `update_id` 去重，保留 24 小时（Telegram 未送达的 update 最多存 24 小时）。Telegram 遇到非 2xx 会重发。
- **限流**：每个 Telegram 身份一层 `ratelimits` binding（每分钟条数，KV 可调）；超限只回一次提示。Telegram 进来的轮次和 App 的聊天共用同一份模型额度与配额，不另开账本。
- **出站**：
  - 流式用 `sendMessageDraft`（带 `message_thread_id`），草稿 30 秒过期，所以长 Run 要定期刷新。结束时用 `sendMessage` 落定。用户点停止（`can_stop`）就取消这一轮。
  - 超过 4096 字按段落切分；一律关闭链接预览；遇到 429 按 `retry_after` 退避。
  - 被所有者拉黑（403 / `my_chat_member` 变成 kicked）时，连接转 `needs_reauth`，Channel 身份同时停用；重新绑定即恢复（沿用 SIGLA-2400）。
- **两网各自独立**：testnet 平台 bot 对应 testnet 环境，mainnet 平台 bot 对应 mainnet 环境。同一个 Telegram 账号可以两网各绑一个所有者。平台 bot 的用户名随 [ADR-0304](./0304-brand-rename-to-sigla.md) 品牌改名一起处理，本 ADR 不定。

### 9. 渲染

- bot 正文由 `domain/` 里的受限 markdown AST（ADR-0211）转成 Telegram `MessageEntity`，不拼 `parse_mode` 字符串，省掉转义问题。是否改用 Rich Message（Bot API 10.1）由实现时评估，不强制。
- 链接规则同 mobile：只有本条回答 tool 结果里出现过的 URL 才渲染成可点链接，其余一律纯文本。
- 卡片：审批卡、提案卡、回执用文字摘要，从和 App 卡片同一份意图快照生成，不由模型复述。回报卡片、图表、持仓表这类富组件给文字摘要，加「在 App 中查看」深链（落到该线程或该审批）。

### 10. 语音

- 所有者发来的语音消息：`getFile`（Bot API 下载上限 20 MB）后转写，转写稿作为用户消息进线程并标「语音转写」，音频不落盘。单条时长上限 5 分钟，超长回提示。
- 转写引擎优先用 Workers AI（Cloudflare 本来就是数据处理方，不新增供应商）。写 PRD 前先 spike 中英文转写质量；不达标再换，结论记进 PRD。

### 11. 隐私、留存与披露

- Telegram 进来的消息就是线程消息，留存与 App 一致，不适用 connector 正文 30 天过期（ADR-0299）。数据分类为 `standard`。
- 绑定页与绑定成功回执里写明三件事：Telegram 会在它的服务器上保存这些对话，bot 对话不是端到端加密；解绑后 Telegram 里的历史 Sigla 删不掉（bot 只能删 48 小时内自己发的消息）；Telegram 账号的安全就是这个入口的安全，建议开两步验证。
- Telegram 开发者条款 §4.3 禁止为数据集、模型训练收集数据。所有者和自己的 agent 对话就是服务本身，不另做收集，不冲突。

### 12. 解绑与生命周期

- 在 App 连接页解绑：同时撤掉 `telegram` 连接和 Channel 身份，清身份 DO 索引、topic 映射与去重记录，并给 Telegram 发一条「已解绑」。之后来自该 `from.id` 的消息按未绑定处理。
- 删 bot：删对应 topic。清除所有者数据或硬删所有者：先按解绑处理，再删数据。
- 绑定后 Telegram 那边发来的第一条消息，App 里推一条系统通知（「Telegram 已开始与你的 bot 对话」），让所有者能及早发现被盗绑定。

## Considered Options

- **Gateway 常驻进程（OpenClaw / Hermes 形态）**：要接 Baileys、Discord Gateway 这类长连接才需要。v1 的 Telegram 走纯 webhook，Worker + 所有者 DO 就够；邮件也是推送式。否决。
- **IM 会话与 App 线程分开（Hermes 按 chat 开 session、`/new` 新会话）**：违反「一个 bot 恒一条线程」，记忆和审批历史会断成两截。否决。
- **单一对话、用命令切 bot（`/bot <名>`）**：要记住「当前 bot」这个隐藏状态，切错了就把话说给了别的 bot。Telegram 的私聊 topic 让切换变成看得见的界面。否决。
- **全量镜像**：App 发起的对话也推进 Telegram。刷屏，还把内容放到所有者没选择的地方。否决。
- **Telegram 什么都能批（OpenClaw / Hermes）**：Sigla 的 bot 动钱、有持久授权，范围比它们大。否决，改为按一次性 / 持久 / 资金分档。
- **Telegram 也能批资金写**：违反「签名在用户手机上」（ADR-0232 支柱）和 ADR-0197 §2。否决。
- **陌生人配对码（OpenClaw 8 位码、Claude Code Channels 6 位码）**：它们是单机网关，运营者就是批码的人；Sigla 的所有者在 App 里，从 App 发起深链更短、更不容易被钓鱼。否决。
- **收图片**：截图问行情是高频需求，但 App 自己还不收图片，Channel 先收会出现「Telegram 能、App 不能」的分叉。留给 bot 整体的多模态输入一起决定。
- **反查索引放 KV 或 apps/server 的 D1**：KV 保证不了唯一；server D1 要多一跳 RPC，且把 bot 的入站热路径挂在 server 上。否决，用以身份为名的 DO。

## Consequences

- `contexts/bot/CONTEXT.md` 的 Channel 词条从「不在本节建模」改为正式建模，新增「Channel 身份」，并给污染来源与未读补上 Channel 规则。
- 所有者 DO 新增：Channel 身份、topic 映射、`update_id` 去重；随 DO 迁移版本号走。新增以身份为名的 DO 类（一次 `new_sqlite_classes` 迁移）。
- `TaintSourceKind` 加 `channel`；线程消息加入口字段，三壳都要渲染「via Telegram」标记。
- 审批结算多了一种端：Telegram 按钮，按 §7 分档。审批读模型和审计事件要记「在哪端结算」。
- 平台 bot 要在 BotFather 改三项配置（关进群、开私聊 topic、禁止用户建删 topic），两网都要做，并重新 `setWebhook` 设定 `allowed_updates`。
- 新增 Workers AI 绑定用于语音转写。
- 以后接邮件或 Discord 时沿用 §1 的模型（入口、Channel 身份、只是入口不加能力）和 §7 的分档；不同的只有身份证明方式（邮件靠 `Authentication-Results`）和是否有按钮。
