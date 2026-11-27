# Sigo 设计稿（第一版）

Desktop、Web、iOS、iPad、Android 五端的界面设计稿，导出自 Claude Design 画布。画板源码是 `.dc.html`，依赖画布运行时（`support.js`），直接用浏览器打开不会渲染；在仓库里作为可读的界面规格使用。要看渲染效果，打开原画布或使用画布导出的图片。

- 原画布：<https://claude.ai/artifact/2FSRp3nSNUK87fQegUSBrT>（仅所有者可见）
- 画板布局与标题：[`canvas.json`](./canvas.json)
- 每张画板顶部 `<style>` 里的 `.t-dark` / `.t-light` 是该画板用到的颜色 token；`data-props` 里的 `theme` 等是可切换的状态。

## 设计准则

- 追求极致的用户体验和视觉体验，界面要现代。
- Desktop / Web：卡片风格，尽量简洁，外壳走 Linear 式克制风格。
- Mobile：结合卡片风格，尽量遵守 iOS 27 规范（Android 按 Material 3）。
- 所有画板只用 [基础规范](./Foundations.dc.html) 里的值（颜色、字阶、圆角、层级、间距），它画的是 `packages/design-tokens` 的规则。新值先进 design-tokens，再进画板。基础规范里标了「新增 / 调整 / 废弃」的 token 来自窗格卡片方案，还没落地到代码。

## 已定的设计决策

### 连接与账号

- 用户用 better-auth 账号登录：Desktop 和 Web 提供 GitHub、Google；iOS 另加 Sign in with Apple（App Store 审核指南 4.8）。
- 登录后电脑自动挂到账号上，手机登录即可看到「我的电脑」。relay 代签一次性凭据代替邀请码，账号与环境会话仍是两个信任域（见 [领域模型](../domain-model.md)）。
- 新设备默认同账号直接信任，电脑端提示「新设备已连接」并可一键撤销；设置里可开启「新设备需批准」，核对短码。
- 数据通道：Companion 出站连接 relay，端到端加密，relay 只转发密文；能打通时自动升级为直连，对用户透明。
- 扫码只做加速：桌面「添加手机」二维码，扫一下同时完成登录和设备信任。
- 官方托管为默认；自建 relay 与账号服务打成一体包，App 登录页可切换服务器。
- 桌面不登录也能查看本机终端；跨设备一律走账号加 relay，不再有邀请码和局域网配对界面。

### 信息结构

- Agent 状态是一等公民：等你处理 = 琥珀，进行中 = 蓝，已完成 = 绿，空闲 = 灰。蓝色只表示「进行中」。
- 未读用标题加粗表示，已读用次要色；不用彩色圆点表示未读。
- 桌面和 iPad 侧栏：Inbox 在上、Spaces 停靠底部，两段同时可见、各自可折叠和滚动；Spaces 最多占 45%。「已完成」默认收成一行计数，worktree 只在当前 Space 下展开。手机屏幕放不下，用 Inbox / Spaces 底部标签，名字与桌面一致。
- 「接力」：离开电脑后，手机 Inbox 顶部出现「接着看」刚才在电脑上看的终端。

### 回复与接管

- 隐式接管，没有「接管」按钮、只读模式和「接管前确认」开关：在哪台设备按键、粘贴或发送，输入就从哪台设备送达，PTY 按这台设备的可见区域重排。打开、聚焦、滚动、旋转都不算输入，不改 PTY 尺寸。
- 没在输入的设备照常实时看画面；尺寸和本机不同时按本机可视区域缩放或留边，不改 PTY。只在别的设备刚输入过时，窗格标题栏用次要色写「<设备名> 刚输入过」，不弹确认。
- 快速回复：Inbox 长按或锁屏通知展开，直接看终端末尾几行并发送按键或文本。按键不高亮任何选项，不做 TUI 选项语义推断。
- 左滑只放无害操作（已读、稍后提醒）；发送按键必须在能看到画面的地方完成。
- 手机终端页底部始终是输入框；点键盘按钮展开按键栏，按下按键即送达。顶部不显示「只读」「你在操作」，只在别的设备刚输入过时显示「<设备名> 刚输入过 · 按对方尺寸」。
- 别的设备输入后，本机没发出去的草稿留在输入框，再次发送即切回本机尺寸；没有「继续只读 / 接回来」二选一。

