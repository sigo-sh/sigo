# 桌面工作台对齐（线 F 侧栏 · 线 G 主区）：分阶段路线

本文件只记阶段目标、顺序和验收方式。已开票：父票 SIGO-97，子票 SIGO-98 至 SIGO-115（按 F0–G7 分 5 个 stage）。ADR：[0008 新建终端](../adr/0008-create-terminal.md)、[0009 仓库投影](../adr/0009-repository-projection.md)。画板：[MainCards.dc.html](../design/MainCards.dc.html) 左栏、[DeskPalette.dc.html](../design/DeskPalette.dc.html)、[DeskAddPhone.dc.html](../design/DeskAddPhone.dc.html)；设计决策见 [设计稿索引](../design/README.md) 第 25 行。

## 原则（2026-11-26 大佬授权按最佳实践拍板）

不背历史包袱，改动大也做；先保证安全，再追求最好的体验；领域划分要清楚；以设计稿为准。

## 现状差距（2026-11-26 核对）

桌面渲染进程就是 Web 壳（`apps/desktop` 加载 `@sigo/web`），侧栏代码在 `apps/web/src/features/workbench/workbench-sidebar.tsx`、`features/inbox/inbox-sidebar.tsx`、`ui/split-sidebar.tsx`。

| 元素                                         | 现状                                                           | 数据                                                                |
| -------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------- |
| 红绿灯行和收起侧栏                           | 缺；窗口用系统标题栏，顶上另有一条「Sigo / Local core / 头像」 | 只差 UI                                                             |
| 「跳转到终端或 Space」和 ⌘K                  | 缺；`CommandDialog` 已有，但没有地方用                         | 有                                                                  |
| Inbox 段（角标、⌘J、分组、嵌套、已完成折叠） | 已做                                                           | 有                                                                  |
| Inbox 行副标题                               | 显示 cwd 最后一段，不是 Space 名                               | 缺「终端 → Space」映射                                              |
| 「全部电脑」筛选、跨电脑汇总                 | 缺；桌面只连本机 core                                          | 电脑列表已有（`useDesktopEnvironments`）；缺跨电脑的 Inbox / 布局流 |
| 分组头（在线点、电脑名、`+`）                | 不对：多 core 时显示 coreId 原文                               | 电脑名已有                                                          |
| Space 行的分支、「N 个 worktree」、↓N        | 缺                                                             | 缺                                                                  |
| worktree 子行                                | 缺                                                             | 缺                                                                  |
| 底栏（添加手机、账号、设置）                 | 缺；头像在顶栏，「添加手机」只在设备页                         | 有                                                                  |

## 已定决策（2026-11-26）

**范围**

- 只改侧栏。主区里被侧栏接管的控件一起删掉：顶栏「Sigo / Local core / 头像」、主区的 `New space`。主区其余部分另开一条线处理。
- 侧栏组件 Desktop 和 Web 共用。差异由壳传入：Web 不显示红绿灯和「添加手机」。
- 缺数据的设计元素一律补齐数据，不隐藏。

**框架**

- 窗口改用 `titleBarStyle: 'hiddenInset'`，红绿灯落在侧栏顶部 44px 的行里，行内可以拖动窗口。
- 收起侧栏用 ⌘\（Notion、Things 用同一个键，不和终端常用键冲突）。收起后侧栏整栏隐藏，展开按钮移到标签栏左侧、红绿灯后面。收起状态按设备保存。
- 底栏：「添加手机」打开 DeskAddPhone（二维码同时完成登录和信任，未登录也能点）；头像进账号与设备页；齿轮进设置页，⌘, 也能打开。

**⌘K 命令面板**

- 按 DeskPalette 画板实现。搜索范围是当前可见电脑上的终端（Inbox 条目，再加 live 终端）、Space 和动作（新建 Space、设置、添加手机）。⌘K 在终端获得焦点时也生效，由 Electron 菜单快捷键拦截；Web 用 capture 阶段的监听。

**电脑与 core**

