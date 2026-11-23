---
status: accepted
date: 2026-11-10
supersedes: []
amends:
  - 0265-bot-desktop-node-executor-process-isolation
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
superseded_by: []
amended_by: []
codified_in: []
---

# 0277. 桌面节点后台命令（手机驱动本机 coding agent），H2 放开 Keychain 并补 exec 与换钥两处

Date: 2026-11-10

## Status

Accepted（2026-11-10，SIGLA-2241 设计会话；十问大佬拍板，均取推荐）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。证据：SIGLA-2240 spike，分支 `spike/desktop-node-keychain-scoped` 的 `docs/spikes/desktop-node-keychain-scoped/FINDINGS.md`。

修订：

- **ADR-0274 §2**：`desktop__run` 加 `background`；新增 `desktop__command_output` / `command_stop` / `command_list`。
- **ADR-0274 §3**：启动后台命令确认一次，读它的输出与停止不再确认。
- **ADR-0274 §6 H2**（连同它修订过的 ADR-0265 §2 / §5）：Keychain 整体放开；Sigla.app 加拒 `process-exec`；金丝雀加 exec 一项。
- **ADR-0274 §8**：「不允许留后台进程」改为「只有后台命令可以在调用返回后继续运行；任何命令结束后都不留残留进程」。
- **ADR-0274 §9 / ADR-0267**：Routine 不能起后台命令。
- **ADR-0274 §12 / §13、ADR-0271**：新增错误码 `command_not_found`、事故信号 `safe_storage_tampered`、审计 stage 不变。
- **ADR-0210 §4**：main 读写 `safeStorage` 时加防换钥检测（§8）。
- bot CONTEXT「来源（Run Source）」新增 `desktop_command`。

规格：[`docs/bot/desktop-node.md`](../bot/desktop-node.md) §0 / §3 / §4 / §5.2 / §5.4 / §5.5 / §6 / §7 / §9 / §10 / §11 / §12 / §14 随本 ADR 回写。术语见 `contexts/bot/CONTEXT.md`「后台命令」。

## Context

- 大佬的需求：在手机上让 Sigla bot 去自己的 Mac 上驱动 coding agent（Claude Code、Codex、pi 等）干活，跑完把结果发回手机。对标 Grok Bot（v0.71.2 起「bot 在你 Mac 上起的后台任务命令返回后继续运行」+「Waiting on results」）。
- 现行规格不支持：`desktop__run` 单条 ≤ 600 s，结束时整组回收，不许留常驻进程（ADR-0274 §8）。coding agent 一次常跑几十分钟。
- SIGLA-2240 spike 实测（macOS 26.2）：
  - 现行 H2 profile 拒读 `~/Library/Keychains`，Claude Code 的登录态在 Keychain 里，所以沙箱里 `claude -p` 回 `Not logged in`。codex、pi 的凭据在文件里，不受影响。
  - Seatbelt 不能按 Keychain 条目放行，只能整体放开或整体拒绝。
  - 放开后，Sigla 自己的 Safe Storage 条目由 Keychain ACL + partition 守住：沙箱里读它一律弹「输入 login 密码」，借 AX 不填密码按 Allow 无效。
  - 🔴 现有漏洞：Sigla.app 只拒 `file-read* file-write*`，挡不住 exec。沙箱里 exec Sigla main 能不弹框读到 Safe Storage。`/usr/bin/security` 的 `deny file-read*` 同样挡不住 exec。
  - 🔴 放开后多出的面：`security` 能不弹框删掉 Sigla 的条目，再种一条同名条目。条目被删，Electron 会静默新建 key；条目被换，Sigla 启动时会以自己的名义弹密码框，用户输了，agent 私钥就会用攻击者已知的 key 加密。
- 术语：bot CONTEXT 里 `Task` 在 _Avoid_ 列表（留给 V2 跨 bot 接手），所以不叫「后台任务」。

## Decision

### 1. 定位

- 属于产品方向（ADR-0232「替你干活」）。Sigla **不内置、不分发、不托管、不适配**任何 coding agent：它们是用户自己装的 CLI，经通用命令能力运行。
- 不做 `desktop__claude` 一类专用工具，不解析 agent 的输出格式，不透传 agent 自己的权限询问。
- 与 map「Out of scope：嵌入第三方 shell agent 作执行器」不冲突：执行器仍由 Sigla 自研，coding agent 只是执行器起的一条命令，跑在同一个 H2 沙箱里（Seatbelt 由子孙进程继承）。
- 包描述给出常见的非交互用法作提示（`claude -p`、`codex exec`），不承诺兼容性。

### 2. 后台命令与工具