### 视觉

- 品牌强调色为靛蓝，三端统一：深色 `#8B93FF`（填充按钮上用深色文字），浅色 `#4F57D9`。
- Desktop / Web 的外壳走 Linear 式克制风格，窗格是卡片（见下方「窗格卡片」）；iOS 贴 iOS 27（悬浮玻璃标签栏、大标题、inset grouped）；Android 按 Material 3。深色为主，可切浅色。
- 图标用内联描边 SVG，不用 emoji 或符号字符。设置用标准齿轮，账号用人像圆圈。
- 画板不标注动效。实现时按 `@sigo/design-tokens` 的时长、缓动、弹簧档位落地，不可见过冲，并跟随系统「减少动态效果」（见 [ADR-0010](../adr/0010-motion-system.md)）。

### 窗格卡片（2026-11-27 定）

Sigo 定位为 ADE，每个窗格是一个 agent 会话对象，所以 Desktop / Web 的窗格从 1px 细线网格改成卡片。画板是 [MainCards](./MainCards.dc.html)（深色，焦点在等你处理的卡片上）和 [MainCardsLight](./MainCardsLight.dc.html)（浅色，焦点在 zsh 卡片上）。[Main](./Main.dc.html) 的窗格区以这两张为准，Main 保留作对比。

- **外壳**：侧栏、标签栏、底栏直接放在 `ground` 底色上，侧栏右边和顶栏下方不画分隔线。窗口不透明，不用壁纸或半透明材质：Web 做不到桌面那样的窗口透视，半透明还会让终端文字的对比度随背景变化。
- **卡片几何**：卡片间距 6px，圆角 10px，1px 描边环（`box-shadow: 0 0 0 1px`，不占布局），不加投影。只有一个窗格时铺满，不做卡片；超过 4 个窗格时间距收到 4px，优先保住终端列数。
- **焦点靠表面和阴影，不靠描边**：焦点卡片用更亮的 `card` 表面加 `lift` 阴影，浮在其他卡片上方；非焦点卡片用 `card-dim` 表面加 `rest`（只有一圈中性细线，没有投影）。不用靛蓝描边，也不给标题栏加底色，靛蓝只留给交互控件。非焦点卡片**内容不降低不透明度**，这样同时看多个 agent 时也看得清。这条替代原来的「靛蓝内描边 + 非焦点窗格内容降到 60% 不透明度」。深色下投影看不太出来，越接近黑色、同样的明度差也越难分辨，所以深色的明度阶梯步长要比浅色大：`ground #0A0A0C` → `card-dim #16161B` → `card #1D1D23`（画板 `elevation` 属性的 medium 档；subtle、strong 两档留作对比），`lift` 另加一条顶部内高光。深色 `fg3` 提到 `#8B8B95`，保证在 `card` 上仍有 4.5:1 的对比度。键盘在窗格间切换时，再额外显示一次短暂的 `:focus-visible` 焦点环。
- **等你处理**：等你处理的卡片加一圈琥珀描边（`needs-ring`），焦点卡片也加。焦点不再占用描边，两者不会冲突。琥珀描边保持低饱和，主要信号仍是状态图标和底部的「等你回复」条。
- **卡片头部**：高 34px，从左到右是状态图标、标题（优先 `status.title`）、`agent · worktree · 分支`、`终端 | 对话` 分段切换。没有对话记录的终端，「对话」置灰，悬停写原因（[ADR-0012](../adr/0012-chat-view-from-agent-transcripts.md)）。分栏、放大、关闭只在悬停或焦点时出现。点卡片头部就把焦点移到这张卡片。
- **卡片主体**：内边距取字符格宽高的整数倍，给 TUI 自己画的边框留位置，避免和卡片圆角、描边挤在一起。
- **新 token**：`ground`、`card`、`card-dim`、`lift`、`rest`、`seg-bg`、`seg-on`、`needs-ring`，深浅两套值见 MainCards 画板的 `renderVals()`，实现时经 `packages/design-tokens` 落地。浅色 `fg3` 在 `ground` 上改为 `#5F5F69`，保证 4.5:1 对比度。

