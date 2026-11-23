---
status: accepted
date: 2026-11-21
supersedes: []
amends:
  - 0211-bot-chat-restricted-markdown-subset-rendering
  - 0237-unified-conversation-protocol-and-store-package
  - 0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection
superseded_by: []
amended_by: []
codified_in:
  - packages/chat-kernel/CONTEXT.md
  - CONTEXT-MAP.md
  - apps/web/AGENTS.md
  - apps/mobile/AGENTS.md
---

# 0365. 统一聊天界面：`chat-kernel` 统一消息视图、纯文本 + entities 富文本、三种会话共用一套界面

## Status

Accepted（2026-11-21）。落地票 SIG-243–SIG-252 全部合入；§9 的 RN 原型结论已回写，§4 的 mobile 输入框落点按实际实现回写（见该节）。

## 背景

Bot 线程、私信、群频道三种会话已经共用同一层同步协议（[0237-unified-conversation-protocol-and-store-package](./0237-unified-conversation-protocol-and-store-package.md)），两壳的消息列表和输入框也已经三方共用。但中间缺一层统一消息视图，造成四处重复或分叉（2026-11-21 现状摸底）：

1. **消息模型两套**：bot 用 AI SDK 的 `UIMessage`，私信和群聊共用 `DmThreadItem`（`contexts/social/src/application/dm/dmThreadView.ts`）。于是 web 有 `BotMessage` 与 `DmBubble` 两套气泡、`BotMessageActionsSheet` 与 `DmMessageActionsSheet` 两套操作菜单、技能选择器与群成员 @ 选择器两套提及选择器。
2. **富文本三套**：bot 是受限 markdown（[0211-bot-chat-restricted-markdown-subset-rendering](./0211-bot-chat-restricted-markdown-subset-rendering.md)），私信是客户端自己切出链接分段（`dmTextSegmentsOf`），群聊是服务端给出的 entity 区间（`groupBodySegmentsOf`）。安全白名单要在三处分别守。
3. **群聊绕开了 `conversation-store`**：`GroupChannelConnector` 自己实现了 pending / failed 待发队列，没有本地副本。[0281-unified-conversation-inbox-entries-private-read-state-and-pulled-group-heads](./0281-unified-conversation-inbox-entries-private-read-state-and-pulled-group-heads.md) §8 原本就要求群频道按会话建 store、副本与待发队列，实现没有落到。
4. **功能长在来源上，没长在界面上**：bot 没有回复和表情回应；web 端 bot 和群聊没有日期分隔；回复、表情回应、编辑、撤回各来源各写一份。

对照 Telegram、Lark、Slack 的客户端：一层本地会话缓存 → 一个统一消息视图 → 一套消息界面，来源差异只体现在作者类型、卡片和横幅这些插槽上。我们缺的就是中间这层。

## 决定

1. **新增 `packages/chat-kernel`**（`@sigla/chat-kernel`，React-free，无领域不变量，按 [0102](./0102-directory-four-buckets-and-slicing-constitution.md) 四桶判据归 `packages/`）。内容只有形状与纯函数：
   - `ChatMessageView`：`id`、`seq`、作者 `{ kind: 'human' | 'bot' | 'system', id, role? }`、**有序内容块** `content: ChatContent[]`（`text`（`RichText`）| `card`（`{ kind, payload }`，kind 带所属 context 前缀，如 `bot/proposal`、`social/position`）| `attachments`）、`replyTo`、`reactions`、`status`（`sending | failed | rejected | streaming | sent`）、`edited`、`removed`、`createdAt`。内容用有序块而不是「一个正文加一张卡」，因为一条 bot 消息里文字和工具卡片会交替出现。
   - `RichText` AST：块（段落、标题、列表、表格）加行内节点（文字、粗体、entity）。**类型上没有 src / 远程资源**，0211 §4 的「只含文字的 AST」从 bot 专属扩到三种会话。
   - `Entity`：`mention`（`user | bot | all`）、`cashtag`（`$BTC`）、`link`（只存 URL，打开走跳转页）、`skill`。偏移按 UTF-16。
   - 纯函数：「纯文本 + entities → RichText」、entity 区间维护（插入删除时平移、删提及整块删）、同作者分组与日期分组。
   - **操作词表**（复制 / 回复 / 回应 / 编辑 / 撤回 / 举报 / 存为技能 …）只定义词，不计算。哪条消息能做哪个操作涉及编辑时限、群角色等领域不变量，由各 context 计算。
   - `ChatThreadModel` 接口：`items`、同步态、`send`、`loadOlder`、`actionsOf`、`reply`、`react`、`edit`、`remove`。实现住 `contexts/bot/src/headless` 与 `contexts/social/src/headless`。
