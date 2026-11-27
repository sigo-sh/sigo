---
status: proposed
---

# 对话视图：从 agent 自己的对话记录投影，终端仍是唯一事实源

Sigo 的定位是基于 Herdr 的 ADE。卡片里的 agent 终端除了原样显示 TUI，还要能切换成对话视图（气泡、Markdown、折叠的工具调用和底部输入框）。移动端尤其需要它，因为 40 列终端加中文输入法很难用。本 ADR 定下对话视图的数据从哪来、终端和对话怎样对应、放在哪个 context，以及怎样回到终端。

2026-11-27 在 herdr-core 0.1.22 上实测（本机 71 个 live 终端），详见 [对话数据源调研](../research/agent-chat-sources.md)：

- **状态已经可用。** Terminal 带 OSC 7501 上报的 `status`（`state`、`kind`、`progress`、`msg`、`title`）、`turn` 和 `foreground.pid`，Sigo 已按 ADR-0007 把它投影成 Inbox。
- **三家 agent 都在本地写结构化对话记录。**
  - Claude Code：`~/.claude/projects/<cwd 转义>/<id>.jsonl`，逐行追加，块类型有 `text`、`thinking`、`tool_use`、`tool_result`。
  - Codex：`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`，索引在 `~/.codex/state_5.sqlite` 的 `threads` 表（含 `rollout_path`、`cwd`）。
  - opencode：`~/.local/share/opencode/opencode.db`（session / message / part）。TUI 是本机 `opencode serve --service` 的 HTTP 客户端。
- **core 不知道终端里跑的是哪段对话。**
  - herdr app 的 Claude、Codex 集成 hook 会调 `pane.report_agent_session`，上报对话 id（Claude 还带 `transcript_path`），`herdr pane list` 能看到。但 hc 的 Terminal schema 没有对应字段。
  - 从 core 之外对应时：Claude 可用 `foreground.pid` 读 `~/.claude/sessions/<pid>.json` 拿到对话 id，这条链可靠。Codex 进程不常开 rollout 文件，`threads` 也没有 pid，只能按目录加时间猜。opencode 共享一个 service，从外部看不出某个 TUI 连的是哪段对话。

## 决定

- **终端是唯一事实源，对话视图只是投影。** 对话视图读 agent 自己写的对话记录，不解析屏幕文字，也不另起 SDK 或 headless 进程。另起进程会让 TUI 和对话视图变成两段对话，违背“core 持有终端生命周期”。
- **输入走同一个终端。** 对话视图的输入框用 `terminal.send` 发送（粘贴加回车），和 ADR-0004 一样，发送即接管。不调用任何 agent 私有 API。草稿和断线规则同 ADR-0004：保留未发送的草稿，已发出但结果未知的输入不自动重放。
- **终端和对话的对应关系以 core 为准。** 向 herdr-core 上游提出：Terminal 带一条对话记录引用 `conversation: { app, id, path? }`，由 agent 集成通过 OSC 7501 子记录或同类机制上报，随对话切换（`/clear`、resume）更新，程序退出后清空。Sigo 只读这个字段，不自己猜。
- **上游没提供前的过渡办法。** Companion 只对 Claude Code 做对应：`foreground.pid` → `~/.claude/sessions/<pid>.json` → `sessionId` → 对话记录文件。读的是 agent 自己写下的映射，不是推断。Codex 和 opencode 的对话视图先不可用，不按目录和时间猜，因为猜错会把别的对话内容展示到这张卡片上，比没有更糟。core 带上 `conversation` 后，删掉 pid 这条路。
- **新建 `conversations` context。** 和 `terminals` 一样放在两侧共享的那一层：
  - `/contract`：线上的对话消息模型和流事件。
  - `/server`：每种 agent 一个对话记录适配器，加上对话投影服务（React-free），Companion 和直连本机 core 的桌面工作台共用。
  - `/client`：订阅、分页和合并流程。
  - 依赖 `terminals`（TerminalAddress、`status.app`、`foreground`），不反向依赖。
