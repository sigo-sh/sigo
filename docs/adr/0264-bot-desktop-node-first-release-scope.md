---
status: superseded
date: 2026-11-10
supersedes: []
amends: []
superseded_by:
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
amended_by: []
codified_in: []
---

# 0264. 桌面节点首发范围：A + B 同发、各自授权，C 下一发；B 没有内核限读不上

Date: 2026-11-10

## Status

Superseded by [ADR-0274](./0274-bot-desktop-node-general-executor-with-action-confirmation.md)（2026-11-10，桌面节点改向通用执行器）：不再分 A / B / C 档，浏览器读写、文件、命令同一版本发布；扩展改申请 `debugger` + `<all_urls>`。

Accepted（2026-11-10，SIGLA-2222 设计会话；大佬授权「结合产品形态与技术栈、借鉴开源与闭源竞品、不考虑历史负担，按最佳实践代为决策」）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。

[ADR-0265](./0265-bot-desktop-node-executor-process-isolation.md)：SIGLA-2227 定案——执行器跑 `utilityProcess`，B 的读在每次现起的 Seatbelt 子进程（Swift helper）里做；「B 须内核限读就绪」的判据 = ADR-0265 §6 S1 + §5 金丝雀自检。

承 ADR-0261（工具按档切分，`desktop__browser_screenshot` 测不通就不上）、ADR-0262（身份与授权以本机为准）、ADR-0263（本机确认），不改它们。术语见 `contexts/bot/CONTEXT.md`「桌面节点」「执行端」。

依据：