- 分组单位是电脑，也就是环境（Environment），不是 core。分组头写电脑名（本机取主机名，远端取账号电脑列表里的名字）、在线点和 `+`（在这台电脑上新建 Space）。
- 一台电脑上有多个 core 时，core 是实现细节：各 core 的 Space 合并在同一个电脑分组下；只有出现同名 Space 时，才在 Space 名后附一个淡色的 core 名（`coreName(socket)`），不显示 coreId。
- 「全部电脑」筛选：登录账号后，桌面经中继汇总账号下所有电脑的 Inbox 和 Spaces，与 GLOSSARY 中 Inbox「汇总账号下所有电脑」一致。下拉选项为「全部电脑」和每一台电脑。未登录时只有本机，筛选器不显示。
- 远端电脑的布局（Space 列表）通过中继发给受信设备，只读投影，信任边界和终端画面一样。在远端电脑上新建 Space 走布局 intent，要求本设备已受信。

**Inbox 行**

- 副标题显示终端所在 Space 的名字，由「终端 → 窗格 → Space」映射得出；终端不在任何窗格里时，退回显示 cwd 的最后一段。

**仓库投影（分支、worktree、落后数）**

- 参照 Conductor、Superset 一类「一个 worktree 一个工作区」的 agent 工作台：Space 行显示它所在检出的分支和落后上游的提交数（SIGO-198）。
- 定义：Space 所在检出，由首个读得到当前目录的终端决定，没有时用 Space 的 `folder`；仓库按目标 core 和 Git 公共目录识别。分支和 ↓N 都属于该检出。worktree 是该仓库 `git worktree list` 列出的全部工作树。
- 侧栏只列共享布局里的真实 Space；关联工作树的 Space 缩进在该仓库第一个主检出 Space 下，没有主检出 Space 时留在顶层，排序与 Herdr App 收敛（[ADR-0022](../adr/0022-worktree-space-grouping.md)）。
- 计算放在环境一侧（本机在桌面主进程，远端在 Companion），不放进 herdr-core，因为 core 只管终端生命周期。结果作为 Space 的仓库投影随布局投影一起下发。
- 安全加固、命令清单和监听方式见 [ADR-0009 仓库投影](../adr/0009-repository-projection.md)。
- 磁盘上没有 Space 的工作树不画子行；打开已有工作树或新建工作树由工作树入口完成（SIGO-199）。

## 阶段与顺序

| 阶段 | 内容                                                                         | 依赖                      |
| ---- | ---------------------------------------------------------------------------- | ------------------------- |
| F0   | 工作台骨架和统一键位层（见下文），F、G 两条线共用                            | 无                        |
| F1   | 框架：hiddenInset 标题栏、红绿灯行、⌘\ 收起、底栏，删掉顶栏                  | F0                        |
| F2   | 本机电脑分组：电脑名、多 core 合并、`+` 新建 Space，删掉主区 `New space`     | 无                        |
| F3   | ⌘K 命令面板（DeskPalette）                                                   | F2（Space 列表的来源）    |
| F4   | 终端 → Space 映射；Inbox 行副标题改成 Space 名                               | 无                        |
| F5   | 仓库投影（ADR-0009）：分支、worktree、落后数；worktree 子行和状态点          | F4（终端归属到 worktree） |
| F6   | 跨电脑：中继下发布局和仓库投影，桌面汇总 Inbox 和 Spaces，加「全部电脑」筛选 | F2、F5                    |

F0 做完后，F1、F2、F4 可以并行。

### F0 工作台骨架（2026-11-26 定）

MainCards 画板的窗口分成四块：侧栏 ｜ 标签栏（Space 面包屑、标签、新建标签、向右/向下拆分）｜ 窗格区（窗格标题栏、焦点描边、等你回复条）｜ 状态栏（在线电脑数、当前终端的 worktree · 分支、⌘J / ⌘K 提示）。

F0 还要建统一键位层：桌面端用 Electron 应用菜单注册快捷键，终端获得焦点时也能先截获；Web 端用 capture 阶段的监听。快捷键只在一处登记，避免冲突，没登记的按键照常交给终端。键位表：⌘K 命令面板，⌘J 下一个等你处理，⌘T 新建终端，⌘D / ⌘⇧D 向右 / 向下拆分，⌘W 关闭窗格，⌘\ 收起侧栏，⌘, 设置，⌘⇧T 接回控制。