### 对话视图（2026-11-27 初稿）

画板 [MainChat](./MainChat.dc.html)：claude 卡片切到「对话」，内容和终端视图是同一段对话，数据来源和边界见 [ADR-0012](../adr/0012-chat-view-from-agent-transcripts.md)。卡片头部的 `终端 | 对话` 在 MainCards 里也能点。

- **外壳不变**：切换只换卡片主体，头部、状态、位置、尺寸都不动。
- **消息**：用户消息右对齐，放在淡底气泡里；assistant 文本不加气泡，直接排正文，行内代码用等宽字体加淡底。对话切换（`/clear`、resume）处插「新对话 · 时间」分隔线。
- **工具调用和思考**：折叠成一行，高 28px，从左到右是展开箭头、类型图标、命令或路径（等宽）、一句结果摘要，结尾是状态点。思考只写「思考 · N 秒」，默认折叠。
- **请求卡片**：终端处于 blocked 时，输入框上方固定一张琥珀卡片，内容是等待时长、问题文本（`status.msg`）和「还有 N 个在等你 ⌘J」。core 现在不给选项列表，所以卡片只给按键 `1`–`3`、`⏎`、`esc`，不高亮任何选项，另加「在终端中处理」，点了切回终端视图（画板 `requestMode=keys`）。core 提供请求选项以后，改成整行选项按钮（`requestMode=options`），仍然不高亮。
- **输入框**：淡底圆角，占位文字「给 claude 发消息，发送即接管」，底部提示「⏎ 发送 · ⇧⏎ 换行 · 输入送到同一个终端」，发送按钮用靛蓝填充、深色图标。
- **生成中**：不做逐字打字效果。状态图标显示进行中，最后一条 assistant 消息按块追加。
- **iOS**（[IOSChat](./IOSChat.dc.html)）：手机上的 agent 终端默认打开对话视图。导航栏下方是玻璃分段控件 `终端 | 对话`，和 [IOSTerminal](./IOSTerminal.dc.html) 互相跳转；终端页的分段控件和「刚输入过」提示放在同一行。对话贴底排列，最新的消息在最下面，更早的内容滚到顶部渐隐区。正文 16pt，工具调用行高 40pt。请求卡片圆角 20pt，按键和选项按钮都是 44pt 高。「还有 1 个」跳回 Inbox，「在终端处理」切到终端页。对话视图里不显示按键栏，输入框就是系统输入框（中文输入法直接可用），按键栏只在终端视图里出现。

## 实现与画板的偏差

- 手机设置页（IOSSettings，SIGO-93，iOS 与 Android 共用一页，Android 用 M3 top app bar 带返回）：
  - 账号行：会话里没有登录方式，副标题写邮箱和「官方服务器 / 自定义服务器 host」，不写「GitHub 登录」。
  - 电脑行：连接方式只写「中继 · 端到端加密」，没有「局域网直连」，分组注释也去掉「同一网络时自动直连」一句（直连等线 A 阶段 6）。终端数取这台电脑 Inbox 投影里的终端数。
  - 「等你处理」不是开关：锁屏是否显示问题摘要交给系统（ADR-0007），这一行显示系统当前的授权与预览设置，点开进入系统设置里 Sigo 的通知页。
  - 「按键栏」只显示当前按键数，不可点（自定义页没有画板）；「听写」行不做，交给系统键盘。
  - 行首图标底色用中性 `fill2` 加前景色图标，不用画板的橙 / 绿 / 紫 / 红 / 蓝块（没有对应语义 token，蓝也只表示「进行中」）；开关用组件库 Toggle（开态 primary 色）。
  - Inbox 右上角只有齿轮，没有「新建终端」（不在本路线，见 new-capabilities-roadmap）；Android 顶栏用齿轮，不用画板的头像圆圈（README 视觉决策「设置用标准齿轮」）。