2. **投影边界**：bot 把 `UIMessage` 投影成 `ChatMessageView`，social 把 `ChannelMessageView` / `GroupMessageView` 投影成 `ChatMessageView`。界面层从此看不到任何 wire 类型。`DmThreadItem` 被取代后删除。
3. **群频道改走 `conversation-store`**（落实 0281 §8）：`GroupChannelConnector` 实现 `ConversationConnector<GroupMessageView, number>`，领票、扇出分片、HTTP 补拉（[0279](./0279-group-chat-storage-topology-group-do-authority-fanout-shards-r2-archive.md) §3 / §7）藏在连接器内部；删除自建的待发队列，补上本地加密副本。
   - **发送契约是严格按序单飞（outbox），不是并行 RPC**：同一频道一次只发队首，服务端回显（或显式 ack）确认它之后才发下一条。传输错误停在队首等重连续发；**限速类拒收落 `failed` 并阻塞队首，等用户按倒计时重试**（不自动补发）；策略性拒收落终态 `rejected`，队列继续发后面的那条。群聊与私信共用 `conversation-store` 的同一套 `flushOutgoing`（`flushing` / `awaitingAck` 两个进程内状态）。这不是性能回退，是顺序与幂等的代价；改成并行会让同一发送者的消息乱序、失败无法重放。已读同理只走 store 驱动的 `markRead`，壳不再各自回调（SIG-244 收口）。
4. **统一界面，每壳一套**（修订 0237 §1「两壳各自渲染器不变」）：web 落 `packages/widgets/chat`，mobile 落 `apps/mobile/src/ui/patterns/chat`。组件：`ChatSurface`（列表加输入框外壳，头部 / 尾部 / 横幅插槽）、`MessageRow`、`Bubble`、**唯一的 `RichText` 渲染器**、`CardSlot` 注册表、`MessageActions`（web 悬停操作栏，mobile 长按菜单）、`Composer` + `TriggerPicker`、`ReplyPreview`、`ReactionBar`、日期分隔、未读分界、跳到底部。界面组件只依赖 `chat-kernel` 与 uikit，不 import 任何 context；卡片渲染器由壳按 kind 注册。迁移完成后删除 `BotMessage`、`DmBubble`、两套操作菜单与两套提及选择器。
   - **mobile 的实际落点**：`src/ui` 按 [0331](./0331-mobile-shell-isolation-business-logic-parity-and-shared-component-contracts.md) §5 不 import 任何业务包（含 `@sigla/chat-kernel`），所以 `ui/patterns/chat` 自带一份逐字段一致的结构类型 `chatTypes.ts`；需要 `chat-kernel` entity 区间维护的输入框住 `apps/mobile/src/platform/chat/ComposerInput.tsx`（壳级服务，与 `platform/bot` 同层），由 `ui/patterns/chat/Composer` 经 props 组合。为字面对齐 §4 把输入框挪进 `ui/` 会撞 0331 的零白名单闸，故按实际落点记在这里。
   - **列表库与滚动 / 骨架**仍归壳：web `apps/web/src/platform/chat/`（virtua `ThreadList` + `ThreadSkeleton` + `threadScroll` + `useThreadFollow`），mobile `apps/mobile/src/platform/chat/`（FlashList v2 `ThreadList` + `ThreadSkeleton` + `threadLanding`）。它们同时被 bot 与 social 两个渲染面消费，归属「壳级服务」而不是任一来源，故不在两套统一界面包里。
5. **列表库不换**：web 保留 virtua，mobile 保留 FlashList v2（[0229](./0229-bot-thread-incremental-sync-protocol-and-shell-neutral-thread-store.md) / 0237 §6 已定，现有配置正确）。
6. **人写的消息在 wire 上是「纯文本 + entities」**（Telegram 做法；群聊已是如此）。输入框产出 `mention` / `cashtag` / `skill` entity，服务端校验；链接由服务端自动识别，客户端不再自己切。私信 wire 增加 entities 字段（修订 [0252](./0252-direct-messages-conversation-do-authority-and-per-user-inbox-projection.md) §22 的消息形状）；存量私信消息在投影时现算链接 entity，不迁数据。人写的消息仍不解析 markdown（0211 §5 不变）。
7. **bot 的 markdown 解析器仍自写**（0211 §3 的理由成立：现成库默认放行链接 / 图片 / HTML，关掉靠配置是黑名单思路）。解析器从 `contexts/bot/src/domain/calculators/parseChatMarkdown.ts` 迁入 `chat-kernel`，输出改为 `RichText`（修订 0211 §6 的落点）。语法白名单不变。流式中的消息临时补全没闭合的 `**`，避免整段在字面文字和粗体之间来回跳；消息结束后按原文重新解析。
8. **三方都有的消息能力**：回复 / 引用、表情回应、编辑、撤回在统一视图与统一界面里实现一次。bot 新增回复（引用某条消息作为上下文）与表情回应（作为反馈）。两壳都显示日期分隔。`$BTC` 币种标签进 v1：点开进行情与交易入口。
9. **输入框**：两壳都用原生 textarea / `TextInput`，配合 `chat-kernel` 的 entity 区间维护（`composer.ts`），**不引入 Lexical 等富文本编辑器**（RN 上没有对等实现，会让两壳分叉）。RN 原型（分支 `prototype/rn-composer-entities` 的 FINDINGS，`.scratch/chat-composer-entities/FINDINGS.md`，iOS 26.5 模拟器 + 系统拼音软键盘实测；SIG-249）结论：
   - **mobile 用嵌套 `<Text>` children（方式 A）**：高亮就是输入框自己的 attributed text，只有一套排版；方式 B（透明输入框 + 背后高亮层）实测同样对得齐，但要求字体 / 行高 / 内边距 / 滚动偏移手工同步，且不能改字重。web 用 textarea + 背后只画底色的透明文字层（正文照常可见，IME 组字与选区放大镜不受影响）。
   - 程序设置光标只在**插入候选 / 整块删除**后一次性推：下一帧撤成 `undefined`（iOS 不回 `onSelectionChange`，一直挂着会把光标钉死）。
   - 实体内部编辑 **degrade**（实体消失、文字留着；同 Telegram）；整块删除走「实体尾退格」。回写后丢弃第一条与推入位置不符的过期 `sel`，光标提示按文本长度 clamp。
   - 中文 IME 组字期间**不回写文本、不发 entities**（组字路径由 degrade 构造保证不产生回写）；发送以组字上屏后的正文为准。
   - 未验、后续补：Android（上 Android 前按 `verify-android` 补 IME / selection 顺序一轮）、真机、硬件键盘 / 听写 / 粘贴 / 撤销 / 自动更正 / 跨 entity 选区替换、组字期间输入 `@`、点按进入 entity 中间。