F0 只搭骨架：CSS grid 划好四块区域；标签栏顶部 44px 和侧栏顶行对齐，可拖动窗口；侧栏收起后，展开按钮放进标签栏左侧；状态栏先占住位置。四块里装的内容各归各的线：侧栏归线 F，标签栏、窗格区、状态栏归下一条主区线（线 G）。

先做 F0 的原因：

- 删掉顶栏后，「Local core」和核心选择要搬去别处。按画板，在线情况放进状态栏，核心选择放进设置页。
- 收起按钮的位置和拖动区域由标签栏决定；骨架不先定，F1 做出来还得返工。
- 状态栏里的「N 台电脑在线」和当前分支，用的是 F5、F6 的数据。骨架先占住位置，等数据到了再填。每个阶段都同时在 Desktop 和 Web 上验收，桌面证据按 `verify-desktop` skill 取，Web 按 `verify-web` skill 取。

## 线 G：主区对齐（2026-11-26 定）

画板：MainCards 主区、[DeskNewTerminal](../design/DeskNewTerminal.dc.html)、[DeskStatePanes](../design/DeskStatePanes.dc.html)、[DeskStateCoreLost](../design/DeskStateCoreLost.dc.html)、[DeskCoreMissing](../design/DeskCoreMissing.dc.html)。

### 现状

主区现在是从上往下堆的表单和卡片，跟画板对得上的只有两处：窗格焦点描边和非焦点 60% 透明度，以及布局树本身。主要问题：

- 窗格区不铺满：`.workbench` 最大宽度 1440px，终端视口限高 `min(48vh,520px)`。
- 一批调试式控件，画板里没有，下面「清场」一节逐项列出去向。
- 控制状态用英文 `<p>` 写出来，`holder` 里的设备名没有显示。
- 布局 intent 只有 create-space、create-tab、split-pane、close-pane，没有调整大小、关闭标签、重命名、排序。
- 不能新建终端：所有 intent 都要指定一个已经存在的终端地址。
- 没有应用菜单和快捷键（只有 ⌘J 写在侧栏里）。

### 清场

| 控件                                                                   | 去向                                                                            |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 「已连上本机 herdr-core / N 个 core / 更改」卡片                       | 只在首次启动时出现（DeskCoreMissing）；之后改 core 去设置页                     |
| 「已登录…」、设备通知                                                  | 移到设置页「账号与设备」，有未处理通知时侧栏头像加角标                          |
| 「Closing this window keeps terminals running」                        | 只放在新建终端弹窗的页脚（画板位置）                                            |
| 「Workspace」标题、`Layout core` 下拉                                  | 删掉；当前 core 由侧栏选中的 Space 决定                                         |
| `Terminal for new panes`、`Layout name`、`New space`、`New tab`        | 删掉；改成标签栏 `+` 和新建终端弹窗，新建 Space 用侧栏的 `+`                    |
| 每个窗格的 `Expand / Split / Close` 文字按钮                           | 拆分移到标签栏右侧，作用于焦点窗格；展开、字号、关闭放进窗格右键菜单和 `⋯` 菜单 |
| 每个窗格的 `Font size`                                                 | 放进窗格菜单；全局字号走外观设置                                                |
| 每个窗格下的 `TerminalReply` 文本框                                    | 桌面和 Web 删掉，直接在终端里输入；只保留在手机端                               |
| 窗格内重复的标题链接、Enter / Shift+Esc 提示、「Control applies…」说明 | 删掉                                                                            |
| 「Terminals」表格、`Refresh terminals`                                 | 从工作台删掉；找终端用 ⌘K                                                       |
| 英文的错误和过期提示                                                   | 改成中文短提示，用 toast 或窗格内状态显示                                       |

### 决策