- 产品文档「目标用户与核心场景」「能力分级与分期」「竞品一览」（[Sigla 二期：你的电脑](https://claude.ai/artifact/B2kXwzXJoVjRDWz7pFyGQF)）。
- SIGLA-2216 调研（分支 `research/desktop-node-local-chrome`）：A 档 = 自研扩展 + Native Messaging，不申请 `debugger`，站点范围由 Chrome 强制；仅站点 host 权限下 `captureVisibleTab` 能否截图待实测；上架要过 Chrome Web Store 审核。
- SIGLA-2217 调研（分支 `research/desktop-node-dir-sandbox`）：用户态路径检查有 TOCTOU 与硬链接漏洞，只能当第二道防线；第一道必须是内核（Seatbelt，`sandbox-exec` 已弃用）。
- SIGLA-2218 调研（分支 `research/desktop-node-command-rules`）：命令规则挡不住绕过，C 档要不经 shell、按 argv + 脚本 hash + cwd 精确授权。
- SIGLA-2174 实测：云端浏览器用 Google 登录 X 失败（`docs/spikes/bot-computer-browser/FINDINGS.md`）。

## Context

- 产品文档五个核心场景里，三个要已登录的浏览器（盯 X 关注列表、Discord 群、TradingView 画线），一个要本地文件（对账报税），一个要本地命令（信号脚本）。前四个云电脑都做不了：云端登录 X 实测失败，私有群和画线在用户账号下，本地文件用户不想逐个上传。
- 三档共用的底座最重，且和开几档无关：节点接入与凭据（ADR-0262）、DO 长连（SIGLA-2219）、执行器进程隔离与 fuse 加固（SIGLA-2227）、main 的本机确认窗（ADR-0263）、托盘指示与一键停止、三端执行端列表。
- 各档自己的增量与风险：
  - **A**：扩展 + Native Messaging relay。外部卡点是 Chrome Web Store 审核，时长不由我们定。只读由「扩展拿不到 CDP 写能力」保证，站点范围由 Chrome 的 host 权限保证，都不靠我们的代码。
  - **B**：Seatbelt helper（`deny default` + 授权目录真实路径 + 密钥文件硬拦）+ 进程内 `O_NOFOLLOW_ANY | O_UNIQUE`。全自研，没有外部审核；可行性押在 SIGLA-2227 的 spike（公证后的包能否起 `sandbox-exec`）。
  - **C**：规则引擎、脚本 hash、超时与进程回收；有对外副作用，本机没有出网白名单，风险最高，价值也最依赖个人习惯。C 的执行器同样要跑在内核限制里，所以 B 的 Seatbelt 是 C 的前置。
- 竞品：在「用你自己的电脑」这一类里，浏览器是最主流的切入口（Claude in Chrome、Gemini in Chrome、Comet、Manus Browser Operator），但它们都是读写全开、站点范围靠应用层；文件与命令那一侧（Claude Code、Codex）都以 Seatbelt 作真正边界、规则作 UX。Grok Bot 直接开放命令执行，靠逐条审批兜底，不适合交易场景。

## Decision

### 1. 首发 = A + B，同一个版本发布，各自单独授权；C 下一个版本

- 首发开 A（只读浏览已登录的 Chrome）和 B（只读授权目录）。两档在设置里各有开关和范围，开一档不隐含另一档（ADR-0262 §3）。
- C（本地命令）不进首发。C 的边界决策仍在本 map 里做完，规格写到可拆票；实现排在首发之后，等 B 的 Seatbelt 在真实用户机器上跑稳再开。
- 不选「只发 A」：B 的增量小（底座已有），又是云电脑完全补不上的那一块；推迟 B 等于推迟验证 Seatbelt，而 C 也押在它上面。
- 不选「A + B + C 一起」：C 是唯一有对外副作用的一档，规则引擎又已被调研证明挡不住绕过，不该和底座一起第一次见用户。

### 2. A 是首发的下限，B 以内核限读就绪为前提

- B 上线的前提是内核限读成立：SIGLA-2227 定案，并且 spike 证明打包公证后的执行器能在 Seatbelt（或 App Sandbox 备选）里跑。
- 如果首发时这个前提还没成立，**A 先发，B 顺延**，不阻塞 A。
- B 不降级成「只靠进程内路径检查」上线。进程内检查只是第二道防线（SIGLA-2217 §2）。

### 3. 切片顺序：曳光弹走 A，扩展尽早送审，B 第二刀

1. **曳光弹**：`desktop__browser_read`，一台电脑、一个授权站点。打通「节点接入 → DO 长连 → 执行器 → Native Messaging relay → 扩展读 DOM → 结果回线程」，开发期用 unpacked 扩展，不等审核。理由：A 是价值最大的一档，链路里新管道最多（扩展、relay），也最早暴露 Chrome Web Store 的问询。
2. **扩展送审**：扩展 MVP 成型就提交 Chrome Web Store，把审核时长当前置工期并行吃掉。首版 manifest 就是终态权限集：`nativeMessaging` + `scripting` + `optional_host_permissions`。站点都走 optional host 权限、运行时向用户请求，以后加站点不改 manifest、不触发重新审核，也不会让已装扩展因新增必需权限被停用。
3. **B**：`desktop__list_files` / `desktop__read_file`，Seatbelt helper 与密钥文件硬拦随这一刀落地。SIGLA-2227 的 spike 与曳光弹并行。
4. **`desktop__copy_to_computer`**：随 B 或紧跟 B。可见条件按 ADR-0261（B 已授权且有 `bot.computer` 权益）；云电脑未上线时它就不可见，不单独阻塞。
5. **`desktop__browser_screenshot`**：等 `captureVisibleTab` 实测（ADR-0261 §2）；测通再上，不阻塞首发。

上线闸：SIGLA-2227 验收里列的 fuse 加固、main 启动自检、执行器拿不到 main 的 userData 与 `safeStorage`，对 A 同样适用；曳光弹可以先做，对外发布前必须到位。

### 4. A 档的扩展永不为截图或便利放宽权限

- 扩展不申请 `debugger`、`<all_urls>`，也不把站点写进必需的 `host_permissions`。
- 截图测不通，A 档就只给文本快照（ADR-0261 已定「测不通就不上」）；不为了截图去拿 `<all_urls>` 或 `debugger`。一旦申请 `debugger`，站点范围就退回由扩展代码保证（SIGLA-2216 D3），A 档「浏览器替我们强制只读与站点范围」的前提不再成立。
- 以后要放宽，须新 ADR。

### 5. A 档首发只支持 Google Chrome

- 只做 Google Chrome 稳定版。Arc / Brave / Edge 等 Chromium 系浏览器的 Native Messaging host manifest 目录各不相同，要分别安装、分别测，放到后续。Safari、Firefox 不在二期。
- 用户没装 Chrome、或扩展没连上时，A 档在设置里显示为不可用，并给出安装引导；`desktop__browser_*` 不可见（ADR-0261 的可见性随设置变）。

## Consequences

- 规格 `docs/bot/desktop-node.md` 按「首发 A + B / 下一发 C」组织；`/to-tickets` 的切片顺序按 §3。
- 产品文档的分期建议是「A → B → C」逐档上线；本 ADR 改为 A、B 同发。产品文档归大佬，未改。
- 三档的边界决策（A 站点范围与提示注入、B 目录授权与密钥硬拦、C 规则语法与回收）都在首发关键路径上：A、B 直接卡首发，C 卡下一个版本。B 与 C 的边界都依赖 SIGLA-2227 的进程方案。
- Chrome Web Store 审核时长与问询结果是首发的外部风险，靠 §3 的提前送审对冲。

## Rejected

- **只发 A（产品文档原分期）**：B 的增量小、价值独有，推迟它也推迟了 C 的前置验证。
- **曳光弹走 B**：B 没有外部卡点，但 A 的扩展与 relay 是链路里最陌生的部分，送审越晚越被动。
- **B 没有内核限读时，先用进程内路径检查上线**：调研已实测硬链接能穿过、路径检查有 TOCTOU；「安全事件必须为 0」的指标不允许。
- **A + B + C 一起发**：C 是唯一有对外副作用、且规则已知可被绕过的一档。
- **扩展申请 `debugger` 换截图或无障碍树**：等于放弃浏览器强制的只读与站点范围，和三家竞品一样把边界交回应用层。
- **首发同时支持多款 Chromium 浏览器**：多一份安装与测试矩阵，换来的用户面很小。
