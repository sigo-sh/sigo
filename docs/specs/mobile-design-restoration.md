# 移动端设计还原基准

日期：2026-11-29。父票：SIGO-202。基准票：SIGO-203。

本文件是本批 7 张子票共同引用的范围、现状和完成判据事实源。它以现有 manifest、`docs/design/export/*.spec.md`、画板源码、设计决策和 `apps/mobile/src` 静态审计为依据；没有模拟器视觉通过结论，也不把源码推断写成截图通过。

## 追踪票

父票：[SIGO-202](https://multica.sigla.pro/sigo/issues/SIGO-202)。新票全部为 Backlog、未分配，不自动启动实现。

| 阶段 | 子票     | 范围                       |
| ---- | -------- | -------------------------- |
| 1    | SIGO-203 | 设计基准与 manifest 核实   |
| 2    | SIGO-204 | iOS / Android Inbox 摘要卡 |
| 2    | SIGO-205 | 手机终端详情页壳           |
| 2    | SIGO-208 | 欢迎页示例与布局           |
| 3    | SIGO-206 | 输入与终端按键栏           |
| 4    | SIGO-207 | 断线画面与草稿             |
| 5    | SIGO-209 | 截图与真实输入验收收口     |

## 结论摘要

- 移动端 manifest 共 28 条记录，覆盖 25 张画板：iOS 23 条（含 Foundations 和 RequestCard 的共享记录）、iPad 2 条、Android 3 条。
- 本次把被高估的 6 条记录改为与现状相符：IOSTerminal、IOSStateReconnect、IOSStateEmpty 从 `implemented` 降为 `partial`；IOSInbox、AndroidInbox 从 `not-started` 升为 `partial`；IOSSpaces 保持 `partial`，沿用 SIGO-200/201 合入后已登记的偏差。调整后 13 条 `implemented`、10 条 `partial`、5 条 `not-started`。
- 移动端应有 72 张状态 PNG（25 张画板，状态 × 主题；共享画板只算一次），仓库现存 0 张。全部截图记为 **pending**，不与源码推断混用。
- 画板源码哈希由 `pnpm design:generate` 写入 `spec.md`，`pnpm design:check` 的 `exports` 检查会核对它和 `.dc.html` 当前字节一致。本文件矩阵里的哈希是本次生成时的值。
- 继续使用 SIGO-135 已落地的导出链路，不新建导出器、截图目录或登记格式。

## 边界

- 最新设计决策优先于画板。保留 SIGO-93（设置与系统听写）、SIGO-95（iPad 取舍）、SIGO-116（注意即接管）、SIGO-142（对话组件与输入栏）的既定结论。
- 本批只还原现有页面：Inbox、终端详情页壳、输入栏、断线保帧、欢迎页。不实现对话、变更、队列、完整 Spaces / 窗格投影或交互演示。
- 不恢复显式接管按钮或只读模式；输入即接管（ADR-0016），旁观时不显示「只读」标签。
- 不提供没有能力支撑的入口：对话、变更、窗格地图、先看演示、新建终端 / Space 都不在本批加空按钮。字段缺失时显示真实降级，不推断 agent 状态或 Space 名。
- 每张实现票自己补验证、截图和偏差，不把质量全部留到 SIGO-209。

## 复用 SIGO-135 导出链路

SIGO-135 已建立并验证以下能力，本批只消费，不重复建设：

| 能力                          | 入口                                                       | 本次核对                                                              |
| ----------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------- |
| 结构化规格 `<Board>.spec.md`  | `pnpm design:generate`                                     | 25 张移动相关画板的规格齐全，源码哈希可读                             |
| 状态截图目录与登记            | `docs/design/export/<Board>/`、`pnpm design:shots <Board>` | 目录与登记规则存在；移动端 0 张 PNG                                   |
| 截图齐全与源码过期检查        | `pnpm design:check`                                        | 移动端 72 张全部 pending，按约定只报 warning，不阻止 `pnpm check`     |
| 字面色值基线与检查            | `literal-colors.baseline.json`、`design:check`             | 本次未新增画板字面色值                                                |
| 画板/规格/README 生成物一致性 | `pnpm design:check` 的 `exports`、`readme`                 | 本次改 manifest 后运行 `pnpm design:generate`，由 `design:check` 复核 |

SIGO-135 评论记录当时 169 张待截；当前 manifest 已扩到全仓 221 张、移动端 72 张，仍全部待截。本票不修改 `design:shots`、`shot-checks.ts` 或截图步骤。

## 状态矩阵

口径：

- 一行对应一条 manifest 记录；状态属性写 `a|b` 时表示展开后的多个取值。
- 「截图」是 `export/<Board>.spec.md` 的「状态截图」表算出的应有张数，现存张数是仓库实际 PNG；除 RequestCard 与 Foundations 外，同一组状态只截一次，不按平台重复。
- 尺寸取 `canvas.json` 的画板 `w × h`；主题取画板 `data-props`，没有 `theme` 属性时只有固定外观一张。
- 实现入口是 manifest 的 `target.component`；`—` 表示本批不实现或尚未开始，不提供入口。

| 画板                | 状态                                           | 平台    | 尺寸      | 主题         | 截图（现存/应有） | 源码哈希                  | 实现入口                                                                                                                                                                      | manifest    |
| ------------------- | ---------------------------------------------- | ------- | --------- | ------------ | ----------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Foundations         | 默认                                           | ios     | 1440×3000 | 固定外观     | 0/1               | `sha256:c37a956b00001b02` | `packages/design-tokens/src/index.ts#COLOR_TOKENS`                                                                                                                            | implemented |
| Foundations         | 默认                                           | android | 1440×3000 | 固定外观     | 0/1               | `sha256:c37a956b00001b02` | `packages/design-tokens/src/index.ts#COLOR_TOKENS`                                                                                                                            | implemented |
| RequestCard         | platform=ios / requestMode=keys\|options       | ios     | 560×200   | dark / light | 0/8（与桌面共享） | `sha256:39f6b3ea41681137` | `apps/mobile/src/ui/patterns/request-card/RequestCard.tsx#RequestCard`                                                                                                        | implemented |
| DeskStatePanes      | 默认                                           | ios     | 1440×900  | dark / light | 0/6               | `sha256:2d84e255dd16b2a5` | `apps/mobile/src/terminal-other-input.tsx#TerminalOtherInput`                                                                                                                 | partial     |
| IOSInbox            | handoff=true\|false                            | ios     | 390×844   | dark / light | 0/4               | `sha256:0ab3c3ac4849876c` | `apps/mobile/src/inbox/inbox-screen.tsx#InboxScreen`                                                                                                                          | partial     |
| IOSQuickReply       | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:4ad4b637b5a14336` | `apps/mobile/src/inbox/quick-reply.tsx#QuickReply`                                                                                                                            | implemented |
| IOSLockScreen       | 默认                                           | ios     | 390×844   | 固定外观     | 0/1               | `sha256:3fe5e21c27162cad` | `apps/mobile/src/live-activity.ts#useLiveActivitySync`（同步）；`apps/mobile/plugins/live-activity/SigoLiveActivityWidget.swift#SigoLiveActivityWidget`（视觉）               | implemented |
| IOSTerminal         | mode=observe\|control                          | ios     | 390×844   | dark / light | 0/4               | `sha256:279f87794d2a4572` | `apps/mobile/src/sigo.tsx`（窄屏页头）；`apps/mobile/src/split/terminal-detail-header.tsx`（iPad 页头）；`apps/mobile/src/terminal-observer.tsx#TerminalObserver`（终端主体） | partial     |
| IOSChat             | requestMode=keys\|options                      | ios     | 390×844   | dark / light | 0/4               | `sha256:7a060d8075fe8155` | `apps/mobile/src/ui/patterns/chat-thread/ChatThread.tsx#ChatThread`                                                                                                           | partial     |
| IOSQueue            | step=request\|done / requestMode=keys\|options | ios     | 390×844   | dark / light | 0/8               | `sha256:172265a1f39d4a61` | —                                                                                                                                                                             | not-started |
| IOSChanges          | screen=files\|file                             | ios     | 390×844   | dark / light | 0/4               | `sha256:404aa886afaf9057` | —                                                                                                                                                                             | not-started |
| IOSPaneMap          | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:63d5b34bce77432e` | —                                                                                                                                                                             | not-started |
| IOSCompose          | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:c7ab5e3015fd1ef7` | —                                                                                                                                                                             | not-started |
| IOSSpaces           | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:8e214dc52e79fa69` | `apps/mobile/src/account/space-list.tsx#SpaceList`                                                                                                                            | partial     |
| IOSSearch           | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:6b305cd642c4d069` | —                                                                                                                                                                             | not-started |
| IOSSearch           | 默认                                           | ipad    | 390×844   | dark / light | 0/2               | `sha256:6b305cd642c4d069` | `apps/mobile/src/split/sidebar-search-results.tsx#SidebarSearchResults`                                                                                                       | partial     |
| IOSSettings         | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:a92ca7c37f5ba6a1` | `apps/mobile/src/settings/settings-screen.tsx#SettingsScreen`                                                                                                                 | implemented |
| IOSSettings         | 默认                                           | android | 390×844   | dark / light | 0/2               | `sha256:a92ca7c37f5ba6a1` | `apps/mobile/src/settings/settings-screen.tsx#SettingsScreen`                                                                                                                 | implemented |
| IOSPair             | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:95b414562b81c4ea` | `apps/mobile/src/account/pair-screen.tsx#PairScreen`                                                                                                                          | implemented |
| IOSStateEmpty       | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:d9c62aef9c1f7058` | `apps/mobile/src/account/welcome-screen.tsx#WelcomeScreen`                                                                                                                    | partial     |
| IOSStateNoMachine   | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:91c9fe3557f57aaa` | `apps/mobile/src/account/account-screens.tsx#ComputersScreen`                                                                                                                 | implemented |
| IOSStateApproval    | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:a8d24d9721240679` | `apps/mobile/src/account/approval-views.tsx#WaitingForApproval`                                                                                                               | implemented |
| IOSStateReconnect   | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:3a968b39924f330b` | `apps/mobile/src/terminal-connection-banner.tsx#TerminalConnectionBanner`                                                                                                     | partial     |
| IOSStateLostControl | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:23bcf4591a27e7cd` | `apps/mobile/src/terminal-other-input.tsx#TerminalOtherInput`                                                                                                                 | implemented |
| IOSStateStale       | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:a7890bd910507f16` | `apps/mobile/src/inbox/stale-request.tsx#StaleRequestPanel`                                                                                                                   | implemented |
| IOSStateOffline     | 默认                                           | ios     | 390×844   | dark / light | 0/2               | `sha256:7c00080a0896bf46` | `apps/mobile/src/inbox/computer-unreachable.tsx#ComputerUnreachable`                                                                                                          | implemented |
| IPadSplit           | 默认                                           | ipad    | 1180×820  | dark / light | 0/2               | `sha256:66a4989ade656cde` | `apps/mobile/src/split/split-shell.tsx#SplitShell`                                                                                                                            | partial     |
| AndroidInbox        | 默认                                           | android | 412×915   | dark / light | 0/2               | `sha256:e92406f17ac712fa` | `apps/mobile/src/inbox/inbox-screen.tsx#InboxScreen`                                                                                                                          | partial     |

截图文件名、状态与主题的逐条映射见各画板 `spec.md` 的「状态截图」表，不在本文件复制。缺失 PNG 一律 pending，等有画布账号的内置浏览器按 `docs/design/export/README.md` 截图后运行 `pnpm design:shots <Board>`。

## 页头与输入规格

### 终端详情页页头（IOSTerminal）

画板结构（来自 `IOSTerminal.spec.md`）：

1. 返回 Inbox。
2. 主标题：真实终端标题（画板示例「SIGO-13 收尾」）。
3. 副标题：Space / worktree 信息（画板示例「sigo · sigo-13」）。
4. 窗格指示：当前第几个、共几个；旁边是标签内窗格切换（画板示例「第 1 个窗格，共 3 个」）。
5. 「更多」菜单。
6. 视图切换：`终端 | 对话`。
7. 别的设备刚输入时显示「<设备名> 刚输入过」。

现有能力可以还原的部分：

- 返回 Inbox 已存在（窄屏页头在 `sigo.tsx`，iPad 页头在 `split/terminal-detail-header.tsx`；窄屏打开终端后 Inbox / Spaces 用按钮盖回首页）。
- 真实终端标题已经可得：从 Inbox 打开时用 `InboxEntry.title`（`status.title` → 终端名 → 终端标题 → 地址）；深链 / 冷启动没有标题时保留地址兜底。
- Space / worktree 副标题不能凭空造：SIGO-201 已合入共享布局投影，但打开终端的路径仍只带 `cwd` 的最后一段和电脑名（Inbox、Space 详情、未在 Space 中的终端都一样）。还原时用 `cwd` 目录名 + 电脑名，或在没有 `cwd` 时写 `地址 · core`，并明确这是目录不是 Space。
- 窗格计数、标签内窗格切换、窗格地图所需的布局投影已随 SIGO-201 合入（`space-list.tsx` / `space-detail.tsx` 已在用）；终端页头本期不放空按钮，后续再接。
- 对话切换依赖 ADR-0012 的 conversations context 和 SIGO-142 的展示组件；本期不提供入口，终端页保持单视图。
- 现有「复制链接」「读取屏幕文字」「滚动终端历史」是已实现能力，应移进「更多」菜单，不删除可访问入口；「地址」「core」可作为菜单里的信息行，不再常驻终端主体。

### 底部输入栏（IOSTerminal、决策 0015）

画板结构（来自 `IOSTerminal.spec.md`）：

- 常驻胶囊输入栏，标签「回复」，占位「回复，⏎ 发送」。
- 左侧附加图片 / 粘贴截图按钮（`aria-label="附加图片或粘贴截图"`）。
- 观察状态显示「显示终端按键」按钮；控制状态显示可展开按键栏：分页按键、方向键按住拖动、回车。
- 右侧「听写」和「发送」。
- 占位与提示使用真实终端状态；没有显式接管按钮。

现有能力可以还原的部分：

- 草稿、发送、发送中 / 接管中状态、中文组合输入、请求有效性校验、结果未知提示和不自动重放都已存在。
- 发送即接管（ADR-0016）；旁观时输入框仍可编辑，发送时取得输入权，不显示只读模式。
- 系统键盘已提供听写；按 SIGO-142 的取舍不额外做「听写」按钮。
- 按键栏需要把现有终端按键映射扩成手机端的可展开栏（分页、方向键拖动、回车），由 SIGO-206 实现。
- 附件 / 粘贴截图需要新的附件能力和上传通道，不在本批；不添加没有行为的附件按钮，作为偏差登记。

## 逐项现状与偏差映射

### Inbox（IOSInbox、AndroidInbox）→ SIGO-204

- 开工前现状：`inbox-rows.tsx` 用 `ListItem` 渲染分组行，组名、状态点、标题、问题、耗时和 `entryMeta`（`cwd` 目录名 + 电脑名）已经存在并复用；缺的是画板的摘要卡容器、卡内 1–3 / ⏎ / esc 回复键，以及真实 Space / worktree 映射。等你处理条目当时靠长按打开快速回复。
- 目标：按决策 0036 每行是摘要卡；等你处理卡直接带回复键且不高亮选项；点卡片进终端，长按看终端末尾；已读、稍后提醒、静音和错误态保持可用，回复按钮不触发整卡导航。
- 字段口径：状态、标题、问题 / 最后摘要、耗时来自现成 Inbox 投影；Space / worktree 只能用 `cwd` 目录名，core 没有 Space 映射，缺失时诚实留空，不推断。
- 进度：已由 SIGO-204 落地摘要卡与卡内回复（含访问失效时「未发送」提示）；真实 Space / worktree 映射与画板状态 PNG 仍待后续，见 manifest 偏差。
- manifest：IOSInbox、AndroidInbox 改 `partial`，补偏差和 `manual:verify-mobile`。

### 终端详情页壳与常驻工具（IOSTerminal）→ SIGO-205

- 开工前现状：窄屏页头是地址标题加 Inbox / Spaces 按钮；终端主体里常驻「终端地址」「core」「复制链接」「读取屏幕文字」「滚动终端历史」。
- 目标：页头按上一节还原，地址 / core / 复制链接 / 读取屏幕文字 / 历史收纳到「更多」等可发现入口；不删无障碍能力。
- 依赖：Space / 窗格导航所需的布局投影已随 SIGO-201 合入（`space-list.tsx` / `space-detail.tsx`）；对话视图等 ADR-0012。缺能力时不放无功能入口，在实现票里逐条登记偏差。
- 进度：已由 SIGO-205 落地页头与工具收纳，「更多」在横屏 + 键盘时仍常驻；窗格指示、视图切换和画板状态 PNG 仍待后续，见 manifest 偏差。
- manifest：IOSTerminal 改 `partial`，页头偏差带 SIGO-205。

### 胶囊输入栏与按键栏（IOSTerminal）→ SIGO-206

- 现状：`terminal-observer.tsx` 的输入区是 `Card` + 多行 `Input` + 「发送回复」按钮；没有胶囊布局、按键展开、分页按键、方向键拖动。
- 目标：按上一节还原底部输入栏；保留草稿、中文组合输入、请求有效性校验、发送即接管和结果未知提示。
- 不扩范围：附件 / 粘贴截图和独立听写不做；听写交给系统键盘（SIGO-142）。手机按键栏只发送现有终端能接收的按键字节。
- 进度：已由 SIGO-206 落地胶囊输入栏和 3 页按键栏（每页 6 键 + 方向控制 + 独立回车），按键字节走现有 data 通道，断线不缓存重放；附件、独立听写、画板玻璃材质和「⏎ 发送」占位作为偏差登记在 manifest。画板状态 PNG 仍 pending。
- manifest：IOSTerminal 的输入偏差带 SIGO-206。

### 断线保帧与草稿（IOSStateReconnect）→ SIGO-207

- 现状：`failed` 时不再渲染终端视图，输入区只在 `status === "observing"` 时显示；断线只看到横幅，最后画面和草稿都消失。
- 目标：保留最后一帧并标明「显示的是 HH:MM 的最后画面」，横幅写「连接中断，正在重连」和「重连」；草稿置灰并标「未发送」，发送在恢复前禁用；重连仍由用户触发。
- 不变量：不自动重放未送达输入；重连后先看最新画面再发送；已发送但结果未知仍显示核对提示。
- 验证口径：上一轮是静态审计，没有移动端输入证据；中文组合输入和断线恢复留 SIGO-206/209 的模拟器实测，现有 Web 组合测试不能替代。
- 进度：已由 SIGO-207 落地。`terminal-observer` 保留原生终端最后一帧并用遮罩调暗，横幅显示真实最后更新时刻；草稿保留并标「未发送」、发送禁用；首次连接失败没有旧画面时显示空态；终端失效和撤权使用独立文案。iPhone 17e（390×844）深浅主题和 iPad Pro 11 横屏双栏都做了 Companion 断连/恢复实测，探针确认断线不丢草稿、恢复前发送无效、恢复后手动发送只送达一次。画板状态 PNG 仍 pending，模拟器截图只作本票验收证据。
- manifest：IOSStateReconnect 保持 `partial`，偏差带 SIGO-207（画板 PNG 未对齐、断线草稿仍可编辑）。

### 欢迎页示例卡（IOSStateEmpty）→ SIGO-208

- 现状：`WelcomeScreen` 有品牌标题、说明、登录按钮和扫码入口，没有画板的两张静态示例摘要卡。
- 目标：加入明确标为示例的静态摘要卡（画板示例：`claude · sigo`「推进 done 吗？」/ `MacBook Pro`；`codex · edgex-web`「跑测试中 · 3 分钟」/ `vps-tokyo`），不读取账号数据，不被误认为真实待办。
- 不做：不建设可交互演示，不提供「先看演示」假入口；独立听写和附件不扩范围。
- manifest：IOSStateEmpty 改 `partial`，偏差带 SIGO-208。
- 进度：已由 `171af515` 落地（SIGO-208）；画板状态 PNG 仍 pending，偏差见 manifest。

### Spaces（IOSSpaces）→ SIGO-201（已合入）

- 现状：SIGO-201 已合入。Spaces 顶层是 `account-home.tsx:152` 渲染的 `ComputersScreen`（定义在 `account-screens.tsx`）；打开电脑后 `computer-screen.tsx#ComputerScreen` 投影共享布局，`space-list.tsx#SpaceList` 列真实 Space（关联工作树缩进、hc machine 状态行、未在 Space 中的终端分组），`space-detail.tsx#SpaceDetail` 列标签与窗格并接续到同一终端地址。
- 目标：按 `IOSSpaces` 展示真实 Space 与工作树；不伪造 Space，不把电脑列表改名冒充。
- manifest：IOSSpaces 保持 `partial`，偏差沿用 SIGO-200/201 已合入的登记项；手机仍是「先选电脑再列 Space」的两段式，不是画板的单页多电脑列表。

### 对话 / 变更 / 队列 / 窗格地图 / 长文本编辑

- `IOSChat` 只做到展示组件，屏幕接线依赖 ADR-0012 的 conversations context；已登记偏差保留 SIGO-142，不在本批扩范围。
- `IOSChanges`、`IOSQueue`、`IOSPaneMap`、`IOSCompose` 保持 `not-started`，不新增空入口。
- 对话数据、变更数据、窗格地图分别要有各自的能力和状态规格后再开实现票；本批只用 `docs/design/manifest.json` 记录缺口。

### 已实现状态的验收现状

- QuickReply、LockScreen、Pair、NoMachine、Approval、LostControl、Stale、Offline、Settings 以及 iPad 共享路径已有实现和既定偏差；本票只核对了入口和源码哈希，没有新增代码级偏差。
- LockScreen 的 manifest 入口 `useLiveActivitySync` 只负责推送 token 与登记同步；画板视觉在 `apps/mobile/plugins/live-activity/SigoLiveActivityWidget.swift` 的 `SigoLiveActivityWidget`，对照截图时按 Swift Widget 看，不把同步 hook 当视觉入口。
- 这些记录的 PNG 同样 pending，不能据 manifest 的 `implemented` 宣称视觉一致。
- iPad 双栏保留 5 条 SIGO-95 既定偏差、2 条 SIGO-201 Spaces 偏差和 1 条 SIGO-205 页头菜单偏差（共 8 条）；SIGO-209 负责验证共享组件无回退。

## 偏差映射汇总

| 子票                | 范围                                            | manifest 记录                           |
| ------------------- | ----------------------------------------------- | --------------------------------------- |
| SIGO-204            | Inbox 摘要卡与卡内回复                          | IOSInbox、AndroidInbox                  |
| SIGO-205            | 终端详情页壳、页头、工具收纳                    | IOSTerminal（页头偏差）                 |
| SIGO-206            | 胶囊输入栏与可展开按键栏                        | IOSTerminal（输入偏差）                 |
| SIGO-207            | 断线保帧、最后画面时间、置灰草稿                | IOSStateReconnect                       |
| SIGO-208            | 欢迎页静态示例摘要卡                            | IOSStateEmpty                           |
| SIGO-201            | 真实 Space、工作树、标签 / 窗格投影             | IOSSpaces；IOSTerminal 页头仍缺窗格指示 |
| SIGO-209            | 截图对照、Gallery / axe、可访问性与真实输入验收 | 全部移动记录                            |
| SIGO-142 / ADR-0012 | 对话组件与对话数据层                            | IOSChat；本批不扩范围                   |

## 后续能力与已有票

- SIGO-201（已合入）：手机真实 Spaces、工作树分组、标签 / 窗格导航与跨端更新。直接沿用，不另开相同能力票。
- SIGO-96（todo）：Android 电脑标签与首次真机验收；本批验收需核对其边界，避免重复宣称完成。
- 对话屏幕接线与数据层依 ADR-0012，复用 SIGO-142 的展示组件；变更、队列、窗格地图、Compose、完整手机搜索分别需要补齐能力与状态规格，再进入后续批次。
- 附件、独立听写、新建终端/Space、交互演示不属于本批。

## 完成判据

- 受影响状态逐条有深色、浅色、平台和尺寸对应证据；本文件矩阵的 pending 项清零后才能宣称视觉一致。
- 保留请求有效性校验、中文组合输入、草稿、断线不自动重放和隐式接管语义。
- iOS / Android 模拟器实测账号打开、Inbox 回复、终端输入、断线恢复、旋转和 Android 系统返回；iPad 验证共享组件无回退。未运行范围逐条写明。
- `pnpm design:generate` 后 `pnpm design:check` 没有 error；manifest 状态、偏差票号和生成物一致。
- 不新增无功能的对话 / 变更 / 队列 / 窗格地图 / 演示入口，不恢复显式接管按钮或只读模式。
- 七张子票全部达到 `done` 或 `in_review`，各自证据与偏差齐全。

## SIGO-209 收口结果（2026-11-30）

环境：`hc 0.1.22`；隔离 core `/tmp/sigo-accept.er1Zct`；iPhone 14 模拟器（390×844，iOS 26.5，自建 `SIGO-209-390x844`）；iPhone 17e（iOS 26.5，欢迎页）；iPad Pro 11-inch M5（1210×834，iOS 26.5）；无真机；Android 按既定边界不进入终端页。证据目录：`.scratch/ticket/SIGO-209/`。iPhone 截图 1170×2532（390×844 @3x），iPad 截图 2420×1668（1210×834 @2x）；画板 PNG 缺失，无法断言像素尺寸一致。

### 画板/实现对照

画板 72 张状态 PNG 仍全部 pending，因此**没有任何一行可以记为“一致”**；下表只记录实现截图是否取到、已知偏差和未验证原因。每行展开的对照图在 `.scratch/ticket/SIGO-209/compare/<Board>__<状态>.<主题>.compare.png`，右栏是脚本画的 pending 占位。

| 画板                | 状态              | 平台    | 实现截图 / 对照结论                                                                          |
| ------------------- | ----------------- | ------- | -------------------------------------------------------------------------------------------- |
| Foundations         | 默认              | ios     | 无页面实现截图；token 层，未对照                                                             |
| Foundations         | 默认              | android | 无页面实现截图；未对照                                                                       |
| RequestCard         | keys / options    | ios     | mobile Gallery 深/浅已截；未对照（画板 pending）                                             |
| DeskStatePanes      | 默认              | ios     | 未取图；未验证                                                                               |
| IOSInbox            | handoff=false     | ios     | 深/浅已截（摘要卡 + 卡内键）；未对照                                                         |
| IOSInbox            | handoff=true      | ios     | 未触发接力；未验证                                                                           |
| IOSQuickReply       | 默认              | ios     | 深/浅已截；未对照                                                                            |
| IOSLockScreen       | 默认              | ios     | 无 APNs / 实时活动；未验证                                                                   |
| IOSTerminal         | observe / control | ios     | 深/浅各 4 张（含按键栏）；未对照                                                             |
| IOSChat             | keys / options    | ios     | mobile Gallery 深/浅已截（ChatThread）；未对照                                               |
| IOSQueue            | 默认              | ios     | not-started；未验证                                                                          |
| IOSChanges          | 默认              | ios     | not-started；未验证                                                                          |
| IOSPaneMap          | 默认              | ios     | not-started；未验证                                                                          |
| IOSCompose          | 默认              | ios     | not-started；未验证                                                                          |
| IOSSpaces           | 默认              | ios     | 深/浅已截（合入 SIGO-201 前的“我的电脑”列表）；未对照；合入后列表是 `space-list.tsx`，需重截 |
| IOSSearch           | 默认              | ios     | not-started；未验证                                                                          |
| IOSSearch           | 默认              | ipad    | iPad 文本输入无法由 Maestro 驱动；未验证                                                     |
| IOSSettings         | 默认              | ios     | 深/浅已截；未对照                                                                            |
| IOSSettings         | 默认              | android | Android 边界；未验证                                                                         |
| IOSPair             | 默认              | ios     | 未取图；未验证                                                                               |
| IOSStateEmpty       | 默认              | ios     | 深/浅已截；未对照                                                                            |
| IOSStateNoMachine   | 默认              | ios     | 未起“没有电脑”账号；未验证                                                                   |
| IOSStateApproval    | 默认              | ios     | 未演练新设备批准；未验证                                                                     |
| IOSStateReconnect   | 默认              | ios     | 深/浅已截（断线保帧 + 草稿）；未对照                                                         |
| IOSStateLostControl | 默认              | ios     | 未让第二台设备拿走控制；未验证                                                               |
| IOSStateStale       | 默认              | ios     | 未构造过期请求；未验证                                                                       |
| IOSStateOffline     | 默认              | ios     | 深/浅已截（电脑连不上）；未对照                                                              |
| IPadSplit           | 默认              | ipad    | 深/浅已截；未对照。实现 1210×834，画板 1180×820，尺寸不同                                    |
| AndroidInbox        | 默认              | android | Android 边界；未验证                                                                         |

### Gallery 与可访问性

- mobile Gallery（`sigo://dev/gallery`）在 iPhone 14 上跑了“组合·反馈”“聊天”分组，深/浅各截，覆盖 `SummaryCard`、`RequestCard`、`ChatThread`、`ChatComposer` + `TerminalKeyBar`。读屏树里控件名与顺序可用：`RequestCard` 的“发送按键 1/2/3”“发送回车”“发送 esc”，`ChatComposer` 的“回复”“显示终端收起终端按键”“发送”，`TerminalKeyBar` 的“发送 esc / Ctrl 修饰键 / Alt 修饰键 / 发送 Tab / 发送 Shift Tab / 发送退格 / 方向键 / 回车”。
- 触达尺寸：`KeyCap` 与方向控制视觉 36pt，经 `hitSlopFor(36)` 补到 44pt；`RequestCard` 键与选项行实测 44pt 高；`ChatComposer` 发送 / 按键键视觉 36pt。命中区策略与单测见 `apps/mobile/src/ui/foundation/hitTarget.ts`、`hitTarget.test.ts`。
- 字体放大：`content_size=accessibility-extra-extra-extra-large` 时终端页头副标题截断、输入栏变高但发送键仍可达；mobile Gallery 自身的标题和分组条会横向溢出，属开发工具限制，不进入产品界面。
- 焦点：用 Maestro 无障碍树核对标签和顺序；VoiceOver 实机焦点遍历、TalkBack 未验证（无真机）。
- 本次没有改共享 Web 组件，未新增 web Gallery/axe 基线；`pnpm check:full` 会跑现有 web Gallery 截图与 axe。

### 设备实测

| 场景                               | 结果                                                                                                                                                         | 证据                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| iOS 账号打开                       | 通过：GitHub 替身登录 → Inbox → 终端                                                                                                                         | `shots/ios/inbox-*.png`、`terminal-observe-*.png`             |
| iOS Inbox 回复                     | 通过：点卡内“1”，`hc read claude` 收到 `1`，卡显示“已发送，等待终端更新。”                                                                                   | `shots/ios/inbox-reply-sent.png`                              |
| iOS 完整终端输入                   | 通过：输入 `printf hello` 后发送，探针追加 `7072696e74662068656c6c6f0d`；按键栏 esc + 回车追加 `1b0d`                                                        | `env/probe-after-send.txt`、`env/probe-keybar.txt`            |
| iOS 中文输入                       | 通过：模拟器加简体拼音键盘，真实输入 `zhongwen` 选“中文”、换行、`dierhang` 选“第二行”；候选阶段探针无新增字节；发送追加 `e4b8ade696870de7acace4ba8ce8a18c0d` | `shots/ios/chinese-draft.png`、`env/probe-chinese.txt`        |
| iOS 断线恢复                       | 通过：断 Companion 后保留最后画面与“未发送”草稿，发送禁用；恢复后手动发送一次，探针只追加一次 `echo draft\r`，无自动重放                                     | `shots/ios/reconnect-banner-*.png`、`env/probe-*.txt`         |
| iOS 旋转                           | 通过：接管后竖屏 `grid=[48,17]`，横屏键盘 `grid=[93,2]`，转回 `[48,17]`；横屏键盘页头只剩“更多”且可点                                                        | `shots/ios/terminal-landscape-keyboard.png`、`env/grid-*.txt` |
| iPad 共享路径                      | 通过：双栏 Inbox / Spaces + 终端页头与工具菜单正常；iPad 模拟器上 Maestro `inputText` 连系统搜索框都不生效，文本输入未验证                                   | `shots/ipad/ipad-split-*.png`                                 |
| Android 账号 / Inbox / 终端 / 返回 | 未验证：按既定边界不代点 Chrome 首次运行条款，不进入 Android 终端页                                                                                          | —                                                             |

### 偏差与遗留

- 新增偏差：横屏 + 软键盘时页头只保留“更多”，标题、副标题和返回 Inbox 收起；已登记到 manifest 的 `IOSTerminal`（SIGO-205）。
- 画板状态 PNG 全部 pending，本文件不把任何一行写成视觉通过；需要画布账号按 `docs/design/export/README.md` 截图。
- Android 终端页与真机项未验证；与 SIGO-96 不重复：SIGO-96 仍负责 Android“电脑”标签与首次真机验收，本票只核对移动设计还原。

## 未验证

- 移动端 72 张状态 PNG 仍全部缺失（pending）。本票没有画布账号和内置浏览器，不能截图；不用源码推断视觉通过。
- 真机（iPhone / Android）未连接；iOS 只在模拟器验收，Android 按边界不进入终端页。真机旋转、锁屏/解锁、TalkBack / VoiceOver 焦点遍历和推送投递未验证。
- iPad 侧栏搜索文本输入、LostControl、Stale、Approval、Pair、NoMachine、LockScreen 未演练，原因见上表“未验证”。
- `design:check` 另有全仓 45 条 pending 提示，其中包含样式表未重新上传；这些属于 SIGO-135 的前置条件，不在本文件修复。