- iPad 双栏（IPadSplit，SIGO-95）：
  - 按窗口宽度切换，断点 960pt（侧栏最小 320 + 80 列 × 8pt 单元格），窄于断点退回 Inbox / Spaces 底部标签；依据写在 SIGO-95 票评论。
  - 侧栏底色用 `background`，不用 `sidebar` token：Inbox 行为左滑动作铺了不透明的 `background` 底。选中行是整行 `accent-dim` 淡底，没有画板的左右 8pt 内缩和 14pt 圆角。
  - 「跳转到终端或 Space」：手机的 Spaces 就是「我的电脑」，所以 Space 命中的是电脑；终端只搜各电脑 Inbox 里已上报的终端和降级列出的 live 终端，不逐台列全部终端。
  - Spaces 段展开时固定占侧栏 45%（不是按内容「最多 45%」），内容是「我的电脑」页（账号、电脑、点开后的终端列表），不是画板的 Space · worktree 列表（手机没有 Space 投影）。Spaces 段可收起，Inbox 段不单独收起，Spaces 收起后 Inbox 占满。
  - 右栏标题下写「终端地址 · core」，没有「Space · worktree · 电脑」，也没有窗格标签（手机拿不到 Space 和窗格投影）。别处输入提示、回复框沿用手机终端页。
  - 没有 esc ctrl tab ↑ ↓ ⏎ 按键栏：终端视图直接收键（按键即接管），硬件键盘（含 ctrl / alt）和点按终端弹出的软键盘都编码成终端字节，经接管通道发出。⌘ 快捷键（⌘J、⌘K 等）要自写原生模块，未做。
  - 宽屏快速回复铺在右栏，卡片限宽 640pt 居中，底部用「关闭快速回复」按钮代替点空白处关闭。
- 桌面外观 · 终端（DeskAppearance，SIGO-94）：
  - 字号用滑块（画板同为滑块），范围 10–20px（画板上限 18），默认 13px。本机未持有输入时只缩放本地画面，不改电脑上的 PTY 尺寸；本机持有输入时按新字宽重算行列并发尺寸。
  - 字体是否安装靠量字宽判断（该字体加三种通用回退分别量，和纯回退比），不用 `document.fonts.check`：它对没有 `@font-face` 的本机字体名总是返回 true。没装的选项置灰，写「未安装」。
  - 纸张配色的底沿用三端已有的终端浅色底 #FCFCFD（画板卡片 #FBFBFC），所以「跟随主题」和 `terminal-*` token 同值；配色卡预览的字号用 `caption` 字阶（画板 10px，Web 壳不写 px 值）。
  - 默认配色是「跟随主题」（画板示例选中的是 Sigo），保持此前终端随主题变化的行为。
  - 本机持有输入时改配色不重建终端（重建会丢输入权），输入权转到别处或重新打开时换色；字体、字号即时生效。
  - 外观设置页桌面和 Web 都有：桌面从侧栏底栏齿轮进入，有「通用」「外观」「账号与设备」；Web 复用同一设置壳，只显示「外观」和「账号与设备」（core 选择只属于桌面），⌘, 由浏览器保留，Web 只靠齿轮入口。
  - 布局窗格的「Font size」下拉可单独设字号（10–20），默认「跟随外观」，用外观里的终端字号。
- 连不上本机 core（DeskStateCoreLost，SIGO-108）：
  - 横幅压在窗格区顶部，下面的标签栏和窗格调暗去色（45%）、不接受指针；侧栏和底栏不调暗，保留账号与设置入口（画板侧栏 50% 并写「重连中」）。
  - 倒计时单独一行：「已重试 N 次，下次 N 秒后」，第一次重试前写「N 秒后重连」，正在重读时写「正在重连…」；指数退避 1 → 2 → 4 → 8 → 16 → 30 秒封顶。
  - 来源是本机扫描且 socket 文件已不在（core 正常停止）时，写「本机没有找到 herdr-core」和启动命令，不写 socket 路径。
  - 「查看连接日志」打开应用内对话框，列出这次启动以来连上、连不上和改选 core 的记录（只在内存里，不落盘）。
