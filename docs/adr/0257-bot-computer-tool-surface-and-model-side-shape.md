---
status: accepted
date: 2026-11-09
supersedes: []
amends:
  - 0221-bot-tool-packs-registry-and-deferred-loading
superseded_by: []
amended_by:
  - 0259-bot-computer-for-routines
codified_in: []
---

# 0257. 云电脑工具面：一个同步 shell + 四个文件工具，`computer_local` 效果档，输出进上下文按头尾截断

Date: 2026-11-09

## Status

Accepted（2026-11-09，SIGLA-2181 设计会话；大佬授权「结合业务场景按最佳实践代为决策」）。所属 map：SIGLA-2154「Bot 云电脑（Computer）系统设计」。修订 ADR-0221 §3（`ToolEffect` 新增 `computer_local`，`computer_effect` 收窄为对外可见副作用）。承 ADR-0216 §5、ADR-0218、ADR-0219、ADR-0220、ADR-0254、ADR-0255、ADR-0256，不改它们。术语见 `contexts/bot/CONTEXT.md`「云电脑」「工作区」「产物」「待机」。 规格见 [`docs/bot/computer.md`](../bot/computer.md)。

## 修订（2026-11-10，执行端建模）

[ADR-0261](./0261-bot-desktop-node-tool-surface-and-execution-target-model.md)：桌面节点另起 `desktop__*` 包，本包契约不变；§2 `ToolEffect` 再加一档 `desktop_command`；§10 GUI 操控的预留命名空间从 `computer__desktop_*` 改为 `computer__gui_*`；§5 外壳的卡片带 `executionTarget`。

本 ADR 只定**终端 / 文件**（第一版）的工具面；浏览器与 computer use 只留命名空间（§10）。

依据：SIGLA-2156（开源工具面：Claude Code Bash + Read/Write/Edit、Codex shell + apply_patch、OpenHands execute_bash + str_replace_editor、Hermes terminal + read/write/patch，`docs/research/bot-computer/open-source.md`，分支 `research/bot-computer-open-source`）、SIGLA-2160（第一版只给聊天 Run、命令在 Run 内跑完、产物外置、用户可上传）、SIGLA-2163（三端线程内联卡 + 查看器，原型分支 `prototype/sigla-2163-computer-viewer`）。

## 修订（2026-11-09，Routine 使用云电脑）

[ADR-0259](./0259-bot-computer-for-routines.md) §1 修订 §6：可见条件从只给 `user` 来源扩到开了「允许使用云电脑」的 Routine；§6 新增错误码 `computer_busy`，已并入 §5 封闭清单；Routine 来源超出日内上限复用 `computer_allowance_exhausted`。

## Context

- 核心场景是「跑分析」：拉自己的持仓 / 成交与公开行情 → 写 Python 脚本 → 跑 → 改 → 出图表 / 报表交给用户。
- 每 Run ≤ 12 次 tool 调用（`RUN_TOOL_CALL_BUDGET`），`computer__*` 计入（ADR-0255）。
- 现有 `ToolEffect` 四档里后三档都建 Approval；`read` 推导为可重跑。云电脑的命令会改工作区（不是 `read`），但出网层已拦掉一切对外写（ADR-0256 §1–§3），不需要人审。
- 三端的实时画面由 `BotComputer` 直推客户端（SIGLA-2163），不经模型。
- BYOK 四家 provider，任何形态都不能依赖某家专有特性（ADR-0221 Context）。

## Decision

### 1. 工具清单：5 个，都在一个 `computer` 包里

| 工具 | 作用 | effect | concurrency |
|---|---|---|---|
| `computer__exec` | 在工作区执行一条 shell 命令，同步等结束 | `computer_local` | `parallel` |
| `computer__read_file` | 按行分页读文本文件，带行号 | `read` | `parallel` |
| `computer__write_file` | 整文件写入（新建或覆盖），自动建父目录 | `computer_local` | `parallel` |
| `computer__edit_file` | 精确替换：`oldText` 必须在文件中唯一出现（或 `replaceAll`） | `computer_local` | `parallel` |
| `computer__export_artifact` | 把工作区文件复制出电脑，成为挂在线程上的产物 | `computer_local` | `parallel` |

