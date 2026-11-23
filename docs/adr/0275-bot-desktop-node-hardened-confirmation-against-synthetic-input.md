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

# 0275. 桌面节点的放宽类确认抗合成输入：main 原生加固确认窗、只认硬件点击、模型子进程统一 disclaim

Date: 2026-11-10

## Status

Accepted（2026-11-10，SIGLA-2239 设计会话；七问大佬拍板，均取推荐）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。证据：SIGLA-2237 spike，分支 `spike/desktop-node-gui` 的 `docs/spikes/desktop-node-gui-agent-desktop/FINDINGS.md` 第 1、2 节。

修订：

- **ADR-0274 §3**：电脑上的确认窗改为本文 §2 的加固确认窗；「允许一次 / 信任这台电脑」只认硬件点击，没有键盘路径。
- **ADR-0274 §4**：打开信任不再经「main 原生确认框」，改经加固确认窗；渲染层与托盘只能请求打开。
- **ADR-0274 §5**：添加审批手机在写入公钥前多一步加固确认窗。
- **ADR-0274 §13**：新增拦截信号 `confirm_input_rejected`、健康信号 `main_ax_granted`。
- **ADR-0265 §1**：沙箱启动器起的子进程一律 disclaim spawn（执行器自身的启动方式不变）。
- **SIGLA-2232 原型**「main 原生收尾」的落法由本文具体化。

规格：[`docs/bot/desktop-node.md`](../bot/desktop-node.md) §1 / §4 / §9 / §12 随本 ADR 回写。术语见 `contexts/bot/CONTEXT.md`「加固确认窗」。

## Context

SIGLA-2237 spike 实测（macOS 26.2，Electron 44.7.2）：

- TCC 按 **responsible process** 认主体。命令进程即使 disclaim、自身没有 AX，也能经用户机器上任一持 AX 的 App（终端、IDE、自动化工具）拿回 AX（`hc exec` 实测 `ax_trusted:true`）。Sigla 拦不全这条借道，所以确认机制必须自己抗 AX，不能假定「跑命令的进程没 AX」。
- Electron / 网页确认窗的按钮被 `AXPress` 点中时，DOM 收到 `isTrusted:true`、`pointerType:"mouse"`，与真点击分不出来；渲染层与 Electron main 都拿不到原生事件的来源 pid。
- 普通 `NSButton` 能被 `AXPress`、合成 `CGEvent` 点击与合成回车触发；`NSAlert`（`dialog.showMessageBox`）按同理推断也能被触发（未单测）。
- 能区分真人的只有 `eventSourceUnixProcessID`：硬件事件为 0，合成事件为发送者 pid，发送方写 0 会被 WindowServer 覆写。`eventSourceStateID` 两者都是 1，不能用。`AXPress` 的返回码不反映结果。
- 原生窗同时做到「按钮与内容 `setAccessibilityElement(false)`」「覆写 `accessibilityPerformPress` 返回 false」「只认 `source_pid == 0` 的事件」时，AXPress、合成点击、伪造 pid 的点击与回车全部被拦，真人鼠标 3/3 放行。
- 未实测：覆盖层点击劫持（透明窗盖住确认窗改写文字）、光标瞬移（`CGWarpMouseCursorPosition` 把光标挪到「允许」上等用户点）。

于是 ADR-0274 现行设计（规格 §4.3 / §4.5）里，确认窗的「允许」和「信任这台电脑」两道闸（渲染层设置页 + 系统确认框）都在攻击面里：任何能借到 AX 的进程都能放行动作、打开信任。这个缺口与是否做 GUI 操控（SIGLA-2238）无关。

## Decision

### 1. 放宽类交互一律走加固确认窗

**放宽类交互** = 让 bot 能多做一件事的人为同意：

- 动作确认的「允许一次」；
- 打开「信任这台电脑」；
- 添加审批手机（§5）。

这三类只能由**加固确认窗**收尾。`dialog.showMessageBox`、`NSAlert`、渲染层按钮、托盘菜单项都不能直接完成放宽（写进 `apps/desktop` 的 review 清单）。

收紧类交互（拒绝、关闭信任、关开关、移除电脑、删除审批手机、托盘停止）不需要加固，任何来源都接受：往收紧方向的合成输入最多算骚扰，不越权。

### 2. 加固确认窗放在 main 进程的原生 addon 里

- main 进程加载一个原生 addon（N-API + Objective-C++），在 Electron 的 `NSApp` 里自绘 `NSPanel`。点击事件的来源判定和放行结论都留在 main 内部；信任开关与审批公钥本来就由 main 写在 userData 里，不新增需要认证的跨进程通道。
- 动作确认窗、信任二次确认、添加审批手机确认用同一个组件，只换内容区。

### 3. 防线：四层 + 三条

所有放宽按钮同时满足下面各条，点击才生效：

1. 原生 AppKit 窗口（§2）。
2. 按钮与内容区 `setAccessibilityElement(false)`，不出现在 AX 树里。
3. 覆写 `accessibilityPerformPress` 返回 false。
4. 只认 `NSEvent` 的 `CGEvent` `eventSourceUnixProcessID == 0` 的鼠标事件；`NSApp.currentEvent` 为 nil（AX 触发）一律不认。
5. **防覆盖层**：窗口层级放到 `.screenSaver` 一级；点击生效前用 `CGWindowListCopyWindowInfo` 确认按钮区域上方没有其他进程的窗口，且窗口 `occlusionState` 含 `.visible`。
6. **防光标瞬移**：按下与抬起都落在同一按钮内，且按下前 1 s 内收到过 `source_pid == 0` 的鼠标移动事件。
7. **延时**：窗口出现、内容切换或遮挡状态变化后，重新计时 1 s 才可点（取代规格原「约 1 s 后可点」）。