- 首次启动（DeskCoreMissing，SIGO-108）：
  - 只在第一次打开时出现，走完后（「暂不登录」或登录后「进入工作台」）不再出现；之后改 core 去设置页「通用」。
  - 没找到 core 时第 1 步写「还没找到本机 herdr-core」和「重新查找」，可以先进工作台。
  - 登录按钮沿用设置页的横排样式，不是画板的整宽竖排；页脚「服务器 · 官方」只在登录后显示，没有「更改」（桌面的账号服务由 `SIGO_SERVICE_ORIGIN` 决定，界面不能切换）。
- 窗格异常态（DeskStatePanes，SIGO-110）：
  - 画板已改成窗格卡片（DeskShell → PaneCard，2026-11-27）。提示条、退出条、失联条都用中性 `seg-bg` 底，不再用靛蓝、红、琥珀淡底：靛蓝只留给交互控件，琥珀只表示等你处理，出错只在状态图标和终端输出里用 `destructive`。按对方尺寸时，本机两侧用 `hover` 斜纹留边。画板 `platform=web` 显示失联卡片，`platform=desktop` 时这张卡片照常在线、侧栏没有失联电脑。
  - 隐式接管已按 SIGO-116 落地：没有接管按钮、只读标签、⌘⇧T、「接回来」和「接管前确认」。标题栏在别的设备刚输入过的 10 秒内用次要色写「<设备名> 刚输入过」；提示条只在本窗格持有输入时被别的设备输入后出现，第二行固定写「画面现在按对方的尺寸排版，在这里继续输入就切回本机尺寸。」（不判断对方是不是手机）；有没送达的可见短输入时，前面加「你最后按的 y 没有送达。」。本机再输入或提示停留 10 秒后收起。
  - 手机顶部只在别的设备刚输入过的 10 秒内显示「<设备名> 刚输入过 · 按对方尺寸」，不常驻；被别的设备输入后的提示条同样 10 秒或本机再发送后收起，草稿始终留在输入框。
  - 进程已退出：标题栏状态图标换成红色叉，不显示控制提示；底部写「进程已退出 · 代码 N · N 分钟前」（被信号结束时不写代码），给「重新运行」和「关闭窗格」。重新运行沿用原命令、目录、名字和标签起新终端，布局里显示旧终端的窗格改显示新终端。看着进程退出时保留最后一帧；打开时就已退出的终端没有画面可留，只显示一行说明和退出条。
  - 电脑失联只在 Web 出现（桌面只连本机 core，断开走 DeskStateCoreLost 横幅）：画面调暗去色（40%）、不接受指针，底部写「<电脑名> 失联 N 分钟 · 这是失联前的画面，agent 照常在跑」和「重试」；单个终端页同样适用。
- Space 首字母方块第二色：Main 画板 `--tile-e` 用蓝，但蓝只表示「进行中」，实现按已定决策改用青（三端四色为绿 / 青 / 粉 / 琥珀，值见 `packages/design-tokens/src/primitives.ts` 的 `TILES`，过对比度闸）。来源 SIGO-84 线 D，SIGO-91 记录。

## 画板索引

### 基础规范

| 文件                                         | 画板                                         |
| -------------------------------------------- | -------------------------------------------- |
| [Foundations.dc.html](./Foundations.dc.html) | 基础规范：颜色、字阶、圆角、层级、间距、规则 |

### 共享组件

颜色只写在两个 token 样式表里：[sigo-desk.css](./sigo-desk.css)（`.sd-dark` / `.sd-light`）和 [sigo-ios.css](./sigo-ios.css)（`.si-dark` / `.si-light`）。画布里它们是上传的资源，画板在 `<head>` 里通过 `/_blob/…` 引用；仓库里这两份是同一内容的副本。新画板或改过的画板不再在自己的 `<style>` 里写色值，能用组件就 `<dc-import>` 组件。改样式表时，要重新上传资源，并替换各画板里的 `/_blob/` 地址。sigo-desk.css 现在的地址是 `/_blob/67a43d7d78c469019abfea3f9bca658b`（2026-11-27 加入 `scrim`、`modal`），sigo-ios.css 是 `/_blob/9c572844876f0e14147f4ec74a7c6960`。

