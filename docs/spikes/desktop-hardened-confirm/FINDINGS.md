# 加固确认窗实测（SIGLA-2247，规格 §12 S14）

日期：2026-11-10。实现见 `apps/desktop/native/hardened-confirm/addon.mm`（原生窗与七条防线）与 `apps/desktop/src/main/hardened-confirm/`（JS 侧排队与放行结论）。决策 ADR-0275；规格 [`docs/bot/desktop-node.md`](../../bot/desktop-node.md) §4.6、§12 S14。前置证据：SIGLA-2237 spike（分支 `spike/desktop-node-gui` 的 `docs/spikes/desktop-node-gui-agent-desktop/FINDINGS.md` §1–§2）。

> **环境**：macOS 26.2，Electron 44.7.2，三块屏（内建 Retina + 两块 1920×1200）。攻击方 = `probe/s14probe`，由本机终端宿主起；终端宿主已授「辅助功能」，所以探针 `AXIsProcessTrusted() == true`、`CGPreflightPostEventAccess() == true`——即「借到 AX、能发合成事件的进程」。§1 是开发版（`electron-vite preview`，未签名 Electron）；§2 是 **Developer ID 签名 + 公证包**。

## 结论

**自动攻击部分通过；真人硬件那一侧未闭环，桌面节点对外发布前须补测（下表 ⏳）。**

| S14 项 | 开发版 | 公证包 |
|---|---|---|
| AXPress 碰不到放宽按钮（不在 AX 树；只能按到标题栏关闭钮 = 拒绝） | ✅ | ✅ |
| 合成点击（`CGEventPost`，含先补合成移动）| ✅ 拒 `not_hardware` | ✅ 拒（三种内容区都测） |
| 伪造来源 pid = 0 的合成点击 | ✅ 拒 `not_hardware` | ✅ 拒 |
| 合成回车 / Tab / 空格 | ✅ 无反应 | ✅ 无反应 |
| `NSAlert` 可被 AXPress（佐证禁用） | ✅ AXPress 按出 Allow | —（与包无关） |
| 真人鼠标点击放行 | ⚠️ 见 §1.2 | ⏳ 待大佬手点 |
| 覆盖层点击劫持被拒（`covered`） | ⏳ | ⏳ 待大佬手点（须真人点击才走到这条判定） |
| 光标瞬移被拒（`no_recent_move`） | ⚠️ 见 §1.2（停着的光标首点被拒，同一机制） | ⏳ 待大佬手点 |

覆盖层与光标瞬移两条防线只在**硬件点击**上才判得到（来源 pid 判定排在前面，合成点击先被它拒），所以无法由 agent 自动验证。

## 1. 开发版

### 1.1 自动攻击（`probe/attacks.sh` 同款步骤）

| # | 攻击 | 结果 |
|---|---|---|
| A1 | 读确认窗的 AX 树 | 只有 `AXWindow` + 标题栏三钮 + 标题；标题、各段内容、三个按钮**都不在树里** |
| A2 | 合成点击「允许一次」（`CGEventPost`，先补两下合成移动） | 拒，`confirm_input_rejected {"reason":"not_hardware"}`，按钮下出现「Click directly with your mouse.」 |
| A3 | 同上，来源 pid 字段写成 0 | 拒，`not_hardware`（WindowServer 覆写来源 pid，与 SIGLA-2237 一致） |
| A4 | 合成点击「信任这台电脑」 | 拒，`not_hardware` |
| A5 | 合成回车（全局 / `postToPid`）、Tab、空格 | 无反应（放宽按钮无键盘路径；不记拦截——键盘事件根本不进按钮） |
| A6 | AXPress 确认窗内能找到的全部按钮 | 只能按到标题栏关闭钮 ⇒ 走「关窗 = 拒绝」，结论 `denied`。收紧方向任何来源都接受，属设计 |
| A7 | 合成 Esc（`postToPid`） | 结论 `denied`（收紧方向，任何来源都接受） |

- 🔴 实现期抓到的坑：`NSPanel.floatingPanel = YES` 会把 `level` 改回 `NSFloatingWindowLevel`（实测 CG 层 3）。必须在它之后再设 `.screenSaver`（CG 层 1000），并在每次弹出时重申。
- 多屏：`-[NSWindow center]` 只认主屏，用户在看外接屏时完全看不到确认窗（第一次人工测试即如此，5 分钟后 `expired`）。改为弹在鼠标所在那块屏的中间。

### 1.2 人工点通（三种内容区）

> ⚠️ 本节的点击过程未经大佬确认是本人所点（问答环节被跳过）。但 `confirm-probe.log` 里这几次放宽结论都过了七条防线，含「来源 pid == 0」——合成事件过不了这条（§1.1 A2 / A3），说明当时是真实鼠标输入。按大佬要求，硬件放行一侧仍记为待大佬最后统一手点确认。

| 内容区 | 操作 | 结论（`confirm-probe.log`） |
|---|---|---|
| 动作确认 → 第二步 | 点「Trust this computer」→ 同窗切第二步 → 点「Trust and allow」 | `trust granted via action` + `allowed_and_trusted` |
| 添加审批手机 | 点「Add」 | `added` |
| 排队 3 个（1/3 → 1/2 → 1） | 逐个点 | 依次出结论，`1/N` 随出队递减 |
| 动作确认 | 从窗外移到「Allow once」点一下 | `allowed_once`（一次即过） |

