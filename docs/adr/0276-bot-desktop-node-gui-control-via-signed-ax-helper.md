---
status: accepted
date: 2026-11-10
supersedes: []
amends:
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
superseded_by: []
amended_by: []
codified_in: []
---

# 0276. 桌面节点加 GUI 操控：独立签名的 AX helper、App 白名单、随包底线硬拦

Date: 2026-11-10

## Status

Accepted（2026-11-10，SIGLA-2238 设计会话；十问大佬授权按最佳实践代决，均取推荐）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。证据：SIGLA-2237 spike，分支 `spike/desktop-node-gui` 的 `docs/spikes/desktop-node-gui-agent-desktop/FINDINGS.md` 第 1–5 节；前置：[ADR-0275](./0275-bot-desktop-node-hardened-confirmation-against-synthetic-input.md)（加固确认窗）。

推翻与修订：

- **推翻**规格 `docs/bot/desktop-node.md` §0 与 map「Out of scope」对 GUI 操控的排除（ADR-0274 未列 GUI，属默认不做）。
- **修订** ADR-0274 §1（能力类新增 `gui`）、§2（工具清单）、§3（GUI 动作同样确认）、§4（信任文案）、§6（新增 H3）、§9（Routine 不见 GUI）、§10（GUI 不随首发）、§12（错误码）、§13（信号与审计 stage）。
- **具体化** ADR-0275 §6「GUI 操控所需 AX 只授给它独立签名的 GUI helper」。

规格：[`docs/bot/desktop-node.md`](../bot/desktop-node.md)（§0 / §1 / §3 / §4 / §5.6 / §6 / §7 / §9 / §11 / §12 / §14 随本 ADR 回写）。术语见 `contexts/bot/CONTEXT.md`「GUI 操控」「允许操控的 App」。

## Context

SIGLA-2237 spike 实测（macOS 26.2，agent-desktop v1.2.0）：

- TCC 按 responsible process 认主体。AX 可以只授给一个独立签名的 helper；main 用 disclaim 起它，helper 校验父签名后只为 main 服务（U4 / U5）。不校验调用方时，任何进程 disclaim 起 helper 都能借到它的 AX（U2）。
- 原生加固确认窗能挡住 AXPress、合成点击、伪造 pid 与合成回车（ADR-0275 已落地）。这是 GUI 操控的前提：持 AX 的 bot 点不动放行自己的确认窗。
- 按 App 拦用黑名单拦不全：`snapshot` / `find` / `press` 不带目标时默认打焦点 App；`--window-id` 可以不带 `--app`；原始 AX 能对任意 pid 建元素；系统代绘的对话框（SecurityAgent、coreautha、TCC 弹窗）是独立进程；很多 App 内嵌 WebView。只有「按每个元素实际所属 pid 的 bundle id + Team ID 判定」才可靠。
- headless 下 `click`（AXPress）与 `set-value` 可用；`type` 被拒（`POLICY_DENIED`），带作用域的 `press` 失败，不带作用域的 `press` 发给前台 App、有竞态。
- 密码框在 AX 层被遮蔽值但会泄露长度，且接受 `SetValue` 写入。
- 快照：`-i` 在 Finder / Notes / WeChat 上约 3 s 且超预算；`--skeleton --compact` 0.3–0.8 s、≤ 18 KB，再 `--root` 下钻。
- 聊天类 App 的快照含他人消息（WeChat 113 个 ref）。
- 终端、IDE、自动化工具里跑的东西不在 H2 的 Seatbelt 沙箱里；它们往往自己也持 AX。

## Decision

### 1. 做，作为第四类能力 `gui`，首发之后的下一版发布

- 能力类：`browser` / `files` / `shell` / **`gui`**。`gui` 也在「允许 Bot 使用这台电脑」开关下，另需 §3 的 App 白名单与 helper 的 AX 授权。
- 浏览器 / 文件 / 命令首发不等 GUI；GUI 的上线闸只卡 GUI（§10）。

### 2. 工具清单

| 工具 | 入参 | 说明 |
|---|---|---|
| `desktop__app_list` | `{ node? }` | 正在运行的 App：`{ app, bundleId, name, allowed, blocked }`；不读窗口内容，仍要动作确认 |
| `desktop__app_read` | `{ app, root?, node? }` | 缺省 skeleton 快照；`root=<ref>` 下钻该子树。可交互元素编号 `ref`，附角色与可读名；上限 16,000 字符，保头截尾，截断时提示用 `root` 下钻 |
| `desktop__app_act` | `{ app, ref, action, node? }` | `action` ∈ `click`（AXPress）/ `set_value {text}` / `select {value}` / `scroll {dy}` / `expand` |