**后台命令**：以 `background: true` 经 `desktop__run` 启动的一条命令，调用返回后继续在这台电脑上运行，有自己的 `commandId`、状态与输出日志，不属于任何 Run。

| 工具 | 入参 | 返回 |
|---|---|---|
| `desktop__run` | 加 `background?: true` | 立即返回 `{ commandId, startedAt }`；`timeoutSec` 不适用 |
| `desktop__command_output` | `{ commandId, cursor?, node? }` | `{ state: "running" \| "exited" \| "killed", exitCode?, killedReason?, output, nextCursor, truncated? }`；按游标增量，单次 ≤ 16,000 字符 |
| `desktop__command_stop` | `{ commandId, node? }` | 整组回收后的终态 |
| `desktop__command_list` | `{ node? }` | 在跑与 24 h 内结束的后台命令 `{ commandId, command, cwd, state, startedAt, endedAt? }` |

- 没有 stdin 写入，不做交互式会话。agent 中途提问没人回答，模型须用非交互参数。
- 后台命令归属**启动它的 bot**：另三件工具只看得到本 bot 在这台电脑上起的后台命令，其余回 `command_not_found`（推导：输出可能含该 bot 线程之外的内容）。
- 三件新工具同属 `ToolEffect` `desktop_action`，都 `taintSource: true`，都计入每 Run 12 次预算。

### 3. 上限（随包常量，不进 KV）

- 每台在跑的后台命令 ≤ 3 条，超出回 `desktop_busy`。前台 `desktop__run` 仍串行，不和后台命令共用队列；ADR-0267 的「每台 2 条在途调用」只算前台调用。
- 单条最长 6 h，到点整组回收，`killedReason: "max_duration"`。
- 输出落盘到执行器自己的目录（受 H2 保护的 userData 内），单条 ≤ 64 MiB，超出保头尾；结束后保留 24 h 后删除。

### 4. 生命周期

| 事件 | 处理 |
|---|---|
| 发起它的 Run 结束 / 取消 | 不动 |
| Sigla 退出、执行器崩溃 | 整组回收，`killedReason: "app_quit"`。不交给 launchd 托管，不留没人管的孤儿 |
| 电脑睡眠 | 有后台命令在跑时，执行器经 main 持有 `powerSaveBlocker('prevent-app-suspension')` 阻止空闲睡眠，托盘标出；合盖照常睡，醒来进程继续 |
| 关开关、移除电脑、父会话结束、运维急停（`enabled = false`）、`disabledCapabilities` 含 `shell`、金丝雀失败停用 `shell` | 全部回收，`killedReason` 分别记 |
| 关「信任这台电脑」 | 不动（启动时已确认过） |
| 任何命令结束（前台或后台） | 照 ADR-0274 §8 对进程组做残留扫描，逃逸进程一律 SIGKILL，标 `leftoverProcesses` |

### 5. 确认

- 启动后台命令 = 一次动作确认，确认内容多一行「后台运行，最长 6 小时」。信任这台电脑照常覆盖这一步。
- `command_output` / `command_list` 不确认：输出来自用户已经批准的那条命令。
- `command_stop` 是收紧类，永不确认，任何来源都接受。

### 6. 回执：新的 Run 来源

- 后台命令结束（任何终态）时，执行器向 DO 发 `command_finished { commandId, state, exitCode?, killedReason? }`。离线时先缓存在本机，上线后补交；同一 `commandId` 只交一次。
- DO 以新 Run 来源 **`desktop_command`** 唤起启动它的 bot 一个 Run：bot 读输出尾部、向用户回报，按正常推送规则推到手机。每条后台命令结束只唤起一次。
- 这个 Run 照常受 12 次工具预算、模型接入可用性与所有者状态约束；所有者非活跃时不唤起，只在线程里落一张后台命令卡的终态。
- 发起它的 Run 不挂起等待。
- 输出恒为污染（ADR-0256），由此产生的下单意图恒需人审（ADR-0261）。

### 7. Routine

Routine 来源不能起后台命令：`background: true` 回 `invalid_input`。无人值守再叠加「结束后再唤起一个 Run」，花费与并发都难界定；以后需要再写新 ADR。

### 8. 可见与停止

- **托盘**：下拉列出每条后台命令（命令摘要、已运行时长），每条可单独停，另有「停止全部后台命令」。托盘原有的「停止」仍只停当前调用与排队中的确认。
- **三端「电脑详情」**：新增「后台命令」列表，任一端都能停（收紧）。DO 镜像在跑的后台命令（id、命令摘要、开始时间、状态），不存输出。
- **线程卡**：后台命令卡（运行中 / 已结束 / 已停止，带运行时长与退出码），卡上只给「停止」。
- **本机审计日志**：记启动、结束、停止，以及停止由哪端发起。

