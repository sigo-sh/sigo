---
id: 0055
title: 桌面对齐 macOS 原生风格
group: 视觉
date: 2026-12
---

# 0055 桌面对齐 macOS 原生风格

> 2026-12-03 大佬定稿：设计稿走 Apple 风格，实现时改造现有组件库，侧栏用原生 vibrancy，不引入 glisse。

## 背景

[0018](./0018-platform-visual-style.md) 定桌面 / Web 外壳「走 Linear 式克制风格」。Bots 画板出完后，大佬希望桌面改成 Apple 风格，参照 macOS 的 App Store、系统设置，以及 Grok 桌面版里的 Bot 界面。

同时评估过直接用 [glisse](https://github.com/0kzh/glisse)（React 液态玻璃组件库，MIT）替换组件库，并在 Electron 里做了试点（分支 `claude/quizzical-galileo-15c21e`，commit `13fce4b1`，报告 `glisse-pilot-report.md`，不合并），结论见「理由」。

## 决定

桌面 / Web 外壳改为对齐 macOS 原生应用的观感，品牌强调色（[0017](./0017-brand-accent-indigo.md)）、状态色（[0008](./0008-agent-status-colors.md)）和图标规则（[0019](./0019-icons-inline-svg-no-emoji.md)）不变。

- **侧栏**：浮在窗口内的圆角面板（圆角 16、四周留 8），半透明材质（见「材质」），不画分隔线，靠材质和阴影跟主区分开。顶部是红绿灯、收起、新建，下面一个圆角搜索框（⌘K）。
- **分组**：分组标题是小号灰色粗体（12 / 600），去掉常驻的折叠箭头（悬停时再出现）。分组之间靠留白分开，不画横线。
- **行**：
  - Bot 行改成两行（名字 + 最后一句话），头像 32，行高约 50，和「信息」、Grok 的会话列表一致。
  - Space 行高 34，前面是 22 的圆角方块字母图标，像 App 图标。
  - 选中态是圆角 10 的浅灰底，不用强调色底。
  - 等你处理的计数改成实心琥珀胶囊。
- **账号**：侧栏底部一行，头像、名字、设置齿轮。
- **主区**：不再有包边卡片，内容直接铺在画布上。工具栏按钮浮在内容上：中间是名字胶囊，右边是圆形图标按钮，都用浮层表面加细描边。正文最宽 680，字号 15、行高 23。
- **控件**：
  - 按钮、分段控件、输入框统一改成胶囊形（全圆角）。
  - 分段控件改成浅底胶囊里套一个白色滑块。
  - 消息输入框改成浮起的大胶囊：左边「+」，右边麦克风，再右边实心圆形发送按钮。
- **右侧主页面板**：和侧栏同一种浮起的圆角面板。列表改成 inset grouped（圆角 12 的分组底，行间细线），和系统设置一样。
- **字体**：界面文字用系统字体（SF Pro / 苹方），回退到 Inter；代码和终端仍用 JetBrains Mono。
- **材质**：
  - macOS 桌面的侧栏用 Electron 原生 vibrancy（`BrowserWindow` 的 `vibrancy: "sidebar"`，即 NSVisualEffectView）。网页里的侧栏背景透明，让系统材质透出来。原生 vibrancy 模糊的是窗口后面的桌面，不是页面内容。
  - Web 和 Windows 退回 CSS `backdrop-filter` 加 `surface-vibrancy`，不支持时用不透明底。
  - 其他浮层（右侧主页面板、弹出菜单）用 CSS 模糊或不透明底。主区和终端卡片保持不透明（[0021](./0021-pane-card-shell.md)）。
  - 不用液态玻璃的折射效果。
- **组件库**：不引入 glisse。胶囊按钮、白滑块分段控件、胶囊输入框都在 `apps/web/src/ui` 现有组件上改，走 `design-system`；token 在 `packages/design-tokens` 里补。

画板：[`DeskShell`](../DeskShell.dc.html)（侧栏、顶栏、胶囊标签页）与 [`PaneCard`](../PaneCard.dc.html)（终端卡片）。最初的试样画板 DeskShellMac（含 `view=bot` 的 Bot 主区和主页面板）已并入 DeskShell 后删除，原稿见提交 `ce74a748`；Bot 主区和主页面板按这套风格重画在 [`DeskBotChat`](../DeskBotChat.dc.html) 里进行。终端卡片按同一套风格：圆角 14、标题栏放胶囊分段「终端 / 对话」、终端区内嵌一块圆角 10 的终端底，等你处理仍是琥珀描边（[0024](./0024-pane-needs-attention-ring.md)）。

### 需要的 token

试样里的本地变量都由现有 token 拼出，没有写死色值。改组件库时按下表进 `packages/design-tokens`：

| 名字                    | 用途                                | 试样暂用                              | 落地         |
| ----------------------- | ----------------------------------- | ------------------------------------- | ------------ |
| `surface-vibrancy`      | 侧栏、右侧面板的半透明材质          | `surface-sidebar` 调到 78% 不透明     | 新增 token   |
| `fill-sidebar-selected` | 侧栏选中行底色                      | `fill-selected`                       | 复用，不新增 |
| `fill-pill`             | 搜索框、胶囊按钮、消息气泡、分组底  | `fill-regular`                        | 复用，不新增 |
| `elevation-sidebar`     | 浮起面板的细描边加柔阴影            | `line-hair` 细描边 + `elevation-lift` | 新增 token   |
| 圆角档位                | 面板 16、行 10、分组 12、控件全圆角 | 画板直接写数值                        | 补档         |

另外：系统字体栈（SF Pro / 苹方，回退 Inter）要进字体 token；红绿灯在画板里仍是灰点，真实窗口由系统绘制。

## 理由

- 大佬在用的参照（App Store、系统设置、Grok Bot）都是这一套：浮起的半透明侧栏、两行列表、胶囊控件、inset grouped。Bots 以对话为中心，比 Linear 式的密集工具外观更合适。
- 苹果观感主要来自布局、圆角、材质和字体，不靠液态玻璃折射，用自己的 token 和组件就能做到。
- 不引入 glisse 的原因（试点实测，M2 Pro、120 Hz、Electron 45）：
  - 默认设置下小控件常驻折射，终端持续输出时帧率从 120 降到约 80，GPU 占用从约 30% 升到约 77%。
  - 我们的玻璃底下大多是纯色，折射几乎看不出来，收益很小。
  - 它的边光和位移图是 `data:` 图片，要用就得给桌面 CSP 加 `img-src 'self' data:`。
  - 它只有 28 个组件，我们的组件库有六十多个（radix-ui + Tailwind），引入会变成两套体系并存；`Sidebar` 等组件和现有侧栏、快捷键逻辑重叠。
- 侧栏用原生 vibrancy 的原因：试点里即使只开 CSS 模糊，终端输出时 GPU 占用也会翻倍（约 30% 到约 64%）。原生材质由系统合成，不跟着页面内容重绘。

## 被替代的旧决定

替代 [0018](./0018-platform-visual-style.md) 里桌面 / Web「走 Linear 式克制风格」一句；iOS、Android 部分不变。窗格卡片各决策（0021–0027）的几何和焦点规则保留，圆角和描边按新档位复核。

## 对应检查规则

待接检查：暂无，靠设计评审。先改 token 和组件库（走 `design-system`），再逐块改桌面画板，Gallery 基线随之更新。