- `app` 取 bundle id 或显示名；同名多进程回 `app_ambiguous`（附候选），App 未运行回 `app_not_running`。不提供「启动 App」，用户或 `desktop__run`（`open -a`）去开。
- `ref` 只在同一 App 下一次 `app_read` 之前有效，失效回 `element_not_found`。
- **v1 不给**：`type`、`press`（快捷键）、`--headed`、`mouse-*` / `hover` / `drag` / `--xy` 坐标类动作。写入统一走 `set_value`。helper 层同样拒收这些动作（不只是工具 schema 不暴露）。
- `ToolEffect` 仍是 `desktop_action`；`taintSource: true`、nonce 信封、每 Run 12 次预算、卡片标执行端，与其他 `desktop__*` 相同。新增卡片 kind `app`（App 名 + 动作 + 元素描述）。

### 3. 允许操控的 App（白名单）

- GUI 只能操作用户逐个勾选的 App。这是 GUI 专属的边界，与 H1 / H2 同级；不算回到 ADR-0274 推翻的授权档，因为黑名单在 GUI 上拦不全（Context）。
- **添加**是放宽类交互：只能在这台电脑上，经加固确认窗收尾（ADR-0275 §1）。设置页与托盘只能请求。
- **移除**是收紧类：任一端可做，立即生效。
- 「信任这台电脑」**不越过**白名单；白名单外回 `app_not_allowed`，错误卡只给导航「在这台电脑上添加」，不给放宽按钮。
- 白名单条目 = bundle id + Team ID（`codesign` 的 designated requirement 摘要）。同 bundle id 换了签名者视为另一个 App，须重新添加。
- 由 main 写进 userData，执行器与 helper 只读；镜像上报 DO（同信任开关，ADR-0262 §3）。

### 4. 动作确认与信任

- 未信任：每个 `app_*` 调用执行前确认，读也确认（同 ADR-0274 §3）。确认窗与手机批准卡展示：App 名、动作、元素角色 + 可读名 + 祖先路径、要写入的值；读动作写明「将把 <App> 窗口内容发给 AI 模型」。
- 已信任：白名单内的 App 读写都不再确认。信任框风险文案补一句「包括在你允许的 App 里发消息、点按钮」。
- 硬拦（§5）先于白名单、白名单先于确认判定。

### 5. H3：随包底线硬拦（白名单也加不进，信任覆盖不了）

判定在 helper 内、**按每个目标元素实际所属的 pid**（`AXUIElementGetPid`）反查 bundle id + Team ID，不认参数。底线：

1. Sigla 自己（Sigla.app、执行器、GUI Helper）。
2. 全部浏览器（Chrome / Safari / Firefox / Arc / Edge / Brave 等）：网页只走扩展路径，由扩展执行 H1。
3. 系统安全面：钥匙串访问、Passwords、系统设置、SecurityAgent、coreautha、loginwindow、UserNotificationCenter、TCC 授权弹窗（`tccd` / UserNotificationCenter 宿主）。
4. 交易所与钱包 App。
5. 终端、IDE 与自动化类：Terminal、iTerm、Warp、Ghostty、VS Code 系（含 Cursor）、JetBrains 系、Xcode、Script Editor、Automator、Shortcuts、Raycast、Alfred、Keyboard Maestro、BetterTouchTool、Activity Monitor。理由：经 GUI 往它们里面输入等于没有 H2 的 shell，且它们常持 AX，可被借来点确认窗。

口径：

- 底线随包、只增不减；KV 只能追加：`BOT_CONFIG.desktop.financeApps`（资金类 App）与 `guiBlockedApps`（其他）。资金类与 H1 的 `financeSites` 同源：`contexts/bot` 里一份资金类名单，每个条目同时列 host 后缀与 App 标识，H1 取 host、H3 取 App。KV 不改 `financeSites` 的形状（旧执行器读到新形状会 fail-closed）。
- 命中回 `blocked_app`，计拦截信号。用户添加白名单时，命中底线的 App 不出现在可选列表里。
- 不拦 Finder 与普通 App 的打开 / 存储面板。**已知残余**：GUI 能经它们看到 Sigla userData 里的文件，但读到的是 `safeStorage` 密文；解密要 Keychain，Keychain 一侧由第 1、3 条拦住。

### 6. 结构化动作与 `actionHash`

- `ref` 是临时编号，不进 hash。结构化动作 = `{ category: "gui", bundleId, teamId, action, element: { role, name, path }, value? }` + `nodeId` + `toolCallId`；DO 侧算 `actionHash`（同 ADR-0274 §5）。
- helper 执行前复验：`ref` 仍解析到同 role / name / path，且所属 pid 的 bundle id + Team ID 与动作一致；不一致回 `element_not_found`，不执行。手机批准可能在 5 分钟后才到，期间界面会变。

### 7. 隐私与密码框

- 不做内容脱敏（做不可靠）；白名单就是同意。添加聊天 / 邮件类 App 时，加固确认窗多一行「这个 App 里别人发给你的消息也会发给 AI 模型」。
- secure 字段（`AXSecureTextField` / `states: ["secure"]`）：快照只给角色与名字，不给值也不给长度；`set_value` / `clear` 一律拒，回 `blocked_secure_field`。在 helper 内执行，对应「不代输密码」。
- 留痕与其他 `desktop__*` 一致：线程 tool part 存截断后的输出；本机审计日志记 bundle id、动作、元素角色与名字，不记值与快照。遥测不带 bundle id。

