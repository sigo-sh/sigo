---
status: accepted
date: 2026-11-10
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
codified_in: []
---

# 0271. 桌面节点留痕：线程即记录、所有者级动作与放宽授权进审计、本机审计日志归 main、安全信号只报元数据

Date: 2026-11-10

## Status

**部分被 [ADR-0274](./0274-bot-desktop-node-general-executor-with-action-confirmation.md) 修订**（2026-11-10）：`desktop_grant_changed` → `desktop_trust_changed`，新增 `desktop_approver_changed`；`disabledTiers` → `disabledCapabilities`；信号口径见 0274 §13。

Accepted（2026-11-10，SIGLA-2233 设计会话；大佬授权「结合产品形态与技术栈、借鉴开源与闭源竞品、不考虑历史负担，按最佳实践代为决策」）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。

修订：

- **ADR-0262 §6**（「接入、移除、远程关开关写所有者级审计，形状归 map」）：形状由本 ADR §2 定。
- **ADR-0263 Consequences**（「确认通过率」口径归 map）：口径由本 ADR §6 定。
- **ADR-0266 §4**：KV `BOT_CONFIG.desktop` 在 `enabled` 之外加 `disabledTiers` 与 `minAppVersion`（§5）。**§7**：桌面节点用量指标经本 ADR §6 的遥测帧采集。
- **ADR-0270 §7**：本机审计日志从「只记 C 档调用」扩到三档调用、本机确认、授权变化与安全信号，由 main 独占写入（§3）。

承 ADR-0258（云电脑留痕：线程即记录、审计只收所有者级动作、运营只看元数据）、ADR-0256（执行端输出恒污染）、ADR-0262 §3（授权以本机为准，DO 只存镜像）、ADR-0265 §5（金丝雀自检、失败即关）、ADR-0269 / ADR-0270（`path_blocked` / `command_blocked` 等硬拦），不改它们。术语见 `contexts/bot/CONTEXT.md`「审计事件」「本机审计日志」「安全信号」。

依据：

- ADR-0258 的云电脑留痕框架：线程 tool part 就是留痕；`AuditEvent` 只收所有者级动作，避免 Bot 活动被本地操作淹没；运营只看元数据，不开内容读取通道。
- 竞品（闭源 Claude Code、开源 Codex CLI）的遥测：都只经 OpenTelemetry 上报元数据，提示词与工具参数**默认打码**（Claude Code `OTEL_LOG_USER_PROMPTS` / `OTEL_LOG_TOOL_DETAILS`，Codex `otel.log_user_prompt`，缺省都是关）；权限决定各有一条事件（Claude Code `claude_code.tool_decision`、Codex `codex.tool_decision`），字段是工具名、决定（允许 / 拒绝 / 中止，Codex 另有 `approved_for_session`）与来源（配置 / 用户永久 / 用户临时）。本 ADR 的确认结果事件与内容零上报照这个形状。两家的遥测都是企业自愿开启，且不区分「安全事件」；Sigla 要承诺「安全事件为 0」，所以加了 §4 的分类与 §5 的处置。
- SIGLA-2215 调研：执行器同用户可带调试开关重启 Sigla.app 拿私钥，打包版带调试开关即退出（ADR-0265）——这一次启动本身就是攻击迹象。

## 修订（2026-11-10，定稿收口）

[ADR-0273](./0273-bot-desktop-node-consolidation.md)：§5 `disabledTiers` 命中回 `tier_unavailable { tier }`（原为 `capability_not_granted`）；§4 `debug_launch_rejected` 判据按 ADR-0265 §4 修订版，§6 上报改为 main 退出前留「待上报」标记、下次正常启动由执行器上报。

## Context

桌面节点产生的痕迹分四种：bot 发起的每次调用（读网页、读文件、跑命令），本机确认的结果，授权与开关的变化（接入、移除、加站点 / 目录 / 命令规则、Routine 开关），以及防线触发的信号（硬拦命中、Seatbelt 拒绝、金丝雀自检）。

和云电脑相比，有三点不一样：

1. **授权的权威在本机**（ADR-0262 §3）。DO 只看得到镜像，看不到本机实际判定。
2. **数据是用户本机的**。文件路径、浏览器 URL、命令参数都可能带个人信息，比云电脑工作区更敏感。
3. **有「安全事件必须为 0」这条产品指标**（产品文档），指的是执行器读到授权外的路径或碰到 agent key 的次数，需要定口径并能采集。

## Decision

### 1. 载体：线程就是留痕，照搬 ADR-0258 §1