### 9. H2 Keychain 规则（修订 ADR-0274 §6、ADR-0265 §2 / §5）

1. profile **删掉** `~/Library/Keychains` 与 `/usr/bin/security` 两条 deny。前者挡掉的是用户自己 CLI 的登录态，后者本来就挡不住 exec。
2. 🔴 Sigla.app 的 deny 改为 `file-read* file-write* process-exec`。这是现有漏洞，与是否放开 Keychain 无关，必须修。
3. 金丝雀加一项：沙箱里 exec Sigla main 必须 `EPERM`，否则记 `canary_breach`，停用 `files` 与 `shell`。
4. 放开后，沙箱里能不弹框读到所有「只信 `/usr/bin/security`」的条目（spike 本机 84 条中 13 条）。这与 ADR-0274「能力全开、H2 只保护 Sigla」一致：agent 本来就能读 `~/.codex/auth.json` 这类文件。
5. Sigla **不托管任何第三方 token**：Claude Code 不用额外配置即可登录；不注入 `CLAUDE_CODE_OAUTH_TOKEN` / `ANTHROPIC_API_KEY`。

### 10. main 防换钥（补 ADR-0210 §4）

- `agent-keys.json` 存在，但 Safe Storage 条目缺失、`isEncryptionAvailable()` 为 false 或解密失败时：**不静默新建 key**，不用新 key 加密任何东西，记事故 `safe_storage_tampered`，要求用户重新授权 agent。
- 首次建 key 时在 userData 记下条目的 `cdat`（读属性不弹框）；每次启动比对，不一致按上一条处理。
- 文案（接入说明、设置页、安全事故提示）写明：「Sigla 永远不会让你输入钥匙串密码」。
- 实现期评估改用 data protection keychain + access group（`security` CLI 读不到、删不掉、种不进，能彻底去掉社工面）；不在本 ADR 定，换了要修订 ADR-0210 §4。

### 11. 错误码与信号

- 新增错误码 `command_not_found`（`commandId` 不存在、已过保留期，或不属于本 bot），呈现「靠模型」。
- `desktop_busy` 增加后台命令满额一种情形，附 `reason: "background_limit"`。
- 新增事故信号 `safe_storage_tampered`（§10），计入「安全事件为 0」。
- 遥测计数加后台命令的启动、各终态与时长分桶，零内容。

## Consequences

- 手机上能让 bot 在 Mac 上跑长任务、跑完自动回报，对齐 Grok Bot。Claude Code 在沙箱里能登录。
- Sigla 不替任何 coding agent 背兼容性，体验好坏取决于 agent 自己的非交互模式。
- 后台命令最长 6 h 地运行在 H2 沙箱里，未信任时只有启动那一次确认。用户批的是一条命令，但 coding agent 会在之后自己做很多事（尤其带 `--dangerously-skip-permissions` 一类参数时），确认窗要把完整命令原样展示。
- 后台命令期间电脑不会空闲睡眠，耗电增加；托盘可见。
- 放开 Keychain 后，沙箱里的命令能静默读用户 13 类 CLI 式凭据，也能看到 Sigla 条目的存在与创建时间；Sigla 条目的读取仍需 login 密码，删除 / 替换由 §10 检测兜底。残余是社工用户输入 login 密码，靠 §10 文案与 data protection keychain 的后续评估。
- 新增 Run 来源 `desktop_command`，`RUN_SOURCES` 与线程展示、推送都要认它。

## Rejected

- **`desktop__claude` 等专用工具 / 适配 agent 输出**：把 Sigla 绑到第三方 CLI 的版本节奏上，且与「不嵌入第三方 shell agent」的边界模糊。
- **把后台命令交给 launchd，Sigla 退出后继续跑**：没人能看到、停掉它，也没人接它的结束回执。
- **Run 挂起等待后台命令结束**：一个 Run 可能挂 6 h，占着 DO 的 Run 槽，与「派活后离开、Run 在服务端继续」的形态冲突。
- **只靠 bot 在后续对话里主动去查**：用户得自己回来问，做不到「跑完发回手机」。
- **stdin 写入 / 交互式会话**：要把 agent 的提问转成确认或对话，面太大，首版不做。
- **Keychain 保持整体拒绝，Claude Code 改用 `CLAUDE_CODE_OAUTH_TOKEN` / `ANTHROPIC_API_KEY`**：要么 Sigla 托管第三方密钥，要么用户自己写进 shell rc；setup-token 只限推理，API key 改按量计费。代价落在主力 agent 上，而且现行规则本来就挡不住 exec。
- **把 Sigla 的条目放进单独 keychain 文件，按路径挡**：依赖已弃用的 `SecKeychainCreate`，还要自管 keychain 密码。