- **统一的消息模型。** 适配器把各家记录归一成一组有序条目：用户消息、assistant 文本、思考（默认折叠）、工具调用及其结果（折叠成一行摘要，可展开）、系统提示。认不出的记录丢弃并计数，不报错。条目带来源记录的稳定 id，增量合并时用来去重。
- **流式传输，不轮询。** 打开对话视图时，先返回最近 N 条；往上滚动时按游标分页；之后按增量推送。JSONL 记录监听文件，从上次读到的偏移量继续读；SQLite 记录按 `turn` 变化触发重读。传输走经中继的流（NDJSON，形状同终端查看流和 Inbox 流），只在端到端加密通道里传。对话内容不进 PresenceSnapshot，不进推送，客户端不写磁盘。
- **按块刷新，不假装逐字输出。** agent 写完一整个内容块才把它追加进对话记录（Claude 实测如此），所以对话视图只能一块一块地出现。“正在生成”的提示用 core 的 `status=working` 和 `progress` 表示，不在客户端模拟打字效果。
- **对话换了就跟过去。** `/clear`、resume 等操作会让同一个终端换成新的对话 id。对话投影发现对应关系变化后（过渡期看 `sessions/<pid>.json` 里的 `sessionId`，上游提供后看 `conversation` 事件），改为跟随新对话，并在视图里插一条“新对话”分隔线。旧对话的内容仍可往上翻，但输入只进入当前这段对话。
- **格式不认识就回退。** 适配器声明支持哪些 agent 版本。版本不在范围内，或连续解析失败超过阈值时，这个终端的对话视图标为不可用并说明原因，卡片回到 TUI。宁可没有对话视图，也不展示错的内容。
- **请求在对话视图里怎么处理。** 终端处于 `blocked` 时，对话视图底部显示请求卡片：问题文本取 `status.msg`。`kind` 为 permission 或 question 时，给出和快速回复同一组按键（`1`–`9`、`enter`、`esc`）；发送前按 ADR-0007 的请求身份核对仍未过期，再发送。识别不了选项时，只显示一个“在终端中处理”的入口，点了切回 TUI。
- **视图模式只存在设备本地。** 每个窗格选 TUI 还是对话视图，记在设备本地，按终端地址存，不写进 LayoutDocument（layout 只写标准字段）。默认值：桌面和 Web 用 TUI，手机用对话视图。没有对应对话的终端（普通 shell、lazygit、版本不支持的 agent）切换按钮置灰并写明原因，不隐藏，保证卡片头部在所有终端上一致。
- **先做本机，远端以后再说。** 带 Machine 前缀的远端终端（如 `tx/t5`）对话记录在远端机器上。core 的 `file.read` 已经支持 `on` 和 `offset`，读取本身不缺通道；缺的是对应关系：不知道远端终端对应哪段对话，就不知道该读哪个文件。所以 core 带上 `conversation.path` 之前，远端终端的对话视图不可用。过渡期不对远端也走 pid 映射，因为那需要跨机器读 `sessions/<pid>.json`，而且 pid 只在远端那台机器上才有意义。

## 需要 herdr-core 上游的能力

1. **对话引用**：Terminal 带 `conversation: { app, id, path? }`，变化时发事件。这是对话视图覆盖 Codex、opencode 和远端机器的前提。
2. **请求选项**：`blocked` 时附带可选项列表（标签和对应按键）。有了它，对话视图和快速回复都能渲染原生按钮，不再只给数字键。

## 术语

以下是新词，定稿后补进 `GLOSSARY.md` 和领域模型第 6 节。agent 自己的会话一律叫“对话”，不叫 session，避免和 CoreSession、AccessSession、AccountSession 混淆。

- **对话（Conversation）**：agent 程序自己维护的一段上下文，有 agent 给的 id。一个终端前后可以跑多段对话。
- **对话记录（Transcript）**：agent 写在本地的对话持久化文件或数据库行。Sigo 只读不写。
- **对话视图（Chat view）**：窗格里以消息形式展示对话记录、并经终端发送输入的视图。与之相对的是终端视图（TUI）。

## 后果

- 每种 agent 都要单独维护一个适配器，私有格式随版本变化。适配器用脱敏的真实记录做夹具，每次 agent 升级都要跑一遍回归。
- 第一版只有 Claude Code 能用对话视图，Codex 和 opencode 要等上游。这一点要在界面上说清楚，不能假装支持。
- pid 映射这条过渡路径绕开了“对应关系以 core 为准”，但读的是 agent 自己写的记录，不推断。上游补上后要删除，开票时就记成待清理项。
- 对话记录里有完整的代码、命令输出，可能还有凭据。它沿用终端内容的保护等级：只走端到端加密通道，服务看不到，客户端不落盘。
- 设备本地的视图模式偏好是新的持久化 key，要按 [存储数据字典](../agents/storage-dictionary.md) 登记。
- 卡片外壳在两种视图之间不变：头部、状态、位置、尺寸都不动。切换视图本身不算接管。
- **从对话视图发送时不改 PTY 尺寸**：对话视图没有终端视口。如果手机在对话视图里发一句话，就把 PTY 改成 40 列，桌面上正在看的 TUI 会被挤坏。所以从对话视图发送只取得输入权，PTY 保持原尺寸；切回终端视图后第一次输入，才按 ADR-0004 改成这台设备的可见尺寸。_这与 ADR-0004“取得输入权即改尺寸”不一致；ADR-0004 仍是 proposed，应在定稿时把这条例外写进去。_