| 文件                                                 | 组件                                                                                                         |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| [DeskShell.dc.html](./DeskShell.dc.html)             | 桌面外壳：侧栏（Inbox / Spaces）、标签栏、底栏和窗格网格；窗格从数据生成，焦点和视图切换的状态都在这里       |
| [PaneCard.dc.html](./PaneCard.dc.html)               | 窗格卡片：表面、阴影、琥珀描边、头部、`终端 \| 对话` 切换；终端内容用 `[文字, 色调]` 片段描述                |
| [ChatThread.dc.html](./ChatThread.dc.html)           | 桌面对话视图主体：消息、工具调用行、请求卡片、输入框                                                         |
| [RequestCard.dc.html](./RequestCard.dc.html)         | 请求卡片，`platform=desk` 或 `ios`；按键模式和选项模式                                                       |
| [DeskSettingsNav.dc.html](./DeskSettingsNav.dc.html) | 设置页左侧导航，`section`（general / appearance / devices）选中当前页，`platform=web` 隐藏「通用」和窗口按钮 |

PaneCard 的异常态属性，默认都关：`note`（标题栏右侧次要色，如「iPhone 刚输入过」）、`ptySize`（PTY 列×行）、`notice`（被别的设备输入后的提示条，`{ title, missed, body }`，`missed` 是没送达的按键）、`fitCols`（按对方列数排版，两侧留边）、`exit`（进程已退出条，带「重新运行」「关闭窗格」）、`offline`（电脑失联条带「重试」，主体调暗去色、不接受指针）；`status` 新增 `exited`（红叉）。DeskShell 新增 `panes`（窗格数据，字段同 PaneCard，另有 `id`、`span`；不传就是工作台的三张卡片）、`platform`（`web` 不画窗口按钮）、`viewer`（标签栏右侧「正在查看」胶囊，空串隐藏）、`offlineMachine` 和 `offlineFor`（侧栏里失联的电脑和失联时长，底栏计数跟着变）。

目前已经用上组件的画板：MainCards、MainCardsLight、MainChat、DeskStatePanes、DeskPalette、DeskNewTerminal、DeskAddPhone、DeskStateCoreLost（DeskShell → PaneCard → ChatThread → RequestCard），DeskAppearance、DeskDevices（DeskSettingsNav），IOSChat（RequestCard）。DeskCoreMissing、WebPair、WebEnvironments 不用组件，但只用 sigo-desk.css 的变量。IOSTerminal 已改用 sigo-ios.css。其余画板还是各自写色值，改到哪张就迁移哪张。

浮层画板（DeskPalette、DeskNewTerminal）：底下是默认的 DeskShell 工作台（`aria-hidden`、不接受指针，外层 `isolation: isolate`，免得焦点卡片的 `z-index` 盖到浮层上），上面一层 `scrim`，浮层用 `card` 表面、圆角 12、`modal` 阴影加一圈 `hair`。行高 36（row），控件 26 / 34（control sm / default），菜单行圆角 6（与面板同心），主按钮用靛蓝填充。`scrim` 和 `modal`（含那圈 `hair`）已收进 sigo-desk.css，画板里不再内联。没有抽 DeskDialog 组件：画布的 `<dc-import>` 不能传子内容（没有插槽），外框和内容拆不开，只抽背景加遮罩省不了几行。