10. **闸**：`pnpm arch:chat-surface` 三条（进 `arch:audit`）：
    - 壳里渲染消息正文只能经过 `RichText`：禁第三方 markdown / HTML 渲染器；`parseChatMarkdown` / `completeStreamingMarkdown` 的产出只能喂 `<RichText text={…}>`。
    - `packages/widgets/chat` 与 `apps/mobile/src/ui/patterns/chat` 不得 import 任何 context（mobile 受 0331 §5 约束，连 `chat-kernel` 也不 import，类型在本地 `chatTypes.ts`，需要 kernel 纯函数时经 `platform/chat/chatKernelBridge.ts` 中转）。
    - social 与 bot 的消息渲染面不得互相 import 渲染器；共用列表 / 骨架 / 滚动住 `platform/chat/`。
    红绿 fixture：`pnpm arch:chat-surface:fixtures`（CI fixtures job）。

## 考虑过的选项

- **引入 assistant-ui（含 `@assistant-ui/react-native`）**：消息模型是 user ↔ assistant，装不下多人群聊（seq、角色、审核、请求状态机），只能给 bot 用，三种会话会分成两套界面；它的 runtime 要持有消息状态，与 `conversation-store` 冲突，只能退化为经 external store 适配的渲染器；默认 markdown 会渲染链接和图片，不满足 0211。
- **Stream / Sendbird 等全家桶 SDK**：UI 绑死它们的后端，存储权威与审核已裁决自持（0279 / 0282）。
- **bot markdown 换 mdast / micromark**：输出端按节点类型投影也能做到白名单，但解析器自写只有几百行、是全函数、无依赖，换库没有可证的收益，还要过 [0126](./0126-mobile-third-party-dependency-admission-criteria-and-first-batch.md) 准入。否决。
- **只统一 social、bot 保持独立**：bot 是主入口（[0232](./0232-product-positioning-personal-trading-agent-chat-first.md)），回复、表情回应、日期分隔会继续在 bot 上缺席，两套气泡与操作菜单留着。否决。
- **人写的消息也存 markdown（Discord 做法）**：提及要带用户 id、币种要能校验，markdown 表达不了；也会把 0211 的白名单扩到陌生人内容上。否决。
- **话题串（Slack 式）、会话内搜索、群输入中提示、端到端加密**：这次不做。统一视图留了 `replyTo` 和服务端可读的前提，以后加不需要改形状。
- **bot 进群 / 进私信**：作者类型里已有 `bot`、卡片插槽通用，架构上不挡；但 0252 §5、0284、0306 明确否决过，要开放需另写产品 ADR。

## 后果

- 三种会话的消息界面只剩一套，新能力（回复、表情回应、日期分隔、币种标签）实现一次三方可用；安全白名单只在 `RichText` 一处守。
- 群聊获得离线副本与统一待发队列，`GroupChannelConnector` 的自建队列删除。
- 迁移量大：bot 两壳约 28k 行、私信约 7k 行、群聊消息部分约 6k 行（群设置约 8k 行不动）。按「私信 → 群聊 → bot」分阶段切换，迁移期间新旧界面短暂并存。
- 服务端只改私信 DO 的消息形状（加 entities）。bot 回复与表情回应需要 bot DO 存储与 agent 上下文配合，在对应子票里定细节。
- 落地票：PRD SIG-242，子票 SIG-243–SIG-252（stage 1–6）。