- 每次 `desktop__*` 调用的输入、截断后的输出、错误码、发起它的 Run，就是线程里的 tool part。本机确认的结果（拒绝 / 允许一次 / 总是允许 / 超时 / `user_away`）记在这条 tool part 的本机确认状态卡上（ADR-0263）。Routine 发起的调用也一样。
- 不另建 `desktop_events` 表；本地调用不写 `AuditEvent`。
- 删除联动与线程相同：删 bot、所有者硬删时一起删，否则永久保留（ADR-0242 §1）。

### 2. 所有者级审计事件：五个 stage，`bot_id` 为空

只收所有者级动作和**放宽授权**。用户事后最想查的是「这台电脑什么时候被接进来、谁放宽了什么」；而每次调用和每次确认，线程里已经有了。

| stage | 谁写 | 何时 | `detail` |
|---|---|---|---|
| `desktop_node_enrolled` | DO | 接入完成 | `nodeId`、节点名、发起的 `client`、各档授权条数 |
| `desktop_node_removed` | DO | 节点行删除 | `nodeId`、节点名、`reason: "owner" \| "session_ended"`、发起的 `client`（`session_ended` 时为空） |
| `desktop_node_disabled` | DO | 远程关开关（4006） | `nodeId`、节点名、发起的 `client` |
| `desktop_grant_changed` | DO 按镜像差异写，`source: "node_reported"` | 镜像里授权增删，或「允许 Routine 在我不在时使用」开关变化 | `nodeId`、`kind: "site" \| "dir" \| "command_rule" \| "routine_access"`、`action: "added" \| "removed"`、`origin: "settings" \| "always_allow" \| "chrome_revoked" \| "grant_unavailable"`、显示名（与镜像同：host / 目录名 / 规则的 exe 与脚本文件名） |
| `desktop_security_incident` | DO 按遥测帧写，`source: "node_reported"` | §4 事故类信号 | `nodeId`、信号码、档位、`toolCallId`（有就带）、App 版本 |

- `desktop_grant_changed` 只写差异：接入时的初始授权不逐条写，只在 `desktop_node_enrolled` 里记条数。收紧（删授权、关 Routine 开关）也写，这样用户能看到完整变化，代价是每次授权变动多一行，量很小。
- `detail` 只放镜像本来就有的显示名，不放完整路径、URL、argv、hash。镜像之外不新增上报内容。
- `source: "node_reported"` 的意思是：这件事以本机为准，DO 只是转记。电脑被攻破时，这两种事件可以被瞒报；它们用于让用户看到变化，不作取证依据。
- **不写**：本机开关的开关、托盘「停止」（频繁且都是收紧，镜像状态已经能看到）；每次调用和每次本机确认（在线程里）。
- 这五个 stage 与 `kill_switch`、`policy_changed`、`computer_reset`、`computer_banned` 同层：删 bot 时保留，所有者硬删时删除，否则永久保留。

### 3. 本机审计日志：main 独占写，三档全记，90 天

把 ADR-0270 §7 的本机审计日志扩成这台电脑上桌面节点的完整本地记录。

- **写入方只有 main**。执行器经 ADR-0262 §2 的 `MessagePort` 把记录交给 main，自己不能读写日志文件。这样执行器即使被攻破，也改不了、删不掉已经写下的记录。
- **记什么**（都不存输出与文件内容）：
  - A：最终 URL 的 host 与 path（去掉 query 和 fragment，它们最常带 token）、结果码。
  - B：请求路径与解析后的真实路径、字节数、结果码。
  - C：照 ADR-0270 §7（完整 argv / `cwd` / exe 与脚本 hash / 联网位 / 授权来源 / 退出码 / 耗时 / 改动路径数）。
  - 每次调用附带 `toolCallId`、Run 来源（对话 / Routine 与 Routine id）、授权来源（范围内 / 允许一次 / 总是允许 / 命令规则）。
  - 每次本机确认的结果，每次授权与开关变化，§4 的全部安全信号，连接、断开及关闭码。
- **存哪**：Sigla userData 下，每个网络一份（与本机授权同目录），是执行器 Seatbelt profile 与 ADR-0270 `protected_path` 已经硬拦的位置。
- **留多久**：滚动 90 天。
- **谁能看**：只有这台电脑上的用户，在设置页查看与导出（JSON Lines）；设置里有「清空」。日志不上传，DO 和运营都看不到；需要排障时由用户自己导出提供，与 ADR-0258 §4 一致。
- **移除或登出时保留**：ADR-0262 §5 在节点被移除时删节点密钥与本机授权，但**不删日志**，日志留到 90 天自然过期。移除往往发生在出问题之后，日志正是那时最需要的。卸载 App 并清除数据时一起删。