### 8. Routine 不能用 GUI

- Routine 来源的 `desktop` 包里不出现 `app_*`（修订 ADR-0274 §9）。理由：GUI 操作的是用户正在用的 App，无人值守时误发消息风险最高；聊天快照含他人消息；手机上判断元素描述最难。开放须新 ADR。

### 9. 进程形态

- 调用链：执行器 →（`MessagePort`）→ main →（XPC）→ **`Sigla GUI Helper.app`**。
- helper：
  - 独立签名、hardened runtime，唯一申请并持有 AX 的 Sigla 组件；Sigla.app（main + 执行器）仍不申请 AX（ADR-0275 §6）。
  - main 以 disclaim 起它；启动即校验父进程是 Sigla main 的签名，否则退出；只收 main 的 XPC，校验 audit token + `setCodeSigningRequirement`。其他调用方记事故信号 `gui_helper_caller_rejected`。
  - 进程内调用 agent-desktop 的 FFI dylib：钉版本，用 Sigla 证书重签。白名单、底线硬拦、secure 字段保护、禁止的动作、按元素 pid 判定都在 helper 这一个进程里。
  - 不用 agent-desktop 的 MCP / CLI 形态（策略只能套在外面、靠解析参数，CLI 二进制被别的进程 disclaim 起来是无 AX 主体但无从约束调用方）。
- 加固确认窗仍在 main，不进 helper（持 AX 的进程最容易被借来点自己）。
- helper 没有 AX 授权：`app_*` 回 `gui_unavailable { reason: "ax_not_granted" }`，错误卡导航到「在这台电脑上打开设置」；本机设置页给授权引导。
- 落点：helper 在 `apps/desktop/native/`；白名单 / 底线 / 结构化动作的纯函数在 `contexts/bot`。

### 10. 上线闸

GUI 单独闸，不卡首发：

- S14（加固确认窗）已卡整个桌面节点。
- 新增 S16：XPC audit token + 签名要求认证、父签名校验在公证包下有效。
- 新增 S17：按元素 pid 判定能拦住系统代绘对话框、焦点寻址与 `--window-id` 绕过。
- 新增 S18：Excel / Numbers / Telegram / Discord / Lark 等的成功率与快照预算。只影响体验与默认推荐，不卡发布。

### 11. 运维、错误码与信号

- KV `disabledCapabilities` 新增取值 `gui`；新增 `financeApps`、`guiBlockedApps`（只追加）。
- 新增错误码：`app_not_allowed`、`blocked_app`、`blocked_secure_field`、`app_not_running`、`app_ambiguous`、`gui_unavailable`；复用 `element_not_found`、`capability_unavailable`。
- 信号：事故 `gui_helper_caller_rejected`；拦截 `blocked_app`、`blocked_secure_field`；健康 `gui_ax_not_granted`。
- 审计 stage 新增 `desktop_gui_apps_changed`（白名单增删，由镜像差异推出，`source: "node_reported"`）。

## Consequences

- bot 能操作用户本机的非浏览器 App（日历、备忘录、聊天、办公软件），与 OpenClaw / Grok 对齐的面又补了一块。
- 多一个独立签名的 helper 进程、一条 XPC 通道和一份 AX 授权引导；打包与公证流程加一个 bundle。
- 白名单让 GUI 比浏览器 / 文件 / 命令多一步本机配置，这是黑名单拦不全的代价。
- 每 Run 12 次工具预算对多步 GUI 任务偏紧；若数据显示常被截断，再议（须新 ADR）。
- 信任这台电脑之后，提示注入可以让 bot 在白名单 App 里发消息；资金仍只受 H1 / H3 / 写管线保护。
- 依赖 agent-desktop（第三方、v1.x）：版本钉死，升级要过 S17 回归。

## Rejected

- **不做 GUI**：spike 证明加固确认窗能防住 AX，前提成立；不做会让桌面节点比竞品少一类能力。
- **GUI 用黑名单 + 信任覆盖**：焦点寻址、`--window-id`、内嵌 WebView、系统代绘对话框都拦不全。
- **在 Sigla.app / 执行器里直接持 AX**：执行器起的命令能借 responsible process 拿到 AX；main 持 AX 会让它最容易被借来点自己的确认窗。
- **helper 不校验调用方**：任何进程 disclaim 起它就能借到 AX（U2）。
- **v1 给 `type` / `press`**：headless 下不可用或有竞态；`set_value` 已覆盖写入。
- **对快照做内容脱敏**：识别不可靠，给人虚假的安全感。
- **Routine 可用 GUI（只读或读写）**：见 §8。
- **把 H3 资金类 App 并进 `financeSites` 的新形状**：旧执行器读到对象形状会 fail-closed，把全部桌面节点停掉。