任一条不满足：忽略这次点击，按钮下方显示一行「请用鼠标直接点击」，不弹框，并计一次拦截信号 `confirm_input_rejected`（§7）。

第 5、6 条 spike 未实测，列为实现期必测 S14（规格 §12）；测不通则整个桌面节点不对外发布——未信任时确认是唯一的闸。

### 4. 没有键盘路径

- 「允许一次」「信任这台电脑」「添加」没有键盘等价键，不响应 Enter、Tab + 空格。
- Esc 与关窗 = 拒绝，任何来源都接受。
- 代价（接受）：
  - VoiceOver 读不到确认窗内容；
  - 远程桌面（Screen Sharing 等）、BetterTouchTool 一类工具发出的点击来源 pid 不为 0，会被拒（推断，未实测）。
- 这两类用户改用手机批准；没有审批手机就只能本人在电脑前用鼠标点。确认窗底部常驻一句：「使用读屏或远程控制时，请在手机上批准。」

### 5. 打开信任与添加审批手机的入口

- **信任这台电脑**：
  - 设置页开关（渲染层）、托盘菜单都只能**请求**打开：经 IPC 让 main 弹加固确认窗，窗内展示 ADR-0274 §4 / 规格 §4.5 的风险文案，硬件点击「信任这台电脑」才生效。
  - 动作确认窗里点「信任这台电脑」后，同一个窗切到第二步（风险文案 + 确认按钮，重新计 1 s），不另弹系统框。确认后放行本次并打开信任。
  - 关闭信任：任一端，直接生效，不加固。
- **添加审批手机**：执行器验过扫码回传的 `mac` 后，**不直接写入**；经 `MessagePort` 请 main 弹加固确认窗「将 <deviceName> 添加为审批手机？」，硬件点击后 main 才写入公钥并上报镜像。理由：有屏幕录制权限的进程能读走二维码里的 `k`，再借 AX 点「添加」，就能把攻击者的手机钉成审批手机；加固确认把这条组合攻击挡在最后一步。二维码 2 分钟过期不变。

### 6. TCC 权限归属

- **模型指定的子进程统一 disclaim**：沙箱启动器起的所有子进程（文件 Swift helper、`zsh -lc` 命令）都用 `posix_spawn` + `responsibility_spawnattrs_setdisclaim`，自成 TCC 主体，不继承 Sigla 的任何授权（AX、屏幕录制、完全磁盘访问、`~/Documents` 等文件夹授权）。执行器自身仍由 main 以 `utilityProcess` 起、不 disclaim（ADR-0265 §1 不变）。
  - 副作用待实测（S15）：disclaim 后访问受保护目录时 TCC 主语变成子进程。Swift helper 是带 bundle 的独立签名程序，会以它自己的名字弹授权框；`zsh` 没有 bundle，可能被静默拒绝。
  - 测不通的退路：命令访问受保护目录失败时，结果里提示改用文件工具或让用户自己在终端里跑；**不退回到不 disclaim**。
- **Sigla.app 不申请 AX、屏幕录制、完全磁盘访问**（main 与执行器都不申请）。SIGLA-2238 的 GUI 操控所需 AX 只授给它独立签名的 GUI helper。
- main 启动时自检 `AXIsProcessTrusted()`：为真（用户手动给 Sigla.app 授了 AX）时，在设置里提示「请在系统设置 › 隐私与安全性 › 辅助功能里移除 Sigla」，记健康信号 `main_ax_granted`，不阻断使用。

### 7. 信号

- 拦截：新增 `confirm_input_rejected`（加固确认窗拒掉一次非硬件点击）。不算事故：读屏、远程桌面也会触发。遥测只计数，本机审计日志记时间与是哪类窗。
- 健康：新增 `main_ax_granted`。

## Consequences

- 能借到 AX 的进程不再能放行动作、打开信任或钉审批手机；DO 被攻破仍只能拒绝服务（ADR-0274 §5）。这两点合起来，未信任时每个动作都需要真人的一次鼠标点击或手机签名。
- 确认窗必须原生实现，`apps/desktop` 新增一个 Objective-C++ addon 及其构建、签名流程；渲染层不再画确认窗，SIGLA-2232 原型里的确认窗只作视觉参考。
- 读屏与远程控制用户在电脑上批不了，只能走手机；VoiceOver 用户在确认窗上没有可读内容。
- 命令进程失去 Sigla 的 TCC 授权，访问 `~/Documents` 等目录的行为待 S15 实测，可能退化为「命令读不到受保护目录」。
- 只用硬件 pid 判定依赖 WindowServer 覆写来源 pid 这一行为；macOS 改变这一行为时须重测（列入每个大版本的回归）。

## Rejected

- **确认窗做成独立签名、不授 AX 的 Swift 小进程**：要多一条回传「批准」的跨进程通道，两端都要做 audit token + 签名要求认证，否则任何进程都能冒充确认窗。放在 main 里没有这条通道。
- **Electron `BrowserWindow` / 渲染层确认窗**：AXPress 得到 `isTrusted:true`，与真点击不可区分。
- **`dialog.showMessageBox` / `NSAlert` 作为信任的二次确认**：普通 AppKit 按钮可被 AXPress 与合成事件触发。
- **用 `eventSourceStateID` 区分硬件事件**：硬件与合成都是 1。
- **保留键盘路径（Enter / Tab + 空格）**：只能按 pid 判，多一条要守的路径而无必要；放宽方向不提供键盘更简单。
- **只靠「命令进程没 AX」**：命令可经用户本机其他持 AX 的 App 借道，Sigla 拦不全。
- **disclaim 测不通就不 disclaim**：命令会继承 Sigla 的屏幕录制、AX 等授权，代价比读不到受保护目录大。