- **标签栏**：Space 面包屑（首字母方块和名字），后面是标签。每个标签的状态点取标签内所有终端里最严重的 agent 状态。标签栏右侧依次是 `+`、向右拆分、向下拆分，拆分作用于焦点窗格。焦点窗格的状态从窗格区提升到工作台层，标签栏和快捷键共用。标签支持双击重命名、中键或 ⌘W 关闭、拖动排序。布局补四个 intent：`close-tab`、`rename`（Space 和标签共用）、`move-tab`、`resize-split`。
- **窗格区**：铺满，窗格之间只有一根细线，没有间距。分隔线可以拖动，松手时发 `resize-split` 写回权重；拖动过程中只在本地更新，不发 intent。
- **窗格标题栏**：依次是状态图标、标题、副标题（agent 名 · worktree）、`列×行`、控制状态胶囊。自己控制时胶囊写「本机操作中」；别的设备控制时写「iPhone 操作中 · 只读」，旁边出现「接管」小按钮。agent 名由 agent 状态上报带上（claude / codex / opencode），worktree 来自 F5。
- **等你回复条**：处于「等你处理」状态的窗格底部显示「等你回复 · N 分钟 / 还有 N 个在等你 / ⌘J 下一个」。
- **新建终端**：按 DeskNewTerminal 画板做：选电脑、Space、worktree 或新建 worktree，选运行什么（claude / codex / opencode / shell / 自定义命令），填任务名，选放在哪（新标签、向右、向下），⌘↵ 创建。按 [ADR-0008 新建终端](../adr/0008-create-terminal.md) 实现：
  - 权限等同接管。
  - 经 core 的 run 开终端。
  - cwd 只能从环境给出的工作树里选。
  - 新建 worktree 的目录和名字规则由环境决定。
  - 新建和放置是一个原子的 `create-terminal` intent。
  - `+` 直接打开新建终端弹窗，不做过渡方案。
- **异常态**（DeskStatePanes / DeskStateCoreLost / DeskCoreMissing）：
  - 被别的设备接管：窗格内显示「iPhone 刚接管了这个终端…」和「接回来 ⌘⇧T」。
  - 进程已退出：显示退出码，给「重新运行」和「关闭窗格」。退出码 core 已经保留（run 结束后可以读到），只需要让终端目录的 contract 带上它；涉及协议改动时，按 AGENTS.md 在隔离 core 上验证。
  - 电脑失联：保留最后一帧画面并调暗，显示「重试」。
  - core 断开：横幅盖在调暗的最后一帧上，显示「已重试 N 次，下次 N 秒后」（指数退避）和「查看连接日志」，不替换整块区域。
  - DeskCoreMissing 只在首次启动时出现。
- **状态栏**：依次是「N 台电脑在线」（F6）、焦点终端的 worktree · 分支（F5）、⌘J 和 ⌘K 提示。
- **查看者在场**：标签栏显示「iPhone 正在查看」，数据来自环境上的 Companion 或桌面宿主所知道的当前查看连接，作为在场投影下发给同一账号的受信设备。在场信息只给受信设备，不经过服务端明文。

### 阶段

| 阶段 | 内容                                                                             | 依赖       |
| ---- | -------------------------------------------------------------------------------- | ---------- |
| G1   | 清场；窗格区铺满；焦点状态上提；窗格菜单（展开、字号、关闭）；删掉 TerminalReply | F0         |
| G2   | 标签栏：面包屑、状态点、拆分按钮；`close-tab` / `rename` / `move-tab` intent     | G1         |
| G3   | 窗格标题栏：状态图标、副标题、尺寸、控制胶囊、接管；等你回复条                   | G1、F4     |
| G4   | 分隔线拖动和 `resize-split`                                                      | G1         |
| G5   | 新建终端（ADR-0008）：`create-terminal` intent、DeskNewTerminal、新建 worktree   | F5、G2     |
| G6   | 异常态：接管被抢、退出码、电脑失联、core 断开浮层、首次启动                      | G3         |
| G7   | 状态栏内容和查看者在场                                                           | F5、F6、G3 |

### 全局顺序

F0 先做。然后两组并行：F1 / F2 / F4 和 G1；G1 完成后 G2、G3、G4 也可以并行。F3、F5 之后接 G5、G6，F6 之后做 G7。每个阶段都同时在 Desktop 和 Web 上验收。