- 列目录、搜索、移动、删除、看图片元数据都走 `exec`，不另设工具：它们没有 shell 之外的语义，单设只会稀释选择、多耗预算。
- 文件写入单设工具而不是让模型写 heredoc：转义错误是 shell 写文件最常见的失败，且结构化入参让查看器能把写入渲染成文件 diff。写与改分两个工具（同 Claude Code Write / Edit）：每个 schema 只表达一种意图，模型不会把整文件当补丁传。
- 不做 `apply_patch`（Codex）：多文件补丁格式对非 OpenAI 模型不友好，分析脚本也多是单文件。
- `concurrency: parallel`：同一 Run 内并行调用与多 Run 共用一台机都不排队（ADR-0254 §5），写同一文件的竞争由模型自行承担，不加文件锁。

### 2. 效果档：新增 `computer_local`（修订 ADR-0221 §3）

- `ToolEffect` = `read | venue_write | persistent_change | computer_local | computer_effect`。
- **`computer_local`**：只改变[[云电脑]]内部状态，外部不可见（因为出网白名单只放只读请求）。推导 `recovery: report`（被驱逐后不重发，命令不幂等），**不建 Approval**，`clearableOutput: false`。
- **`computer_effect`** 收窄为「云电脑里对外可见的副作用」：浏览器发帖、提交表单、上传、购买（ADR-0256 §9），走 ADR-0218 管线，对应同名 Approval kind。终端第一版没有工具用它。
- `read_file` 用 `read`（重跑安全，`clearableOutput: true`）。它也会唤醒机器、计费，这不影响幂等性。
- 不把 `exec` 声明成 `read` + 手动 `recovery: report`：语义说谎，污染判定、审计口径都按 effect 读，会把「改了工作区」记成只读。

### 3. `computer__exec`：只做同步，单次进程

入参 `{ command: string, cwd?: string, timeoutSec?: integer }`：

- `cwd` 缺省 `/workspace/<botId>`（ADR-0254 §1 的约定子目录，不存在就建）；必须落在 `/workspace` 下，否则 `invalid_input`。
- `timeoutSec` 缺省 120，上限 600（ADR-0255 §4，KV `BOT_CONFIG.computer` 可调）。到点杀掉整个进程组，返回 `command_timeout`，附已产生的输出。
- 每次调用是独立的非交互进程（`bash -lc`，stdin 关闭）：`cd`、`export`、shell 变量**不跨调用保留**，description 写明「需要状态就写进文件或脚本」。不做常驻 shell 会话：它要求跨调用的进程存活，与「Run 结束即回收进程」（ADR-0254 §5）冲突，且会话状态对查看器和审计不可见。
- **不做后台进程 + 轮询**（`run_in_background` / `poll`）：第一版命令必须在 Run 内跑完（SIGLA-2160），轮询每次占一次预算，10 分钟同步上限已覆盖「下载数据 + 跑分析」。回测这种长任务归 `strategy`（ADR-0227）。Routine 开放云电脑时再一并设计。
- 非零退出码**不是工具错误**：照常返回结果，由模型读 `exitCode` 与输出自行判断。

### 4. 输出怎么进上下文

- 实时流（stdout / stderr 增量）只走 `BotComputer` → 客户端的查看器通道，**不进模型**。模型只在命令结束后拿一次结果。
- `exec` 结果：`{ exitCode, output, durationMs }`。stdout 与 stderr 按到达顺序合并成一段 `output`（与终端看到的一致；分开两段会让模型对不上报错和上下文）。
- **截断**：每次结果的文本上限 16,000 字符（KV 可调）。超出时保留头 25% + 尾 75%，中间插入 `…[省略 N 字符，完整日志见 <logPath>]…`，并在外壳给 `truncated: { shownChars, totalChars, logPath }`。尾部多留，因为报错与汇总都在末尾。
- **完整日志**写进工作区 `/workspace/.sigla/logs/<toolCallId>.log`，模型要时用 `read_file` 分页或 `exec grep` 查。日志只留最近 100 份（轮转），计入工作区 5 GB 上限。
- `read_file` 入参 `{ path, offset?, limit? }`（行号起点 / 行数，缺省前 2,000 行），输出带行号，同样受 16,000 字符上限，超出时给 `truncated` 并提示下一个 `offset`。二进制文件不读内容，返回 `{ binary: true, sizeBytes, mime }`。
- `write_file` / `edit_file` 结果只回 `{ path, sizeBytes }`（edit 另回 `replacements`），不回显文件内容。