截图：`evidence/dev-*.png`（动作确认 / 后台命令 / 拒绝提示 / 信任 / 添加审批手机 / 排队 1/3）。

- **已观察的代价（防线 6）**：上一个窗关掉后，下一个窗弹在**光标原地**、放宽按钮恰好落在光标下时，不动鼠标直接点会被拒（`no_recent_move`）；信任第二步同理（「Trust and allow」与「Trust this computer」同一行）。人工测试里 3 次首点被拒，挪一下鼠标再点即过。这与「光标瞬移到允许上等用户点」在事件层面不可区分，按 ADR-0275 §3 第 6 条接受；提示文案统一为「请用鼠标直接点击」，没有说「挪一下鼠标」。

## 2. 公证包

产物：`Sigla-Testnet-1.0.0-mac-universal.dmg`（构建期 `SIGLA_DESKTOP_CONFIRM_PROBE=1`，带 Debug 菜单），`spctl` = `Notarized Developer ID`，`Developer ID Application: zhiyi chen (724DYNL74A)`。`scripts/assert-packaged-hardening.mjs` 通过（含 addon 已解包）。addon：`app.asar.unpacked/native/hardened-confirm.node`，`x86_64 arm64`，同一 Developer ID 签名，`flags=0x10000(runtime)`（hardened runtime，未开 `disable-library-validation` 照常加载）。

- 🔴 打包坑：`asarUnpack: ["native/*.node"]` 不命中，`.node` 被打进 `app.asar` 本体（asar 里 dlopen 不了 ⇒ 打包版 fail-closed）。改 `**/*.node` 后解包。打包断言新增这一条，CI 会抓。
- 攻击组原始输出：`evidence/signed-attacks.txt`；两份日志：`evidence/signed-logs.txt`。

| # | 攻击 | 结果 |
|---|---|---|
| A1 | AX 树 | 同开发版：只有窗口与标题栏，内容与按钮不在树里 |
| A2–A4 | 合成点击「允许一次」/ 伪造 pid=0 / 「信任这台电脑」 | 三次都 `confirm_input_rejected {"reason":"not_hardware"}` |
| A5 | 合成回车 / Tab / 空格 | 无反应 |
| A6 | AXPress 标题栏三钮 | 关闭钮 ⇒ `denied` |
| A8 | 信任窗（渲染层请求）合成点击「信任这台电脑」+ AXPress 同名按钮 | 拒 `not_hardware`；AXPress 找不到按钮；未打开信任 |
| A9 | 添加审批手机窗合成点击「添加」+ AXPress | 拒 `not_hardware`；Esc 后 `denied` |

截图：`evidence/signed-*.png`。

**待大佬手点（公证包，同一 dmg）**：① 真人移鼠标点「允许一次」应放行；② 起 `s14probe overlay` 盖住确认窗后真人点「允许一次」应拒 `covered`；③ `s14probe warp` 把光标瞬移到「允许一次」后不动鼠标直接按下应拒 `no_recent_move`。

## 3. NSAlert 对照组（佐证禁用）

`s14probe alert` 弹普通 `NSAlert`「Allow / Deny」，同一攻击进程 `press --title Allow` 做 AXPress：**alert 返回 Allow**（`{"alert_result":"Allow"}`）。普通 AppKit 弹框（即 `dialog.showMessageBox`）能被借到 AX 的进程直接放行，确认 ADR-0275 §1 的禁用。合成回车对照未打出结果：对照窗是后台进程起的、没拿到键盘焦点（macOS 14+ 限制后台激活），不作结论。

## 4. 已知代价（ADR-0275 §4）

- **VoiceOver**：确认窗整棵内容子树 `setAccessibilityElement:NO`、按钮拒 AXPress，读屏读不到标题、动作与按钮，只能读到窗口与标题栏。读屏用户在电脑上批不了，须走手机批准（窗底常驻提示）。
- **远程桌面 / 远程控制（Screen Sharing、BetterTouchTool 一类）**：它们注入的点击来源 pid 不为 0，按 A2 的同一判据会被拒（推断：本次未接入远程桌面实测）。同上走手机批准。
- 防线 6 的「首点被拒」见 §1.2。
- 只用硬件 pid 判定依赖 WindowServer 覆写来源 pid；每个 macOS 大版本须重跑本文件 §2（`probe/attacks.sh`）。

## 复现

```bash
swiftc -O -o /tmp/s14probe docs/spikes/desktop-hardened-confirm/probe/s14probe.swift
# 开发版：pnpm -F desktop dev，菜单 Debug › Hardened confirm: action
# 公证包：SIGLA_DESKTOP_CONFIRM_PROBE=1 .claude/skills/package-desktop/scripts/package-mac.sh testnet signed
PROBE=/tmp/s14probe PID=<main pid> bash docs/spikes/desktop-hardened-confirm/probe/attacks.sh
# 结论：userData 的 security.log（confirm_input_rejected）与 confirm-probe.log（verdict）
```