设置画板（DeskAppearance、DeskDevices）：左侧 DeskSettingsNav，右侧内容区直接放在 `ground` 上，最大宽 720。每个分组是一张卡片（`card`、圆角 10、`pane-rest`、内边距 16），组标题放在卡片上方（12 / 500 / `fg2`），组内行用 `hair` 分隔，行最小高 44（row-comfy），控件 26（control sm）。选项卡片（主题、配色）选中时用 2px 靛蓝环；主题缩略图和配色卡画的是那个主题或配色本身，色值写在 `renderVals()` 里，不随当前主题变。画板加了 `platform` 属性（desktop / web）。「新设备已连接」提示条用中性 `seg-bg`，「请求访问」是等你处理，用 `attention-dim`。「添加手机」「批准」用靛蓝填充。没有抽 DeskSettings 外壳或 SettingsGroup：`<dc-import>` 没有插槽，外壳只能拿到导航，分组卡片的内容也传不进去，所以只抽了导航，分组卡片的样式在两张画板的 `renderVals()` 里各写一份。外观页这次顺带：字号说明改成「没在这台设备输入时只缩放本机画面」（原文的「只读查看」已随隐式接管取消），字体下拉加了置灰的「Berkeley Mono · 未安装」，配色卡预览字号 10 改 11（最小字号）。

DeskShell 为 DeskStateCoreLost 新增两个属性，默认都关：`dimMain`（标签栏和窗格区调暗 45%、去色、不接受指针，侧栏和底栏不变）和 `workNotice`（浮在工作区上方的提示卡片，`{ title, detail, countdown, note, primary, secondary, hint, link }`，`hint` 是 `[文字, 'code']` 片段）。提示卡片用 `card`、圆角 10、`pane-focus` 阴影：它和窗格同属工作区、侧栏照常可用，不是阻断式对话框，所以不用 `modal` 和遮罩；警告图标用 `destructive`，不用琥珀（琥珀只表示等你处理）。

其余画板（2026-11-27 最后一批）：

- DeskAddPhone 保持原来的形态：从工作台弹出的对话框，底下是 DeskShell 加 `scrim`，对话框用 `card`、圆角 12、`modal`（和 DeskPalette 一样，Foundations「对话框 = card + surface 12 + modal，背后加 scrim」），没有改成设置壳里的页面。二维码保持白底深色码点，深浅主题都不变（扫码可靠性），色值写在 `renderVals()`；「已连接」状态用 `card-dim` 底和 `done` 图标，不再用绿色淡底。
- DeskCoreMissing、WebPair：`ground` 上居中一张卡片（`card`、圆角 12、`pane-rest`），登录按钮高 40（control lg）、圆角 6，GitHub 按钮用靛蓝填充，Google 按钮描边。Google 图标保留品牌色。
- WebEnvironments：顶栏去掉分隔线，直接落在 `ground` 上；电脑列表放在一张分组卡片里，每台电脑一行，行间 `hair` 分隔。选一张分组卡片而不是每台一张：几台电脑是同一类对象、列对齐（状态、等你处理、打开），和设置页的分组卡片规则一致，每台一张会让离线和等待批准的行看起来和在线电脑同样重。「N 个等你处理」胶囊用 `attention-dim`。
- 没有抽 CenterCard 组件：`<dc-import>` 没有插槽，居中卡片的内容传不进去，三张画板共有的只是卡片外框的一行样式。

### Desktop / Web

| 文件                                                     | 画板                                               |
| -------------------------------------------------------- | -------------------------------------------------- |
| [Main.dc.html](./Main.dc.html)                           | Desktop · 工作台（窗格区已被卡片版替代，留作对比） |
| [MainCards.dc.html](./MainCards.dc.html)                 | Desktop · 工作台 · 卡片（深色）                    |
| [MainCardsLight.dc.html](./MainCardsLight.dc.html)       | Desktop · 工作台 · 卡片（浅色）                    |
| [MainChat.dc.html](./MainChat.dc.html)                   | Desktop · 工作台 · 对话视图                        |
| [WebPair.dc.html](./WebPair.dc.html)                     | Web · 登录                                         |
| [WebEnvironments.dc.html](./WebEnvironments.dc.html)     | Web · 我的电脑                                     |
| [DeskCoreMissing.dc.html](./DeskCoreMissing.dc.html)     | Desktop · 首次启动                                 |
| [DeskAddPhone.dc.html](./DeskAddPhone.dc.html)           | Desktop · 添加手机                                 |
| [DeskDevices.dc.html](./DeskDevices.dc.html)             | Desktop · 账号与设备                               |
| [DeskPalette.dc.html](./DeskPalette.dc.html)             | Desktop · ⌘K 命令面板                              |
| [DeskNewTerminal.dc.html](./DeskNewTerminal.dc.html)     | Desktop · 新建终端                                 |
| [DeskAppearance.dc.html](./DeskAppearance.dc.html)       | Desktop · 外观设置                                 |
| [DeskStatePanes.dc.html](./DeskStatePanes.dc.html)       | Desktop · 窗格异常                                 |
| [DeskStateCoreLost.dc.html](./DeskStateCoreLost.dc.html) | Desktop · 连不上 core                              |