### 5. 输出外壳与错误码

- 云电脑包用自己的外壳 `{ asOf, truncated?, cards, environment? }`：沿用 ADR-0219 的 `asOf` / `truncated` / `cards`，去掉对它没有意义的 `venue` / `network`。
- `environment` 只在**本次调用触发了重建**时出现：`{ rebuilt: true, reason: "snapshot_expired" | "image_changed" | "reset" }`，告诉模型装过的包没了、文件还在（ADR-0254 §4、§7）。平时不出现。
- 污染：所有文本字段（`output`、文件内容、路径与文件名）一律用 ADR-0220 的 nonce 信封包住；事实表 `taintSource: true`，调用即给 Run 打 `readUntrusted`（ADR-0256 §4）。
- 错误码形状沿用 `{ error, message }`，作为结果回给模型、不中断本轮（ADR-0219 §5）。公共码用 `invalid_input` / `internal`；云电脑包声明的码收拢为一份封闭清单：

| 码 | 何时 | 出处 |
|---|---|---|
| `computer_unavailable` | 熔断、封禁、CF 起机失败、启动超过 60 s | ADR-0255 §8、ADR-0256 §7 |
| `computer_allowance_exhausted` | 平台额度可用 ≤ 0，命令未执行 | ADR-0255 §3 |
| `computer_busy` | 所有者同时在跑的调用已满（总数 / Routine 来源各有上限），暂时性 | ADR-0259 §6 |
| `computer_interrupted` | 平台意外停实例，改动回到上次待机现场 | ADR-0254 §6 |
| `computer_reset` | 所有者重置云电脑，命令被终止 | ADR-0254 §7 |
| `command_timeout` | 超过 `timeoutSec`，附已产生输出 | §3 |
| `path_not_found` | 读 / 改 / 导出的路径不存在 | §4、§8 |
| `edit_conflict` | `oldText` 未出现或出现多次（且未给 `replaceAll`） | §1 |
| `disk_full` | 写超工作区 5 GB | ADR-0255 §7 |
| `artifact_rejected` | 导出文件超大小上限或类型不在清单 | §8 |

### 6. 可见性与加载

- 5 个工具全部 `exposure: direct`：定义合计约 1,000–1,500 token（主要是 `exec` 的环境说明），远低于 ADR-0221 §5 的 10% 阈值；放进延迟集只会让每次分析先浪费一次 `tool_search`。
- 包的可见条件：权益 `bot.computer = 1`（ADR-0255 §9），且事实表 `sources: ["user"]`（第一版 Routine 看不到，SIGLA-2160）。
- 熔断、封禁、额度耗尽、待机都**不改变可见集**，只在调用时回错误码：可见集稳定才能保住 prompt cache 前缀，也让模型能如实告诉用户「云电脑暂时不可用」。
- 不做每 bot 的云电脑开关：ADR-0221 §4 的「启用 venue」管的是 venue 面；云电脑是所有者级共享机器，按 bot 关只省一点提示 token，需要时再加。

### 7. 唤醒对模型透明

- 机器在待机或没有时，工具调用挂起到机器就绪再执行（ADR-0254 §3「只由 tool 调用唤醒」）。启动时间**不计入** `timeoutSec`；启动单独设 60 s 上限，超时回 `computer_unavailable`。
- 三端内联卡显示「启动中」（SIGLA-2163），模型侧只有重建时才看到 `environment`（§5），不回启动耗时：模型拿到也只会复述给用户，徒增噪音。
- 同一时刻多个调用触发唤醒，只起一次机，全部挂在同一次启动上。

### 8. 产物与上传

- **导出**：`computer__export_artifact({ path, title? })`。文件复制到 R2，挂在当前 Run 的助手消息上，返回 `cards: [{ kind: "computer.artifact", artifactId }]`（卡片 kind 登记进 `CARD_KINDS`，ADR-0221 §6）。
  - 单文件上限 25 MB，每 Run 至多 10 个产物（KV 可调）。
  - 类型清单：图片（png / jpg / webp / gif，svg 导出时栅格化为 png）可内联预览；csv / json / md / txt / pdf / xlsx 只给下载；html 只下载、永不在 App 内渲染（XSS）。清单外回 `artifact_rejected`。
  - 产物不依赖电脑：待机、重置都不影响，随线程删除（ADR-0254 §4、§8）。
