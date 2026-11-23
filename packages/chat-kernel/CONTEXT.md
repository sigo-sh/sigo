# Chat Kernel

三种会话（Bot 线程 / 私信 / 群频道）共用的统一消息视图横向包（`@sigla/chat-kernel`，[ADR-0365](../../docs/adr/0365-unified-chat-surface-chat-kernel-message-view-and-rich-text-entities.md)）。React-free，不 import 任何 context、壳或其它 `@sigla/*` 包（lint 钉死）。它**没有领域不变量**：只有形状与纯函数——按 ADR-0102 四桶判据归 `packages/`。

分层：L1 [`conversation-store`](../conversation-store/CONTEXT.md)（缓存 / 同步 / 待发送）→ **L2 本包（统一视图）** → L3 各 context 的 headless 投影（`contexts/social`、`contexts/bot`）→ L4 每壳一套统一界面（web `@sigla/widgets/chat`，mobile `apps/mobile/src/ui/patterns/chat`）。界面只认本包，看不到任何 wire 类型。

## Language

**统一消息视图（Chat Message View）**:
`ChatMessageView`——界面画一条消息要的全部：`id`、`seq`（来源内序号，bot / 乐观消息 = null）、作者 `{ kind: human | bot | system, id, role? }`、**有序内容块** `content`、`replyTo`、`reactions`、`status`、`statusReason`、`edited`、`removed`、`underReview`、`createdAt`。由各 context 投影产出。
_Avoid_: 界面直接读 `UIMessage` / `ChannelMessageView` / `GroupMessageView`、在视图上挂回调

**内容块（Chat Content）**:
`text`（`RichText`）| `card`（`{ kind, payload }`）| `attachments`。有序：一条 bot 消息里文字与工具卡片交替。卡片 `kind` 带所属 context 前缀（`social/position`、`bot/proposal`），渲染器由壳按 kind 注册进 `CardSlot`；`payload` 由来源解释。
_Avoid_: 「一个正文 + 一张卡」的形状、在本包解释卡片载荷

**富文本（Rich Text）**:
`RichText` AST：块（段落 / 标题 / 列表 / 表格）+ 行内（文字 / 粗体 / entity）。**类型上没有 src / 远程资源**（ADR-0211 §4 扩到三种会话）。人写的消息经 `richTextFromPlain`（纯文本 + entities → 单段落，不解析 markdown）；bot 的受限 markdown 解析器迁入后（SIG-247）也输出它。
_Avoid_: 节点带 url / src、渲染器自己识别链接

**Entity**:
正文里的一段语义区间：`mention`（`user | bot | all`，`self` = 提及观看者）、`cashtag`（`$BTC`）、`link`（只存 http(s) URL，打开走壳的跳转页）、`skill`。偏移按 UTF-16、左闭右开。`validEntitiesOf` 丢掉越界 / 重叠 / 非 http(s) 的条目。
_Avoid_: 按码点算偏移、链接存 `javascript:` 等非 http(s) URL

**操作词表（Chat Action）**:
`CHAT_ACTIONS`：copy / reply / react / edit / remove / report / report-author / retry / discard / pin / moderate / save-skill。本包只定义词；哪条消息能做哪个由各 context 的 `actionsOf` 按编辑时限、群角色、请求状态算（领域不变量）。
_Avoid_: 在本包或界面里判时限 / 角色

**会话模型（Chat Thread Model）**:
`ChatThreadModel<B, A>`——界面向一条会话要的全部：`items`、同步态、`isEmpty`、翻页、未读分界与规则、`actionsOf`、`send(draft)`（回复 = 带 `replyToId` 的发送）、`react` / `edit` / `remove` / `retry` / `discard`，写操作按消息 id 寻址。实现住各 context 的 `headless/`（私信：`useDirectConversation().thread`）。

**分组（Grouping）**:
`chatTimeMarksOf`：换本地日必插带日期词的分隔，同日隔 ≥ 1 小时插只带时刻的分隔（两壳都显示）。`chatAuthorRunsOf`：同作者 5 分钟内连发并成一组（时间分隔与系统消息断组）。

## Relationships

- **social → chat-kernel**、**bot → chat-kernel**：各自把 wire 消息投影成 `ChatMessageView`、实现 `ChatThreadModel`；本包不认识它们。
- **widgets/chat → chat-kernel**（web）、mobile `ui/patterns/chat` → chat-kernel：统一界面只依赖本包与 uikit。
- mobile 的 `src/ui` 不 import 任何业务包（ADR-0331 §5，连本包也不 import）：`ui/patterns/chat/chatTypes.ts` 保留一份逐字段一致的结构类型；需要本包 entity 区间维护的输入框住 `apps/mobile/src/platform/chat/ComposerInput.tsx`（ADR-0365 §4）。
- 两壳共用的列表 / 骨架 / 滚动住各自壳的 `platform/chat/`：它们同时被 bot 与 social 两个渲染面消费，不属于任一来来源，也不属于本包。
- 与 `conversation-store` 互不依赖：`ChatSyncState` / `ChatUnreadRule` 与它结构相同，壳把模型直接交给列表。