### iOS

| 文件                                             | 画板                              |
| ------------------------------------------------ | --------------------------------- |
| [IOSInbox.dc.html](./IOSInbox.dc.html)           | iOS · Inbox                       |
| [IOSQuickReply.dc.html](./IOSQuickReply.dc.html) | iOS · 快速回复                    |
| [IOSLockScreen.dc.html](./IOSLockScreen.dc.html) | iOS · 锁屏通知与实时活动          |
| [IOSTerminal.dc.html](./IOSTerminal.dc.html)     | iOS · 终端（可交互：查看 / 输入） |
| [IOSChat.dc.html](./IOSChat.dc.html)             | iOS · 对话视图                    |
| [IOSPaneMap.dc.html](./IOSPaneMap.dc.html)       | iOS · 窗格地图                    |
| [IOSCompose.dc.html](./IOSCompose.dc.html)       | iOS · 长文本编辑                  |
| [IOSSpaces.dc.html](./IOSSpaces.dc.html)         | iOS · Spaces                      |
| [IOSSearch.dc.html](./IOSSearch.dc.html)         | iOS · 跳转搜索                    |
| [IOSSettings.dc.html](./IOSSettings.dc.html)     | iOS · 设置                        |
| [IOSPair.dc.html](./IOSPair.dc.html)             | iOS · 扫码登录                    |

### iOS 状态

| 文件                                                         | 画板         |
| ------------------------------------------------------------ | ------------ |
| [IOSStateEmpty.dc.html](./IOSStateEmpty.dc.html)             | 欢迎与登录   |
| [IOSStateNoMachine.dc.html](./IOSStateNoMachine.dc.html)     | 还没有电脑   |
| [IOSStateApproval.dc.html](./IOSStateApproval.dc.html)       | 等待批准     |
| [IOSStateReconnect.dc.html](./IOSStateReconnect.dc.html)     | 断线重连     |
| [IOSStateLostControl.dc.html](./IOSStateLostControl.dc.html) | 控制权被接走 |
| [IOSStateStale.dc.html](./IOSStateStale.dc.html)             | 过期提醒     |
| [IOSStateOffline.dc.html](./IOSStateOffline.dc.html)         | 机器离线     |

### iPad / Android

| 文件                                           | 画板            |
| ---------------------------------------------- | --------------- |
| [IPadSplit.dc.html](./IPadSplit.dc.html)       | iPad · 双栏     |
| [AndroidInbox.dc.html](./AndroidInbox.dc.html) | Android · Inbox |

## 尚未覆盖

- 桌面系统通知、Android 富通知、折叠屏、按键栏自定义页。
- 对话视图（ADR-0012）：iPad 和 Android 的对话视图、窗格地图的卡片缩略图、对话视图的生成中和出错状态、工具调用展开后的样子。Desktop / Web 画板已全部卡片化（2026-11-27）：Main 留作细线网格的对比稿，只剩 IPadSplit 等平板画板的窗格还没改成卡片，实现时按「窗格卡片」决策处理。
- 依赖尚未实现的能力：core 的 agent 状态上报（OSC 7501）、请求有效性与处理者（过期提醒用）、内置演示环境（「先看演示」用）。