- **上传不是工具**：用户在输入框附文件 → 写入 `/workspace/uploads/<文件名>`（重名追加序号）→ 用户消息里带一行「已上传到 `<path>`」，模型照常读到。机器在待机时先暂存 R2，下一次 `computer__*` 调用唤醒时先落盘再执行，**不为上传单独唤醒**。上传文件同样算 untrusted（ADR-0256 §4 已覆盖：读它的工具输出被包装）。上传大小上限与产物相同。

### 9. 账户上下文怎么进电脑

「分析我的持仓」不让模型先调 `hl__get_account` 再把结果抄进文件：数据会过一遍上下文、耗 token，还会被截断。改为：

- 容器启动参数的类型化白名单（ADR-0256 §6）加入两个公开值：`SIGLA_NETWORK`（`mainnet` / `testnet`）与 `SIGLA_ACCOUNT_ADDRESSES`（所有者已关联的账户地址，逗号分隔）。地址是链上公开信息，不在 ADR-0217 §6 禁入清单里。
- 镜像预装 Python 3（pandas / numpy / matplotlib / requests）与 Node LTS；脚本经出网白名单直接读 HL `POST /info`（ADR-0256 §1，受所有者令牌桶约束）。
- `exec` 的 description 写明这两个变量与预装清单。镜像具体内容与更新节奏归规格。

### 10. 浏览器与 computer use：只留命名空间

- 浏览器：`computer__browser_*`。倾向 OpenClaw 形态（`snapshot` 回 a11y 树 + `ref`、`act` 按 `ref` 点击 / 输入、`screenshot` 取像素），对外可见的动作用 `computer_effect` 走审批（§2、ADR-0256 §9）。
- GUI：`computer__desktop_*`。
- 具体清单与 schema 归各自上线时的设计票，本 ADR 不定。

### 11. 预算

维持每 Run 12 次，不给云电脑单开预算。典型分析「写脚本 → 跑 → 改 → 再跑 → 导出」约 5 次，§9 省掉了「先读账户再抄进文件」的调用。

## Consequences

- `ToolEffect` 加一档，注册表断言与 `recoveryOf` 随之更新；Approval kind 不变（`computer_local` 没有 Approval）。
- `BotComputer` 要提供两条通道：给 Worker 的同步 RPC（exec / 文件 / 导出，返回截断后的结果）与给客户端的实时流（查看器）。两者同一份进程输出，流只给人看。
- 日志轮转、上传落盘、产物复制都在 `BotComputer` 里做，不进模型可见的工具面。
- 每个云电脑结果都带 nonce 信封，Run 必然污染；这是 ADR-0256 §4 的既定代价。
- 镜像预装清单会进 `exec` description，镜像一变，description 与 snapshot（ADR-0254 §4）都要跟着变。

## Rejected

- **只给一个 `computer__exec`**：写文件靠 heredoc，转义出错率高；读大文件没有分页，只能 `head` / `sed` 拼；查看器拿不到结构化写入。
- **全细粒度（list_dir / glob / grep / move / delete 各一个）**：shell 里一行的事拆成工具，12 次预算撑不住，选择质量也下降。
- **`exec` 记成 `read`**：见 §2。
- **把 `exec` 记成 `computer_effect` 并人审**：每条命令都弹确认，分析流程不可用；出网层已经把「对外写」关掉了，人审没有防住任何东西。
- **常驻 shell 会话 / 后台进程 + 轮询**：见 §3。
- **stdout / stderr 分开返回**：模型对不上报错发生在哪一步；终端用户看到的也是合并流。
- **只截头或只截尾**：只截头丢掉末尾的报错和汇总；只截尾丢掉命令开头的上下文。头尾都留是 Codex / Claude Code 的共同做法。
- **延迟加载云电脑包**：定义体积小，每次分析多一次 `tool_search` 不划算。
- **上传做成工具**：上传是用户动作，不是模型动作；做成工具反而要让模型去「申请」用户已经给了的文件。
- **模型先读 venue tool 再写文件**：见 §9。