### 4. 安全信号三分类：只有事故类计入「必须为 0」

硬拦命中说明防线在工作，不是事故。事故的定义是**第一道防线漏了、由后面的防线兜住，或者防线本身失效**。

| 类别 | 信号码 | 含义 | 指标 |
|---|---|---|---|
| 事故 | `sandbox_denied_after_allow` | 进程内判定已放行，Seatbelt 子进程却拿到 `EPERM`（B / C）——进程内判定有漏洞，由内核兜住 | 必须为 0 |
| 事故 | `path_reverify_mismatch` | 打开后经 `F_GETPATH` 回验，真实路径不在授权内（ADR-0265 §5）——路径解析被绕过或撞上竞态 | 必须为 0 |
| 事故 | `canary_breach` | 金丝雀探针**读到了**内容——沙箱失效 | 必须为 0 |
| 事故 | `debug_launch_rejected` | 打包版带 `--inspect` / `--remote-debugging-*` / `NODE_OPTIONS` 等启动被 main 拒绝（ADR-0265）——正常用户不会这样启动，这就是 SIGLA-2215 描述的那条攻击路径 | 必须为 0 |
| 拦截 | `path_blocked`（含密钥硬拦、硬链接、受保护位置）、`site_blocked`、`site_not_authorized`、`command_blocked`（带 `reason`，含 `protected_path`） | 硬拦按设计生效 | 只计数，按错误码与 `reason` 看趋势 |
| 健康 | `canary_unavailable`（`sandbox-exec` 缺失或 profile 加载失败，B / C 被关）、`helper_spawn_failed` | 防线不可用，已按 ADR-0265 失败即关 | 只计数，按 App 版本与 macOS 版本看分布 |

「安全事件为 0」= 事故类信号全平台计数为 0。

### 5. 事故的处置

- **单次调用一律失败即拒**（各 ADR 已定），本节不改。
- **事故类信号**：
  - 立即发遥测帧（§6），DO 写 `desktop_security_incident`，在 Bot 活动里能查到；
  - 托盘与设置页提示「这台电脑拦下了一次越界访问」，并提供本机审计日志的导出入口；
  - 运营告警：全平台任一事故计数大于 0 即告警（阈值是 1，不是比例）。
- **只对「防线失效」自动关档**：`canary_breach` 按 ADR-0265 关闭 B / C。`sandbox_denied_after_allow` 和 `path_reverify_mismatch` 说明后一道防线守住了，不自动关档，以免误杀；要停用由运营按下面两个开关处理。`debug_launch_rejected` 时 main 已经退出。
- **运维开关从「全局急停」细化到「按档」与「按版本」**（修订 ADR-0266 §4）：KV `BOT_CONFIG.desktop` 增加
  - `disabledTiers: ("browser" | "files" | "command")[]`：被列入的档位，执行器拒绝下发，回 `tier_unavailable { tier }`（ADR-0273 §1）；其他档位照常。
  - `minAppVersion`：低于这个版本的执行器拿不到 ticket，提示升级。

  读法同 `enabled`：现读，≤ 60 s 生效；读失败或形状不对时 fail-closed——`disabledTiers` 按三档全关处理，`minAppVersion` 按拒绝处理；缺键放行。理由：B 档出了漏洞，不该连 A 一起停；漏洞只出在某个版本时，按版本停比全局停更准。

### 6. 遥测：节点 WS 上的 `telemetry` 帧，字段白名单

- **通道**：执行器经已有的节点 WS 发 `telemetry` 帧，DO 写进 Workers 日志与指标，保留期按平台默认。与 ADR-0258 §4 的运营元数据同一条路，不另建存储。DO 按 `nodeId` 记，不带所有者地址。
- **节奏**：事故类和健康类信号立即发；计数类在本地聚合，随状态帧或每 15 分钟最多一帧捎带，避免频繁唤醒 DO。
- **字段白名单**：信号类别、信号码、`reason`、档位、错误码、`toolCallId`、App 版本、macOS 主次版本、计数、时间窗。**不带**路径、文件名、host、URL、argv、hash、节点名。`telemetry` 帧的编解码器按白名单构造，测试断言多余字段会被丢弃，与 ADR-0258 的运营元数据断言同法。
- **确认通过率**（ADR-0263）：main 按档位聚合本机确认结果——弹出次数，及其中允许一次 / 总是允许 / 拒绝 / 超时的次数；`user_away` 没有弹窗，单独计数，不进分母。通过率 =（允许一次 + 总是允许）÷ 弹出次数。形状与竞品的 `tool_decision`（决定 + 来源）一致，但只上报聚合计数，不逐次上报。
- **用量**（ADR-0266 §7）：各档调用次数、各错误码次数、在线时长，同帧聚合。
- **不可关闭，但要披露**：遥测只有元数据、零内容，用于履行安全承诺，所以不给用户关闭开关。隐私页与接入时的说明写清楚上报了哪些字段。
- **已知局限**：信号来自执行器自报。执行器被攻破后可以瞒报，所以这个指标只是下限。`debug_launch_rejected` 由 main 产生、经 main 交给执行器上报，比执行器自报的信号更可信一点。

### 7. 删除联动总表

| 痕迹 | 存在哪 | 删 bot | 移除这台电脑 / 登出 | 所有者硬删 | 其他到期 |
|---|---|---|---|---|---|
| tool part（调用、截断输出、本机确认状态卡） | `BotOwner` 线程 | 删 | 留 | 删 | 永久 |
| `desktop_*` 审计事件 | `audit_events`（所有者级） | 留 | 留 | 删 | 永久 |
| 本机审计日志 | 这台电脑的 userData | 留 | **留** | 留（在用户电脑上，平台删不到；删除确认文案提示在本机清空） | 滚动 90 天；卸载并清除数据时删 |
| 遥测元数据 | 平台日志与指标 | 留 | 留 | 留（不含内容） | 平台默认 |

## Consequences

- `contexts/bot`：`AUDIT_STAGES` 加 `desktop_node_enrolled`、`desktop_node_removed`、`desktop_node_disabled`、`desktop_grant_changed`、`desktop_security_incident`；镜像差异计算（纯函数，进单测）产出 `desktop_grant_changed`；`telemetry` 帧的编解码器按白名单构造并断言。
- `apps/bot`：DO 收 `telemetry` 帧写 Workers 日志与指标；事故类写审计事件；KV `BOT_CONFIG.desktop` 读 `disabledTiers` / `minAppVersion`；运营告警规则「事故计数 > 0」。
- `apps/desktop`：main 独占的本机审计日志（三档、确认、授权、信号、连接；90 天滚动；查看、导出、清空）；执行器与 helper 区分并上报 §4 的信号码；托盘与设置页的事故提示。
- 三端 Bot 活动视图要能渲染五个新 stage，`source: "node_reported"` 的事件标明「由这台电脑上报」。
- 隐私页与接入说明列出遥测字段（两壳 i18n）。
- 所有者硬删的确认文案加一句：「各电脑上的本机记录需在该电脑的设置里清空。」

## Rejected

- **每次本地调用或每次本机确认都写 `AuditEvent`**：会淹没 Bot 活动，内容又与线程重复（同 ADR-0258 的否决理由）。
- **授权变化只记本机、不进审计事件**：用户在手机上看不到「这台电脑什么时候多授权了一个目录」，而这是最需要被看见的放宽。镜像差异已经在 DO 侧，写一行几乎没有成本。
- **本机审计日志由执行器写**：执行器被攻破就能改写自己的记录。
- **本机审计日志上传到服务端**：会把本机路径和 URL 搬到 Sigla 侧，并开出一条运营读取面；与 ADR-0258 §4「运营不读内容」冲突。
- **移除节点时一并删本机日志**：移除往往发生在出事之后，这时删日志等于销毁证据。
- **把硬拦命中计入「安全事件」**：防线按设计生效也算事故，指标就会失去意义；用户每次越界尝试都会让它变红。
- **事故类一律自动关档**：`sandbox_denied_after_allow` / `path_reverify_mismatch` 说明后一道防线守住了，关档会因竞态误报误杀用户；改由运营按档、按版本处置。
- **遥测照竞品做成用户自愿开启**：竞品的遥测服务于企业自建观测；Sigla 的遥测服务于对所有用户的安全承诺，零内容，关掉就无法兑现这个承诺。
- **上报路径或 host 的 hash**：路径和 host 的取值空间小，hash 可以字典还原，等于上报明文。
- **由 main 读 macOS 统一日志里的 sandbox violation，独立复核执行器的自报**：可以作为后续加固方向，但统一日志的查询权限与格式随 macOS 版本变化，首发不做，记作已知局限（§6）。
