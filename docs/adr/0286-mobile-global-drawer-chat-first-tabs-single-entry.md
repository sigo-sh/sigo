---
status: proposed
date: 2026-11-13
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0286. 移动端全局抽屉：Chat 打头的四格 tab + 「我」进抽屉，每个功能只有一个入口

Date: 2026-11-13

## Status

Proposed（2026-11-13，大佬发起 `/grill-with-docs` 会话产出，口径「极致体验、不背历史设计与技术负担」）。§5、§6 已按两次 spike 结论修订（[`docs/spikes/mobile-drawer/FINDINGS.md`](../spikes/mobile-drawer/FINDINGS.md)，原型在 `prototype/mobile-drawer` 分支，含原生模块 `sigla-edge-pan`）。§5 的形态已于 2026-11-14 定稿为**变体 A 去视差**（层序对齐 ChatGPT / Claude / X）。转 Accepted 前还差真机两项：

- 真机复验：ProMotion 120fps、真 VoiceOver、浅色主题下的玻璃效果；覆盖层上慢拖返回与拖一半取消；
- 大佬亲手判断手感：spring 的 stiffness、自定义 edge-start pan 与系统 `UIScreenEdgePan` 对比（含 began 前约 10pt 主屏不动的一段），以及左 20pt 内起手竖滚有没有粘滞感。

修订：

- [ADR-0023](./0023-mobile-global-nav-hamburger-sheet.md)：它管的是 **web 移动浏览器**的汉堡 Sheet，本文不推翻。原生壳从此也有全局抽屉，但形态和内容以本文为准。两者的信息架构（§3 的分组与顺序）以后要对齐。
- [ADR-0157](./0157-mobile-bottom-nav-system-native-tabs-liquid-glass.md)：tab bar 仍由系统 NativeTabs 渲染，不变。本文只改 **tab 拓扑**（§1），以及「tab bar 随主屏一起平移」这一新约束（§5）。
- [ADR-0036](./0036-mobile-routing-expo-router-tabs-and-store-driven-active-market.md)：文件路由和 root-Stack 覆盖层机制不变。抽屉条目推出的页面仍然是 root-Stack 覆盖层。

## Context

Sigla 的定位是聊天为主入口、交易终端为底座（ADR-0232）。原生壳目前的问题：

- 底部 tab 位有限（Android 上限 5 格，系统 bar 不能自绘），装不下长尾功能。
- 「我是谁、用哪个账户」没有一个固定的位置。账户切换、扫码、通知、设置四个入口挤在 Account tab 顶栏，其他 tab 的顶部什么都没有。
- 一批功能基本找不到：推荐奖励在 App 内没有任何入口，只能走 join 深链；探索（金库、交易员）移出 tab bar 后入口零散；策略只在 Bot 首页有一行。

参照 X、ChatGPT、微信、Grok 的移动端形态。关键的领域事实是：**一个 bot 恒一条线程，没有「新对话」**（`contexts/bot/CONTEXT.md` 线程词条）。用户名下有多个 bot，外加私信和群聊，这是「多个联系人」的模型，不是 ChatGPT 那种「一个助手、很多话题」的模型。

## Decision

### 1. 底部四格，Chat 打头

tab 为 **Chat · Trade · Account · Search**，Chat 是第一格，也是默认打开的页面。Prediction 继续用常量隐藏（`HIDDEN_TABS`），不变。

拒绝的方案：ChatGPT 式去掉 tab bar、交易页进抽屉。理由是交易要多一步，而交易者在下单、看盘、问 Bot 之间高频来回切换。两根支柱都必须一步可达。

### 2. Chat tab 是会话列表

Chat tab 的根页是 `conversation-store` 定义的**会话**列表：bot 线程、私信、群聊合在一起，排序和未读样式沿用现有做法。点一行推出会话页（root-Stack 覆盖层）。会话页里没有抽屉，只能返回。

顶栏：左边是用户头像，点它打开抽屉；中间是标题「Chats」；右边是 **＋**，菜单项为新建 bot、浏览模板、发私信、建群、扫一扫。扫一扫放在 ＋ 里，沿用微信的心智（主要用途是扫码登录 web 或桌面端）。

拒绝的方案：会话列表搬进抽屉，Chat tab 只显示单个会话。理由是线程本身就是各 bot 的收件记录，用户打开 App 首先要扫一遍「哪个 bot 说了什么」。抽屉宽度放不下预览，而且要多一步。

### 3. 抽屉放「我」和长尾功能，不放主流程

从上到下：

1. **身份区**：头像、名字、@username，下面是 **账户 ▾**。点它在抽屉里原地展开账户列表，选中即切换，抽屉不关闭，切换成功时给一次 `selection` 触感。列表最后一行是「管理账户」，推出 accounts 页。
   - **2026-11-19 修订（点头像原本落在个人资料设置页，与「看自己交易长什么样」的预期不符，对齐 X / ChatGPT 抽屉头像进主页）**：身份区整块与主区「个人资料」行都进**本人交易员页**（同一张「我」页）。落点在抽屉里按资料直接算出、直接 push 最终页：不经中转路由，因为 `<Redirect>` 是 replace，native-stack 会再播一次 push，抽屉在第一次 push 后的定时归位会落进第二段转场被看见。按本人资料分流、不依赖「公开交易表现」反查：个人资料能力可用且已设 username → `/users/<myId>`（ADR-0247 本人模式）；其余（未设名、mainnet / Android 能力关着）→ 自己地址的交易员页（ADR-0251）本人形态。本人形态以「页面地址 = 当前账户地址」判定，从哪个入口进来都一样：不出问 Bot / 收藏 / Not on Sigla，未设名且能力可用时给「Set up username」；以本人身份进入后切账户即退出该页。资料编辑从页内进，抽屉不再直达设置页。长按复制地址不变。
   - **2026-11-19 第二次修订（大佬真机看过，原地展开多一层、列表挤占主区，对齐 Phantom 抽屉）**：账户 ▾ 改为「当前账户头像 + 名字 ›」一行，点击直接推出 accounts 页，切换与管理都在那边完成；抽屉内不再原地展开、不在抽屉里切换。上文「原地展开 / 选中即切换 / 抽屉不关 / selection 触感 / 末行管理账户」作废；本机 Chase 确认闸本来就在 accounts 页，不受影响。设计稿 `mobile-drawer` 的账户展开态待同步。
  - **2026-11-20 第三次修订（大佬对照 X 抽屉，嫌「Account 1 / Account 1 ›」重复、切账户要点 3 下还要过一次整页转场；随后又指出 sheet 与全屏 Accounts 页功能重叠，合一）**：切换与管理收进**一只账户 sheet**（`screens/account/accounts/AccountsSheet`），全屏 Accounts 页与 `/accounts` 路由删除。身份区第二行改为 @username，未设名时显示短地址；删掉「当前账户 ›」行。右上角只放 ⋯，弹账户 sheet。曾试过 X 式「最近用过的另一个账户」快切头像，大佬否掉：没有文字提示、误触即换账户（仓位 / 挂单跟着换），交易 App 里风险大于省下的一次点按，也和 X 太像。sheet：平铺账户（来源标签、当前打勾），点行在 sheet 关闭完成后切换，行尾 ⋮ 进账户详情页（改名 / 导出 / 隐藏 / 删除），底部 Add account；可见账户多于 6 个才出搜索框并升 large 档。切换成功抽屉不关、给一次 selection 触感，身份区原位换成新账户。前置闸（在途写动作 / 本机 Chase 确认）归 `useAccountSwitchRequest`，Chase 确认 sheet 在账户 sheet 离场后才呈现。原来推 `/accounts` 的入口（Settings 身份卡、本人页顶栏账户名、资料页「切换账户」）都就地弹同一只 sheet；添加账户流程完成改为 `dismissAll` 回栈底（以新账户回到主页）；Bot 卡的 `account` 设置落点改为 Settings 根页。第二次修订否掉的是「原地展开挤占主区」，sheet 不占主区，不冲突。主区 Profile 行保留（与 X 一致）。设计稿 `mobile-drawer` 待同步。
  - **2026-11-20 第四次修订（切完 drawer 仍停在原地，确认感弱）**：账户 sheet 切换成功后，sheet 与 Chase 确认都已离场，再关抽屉，`dismissTo` 到 Chats 根（`/(tabs)/bot`），清掉盖在 tab 上的栈。selection 触感保留。本人页、交易员本人态等「切账户即离开」在这条路径上不再 `router.back()`，免得回首页之后再弹一层。深链自动切、账户详情「切换到此账户」不走这条落点。添加账户完成仍是 `dismissAll` 回栈底。第三次修订里「切换成功抽屉不关、身份区原位换成新账户」作废。
2. **待签名请求横幅**：只在有待签名请求时出现（例如「2 个待签名请求 ›」），点了进 sign-requests。
3. **主区**：个人资料 · 策略 · 探索 · 交易历史 · 通知（带数字） · 推荐奖励。
4. **底部固定**：设置 · 帮助与支持。

Routine 跟着具体 bot 走，不放全局入口。下单、持仓、入金、行情一律不进抽屉。

### 4. 每个功能只有一个入口

抽屉上线时，现有的重复入口一并删除：

- Account tab 顶栏的 `AccountSwitchChip`、扫码、铃铛、齿轮全部移走（账户、通知、设置进抽屉，扫码进 ＋）。
- Chats / Account / Search 三个根页左上角放用户头像，作为抽屉的触发器。用头像而不用 ☰，是因为在多账户产品里，头像还能告诉用户当前是哪个账户。
- Trade 根页**不放**头像（2026-11-13 裁决）：交易页的空间留给 Perps / Spot / Outcome 子 tab，抽屉在 Trade 上靠左缘手势打开。头像红点在 Trade 上因而不可见，这一点已接受。
- Account 与 Search 根页同样**不放**头像（2026-11-19 修订）：头像触发器只留在 Chats 首页一处。Account tab 本身就代表「我」，再放当前账户头像与之重叠；顶栏照 Trade 形状，只留 Portfolio / Perps / Assets 子 tab 贴安全区。Search 不再用大标题，搜索激活时系统收起整条导航栏，结果直接贴状态栏（同 Telegram 搜索）。两页的抽屉都靠左缘手势打开，红点在两页上不可见，已接受。

例外：**页面内的场景化入口保留**，例如交易页侧栏的历史、登录设备页的扫码。

角标分两条线，互不重复计数：会话未读只显示在 Chat tab 角标和列表行上；头像上的红点只代表未读通知和待签名请求。

### 5. 形态与动效

- 抽屉宽度为屏宽减 72pt，主屏右侧露出约 72pt。
- **抽屉垫在底下、全程不动；主屏连同 tab bar 整块平移，不缩放**（spike 变体 A，2026-11-14 去掉抽屉视差后定稿）。开合只有主屏这一层在动。
  - 层序：页面是上面那张卡，抽屉是它底下的底座。ChatGPT / Claude / X 的侧栏同构（它们的页面卡带圆角、ChatGPT 还带一圈左侧阴影，签的就是这个层序）；「抽屉盖在页面之上」是 Material drawer 的心智，用在这里会让收起时看起来像抽屉自己在滑。阴影暂不做（小幅打磨项，先在真机看圆角 + 遮罩的层次够不够）。
  - 抽屉视差（原 `−30% → 0`）删除：底座也跟着位移，收起时两页一起动，观感上是两套动画打架。保持底座静止，滑回的只有页面。
  - 「平移 + 缩到 0.9」（变体 B）否决：会把玻璃 bar 一起缩小，单帧掉帧尖刺更多，缩放过程中文字有发虚风险。
  - 「抽屉盖上来、主屏不动」（变体 C）不采用：它不是这三家的形态，且抽屉覆盖会挡住 tab bar。
- 主屏四角圆角跟随设备屏幕圆角。系统没有公开 API，所以按机型表取值，未知机型回落到一个保守值；不用私有的 `_displayCornerRadius`。
- 暗色遮罩放在平移层**里面**，跟主屏一起移动，透明度 0 → 40%——压暗的是退到后面的页面卡，抽屉本身保持明亮。HUD 这类全局浮层放在平移层外面。
- **2026-11-19 修订（真机看过，圆角 + 黑遮罩的层次不够，对齐 X / ChatGPT）**：
  - 遮罩色改为主题 `background`，透明度 0 → 50%：light 下是一层白雾把页面卡冲淡，dark 下仍是压暗。不再用 40% 黑——它在白页面上压出的是一层脏灰。
  - 阴影改为要做：页面卡左缘一圈柔影（黑、半径 24、满开不透明度 0.12、无偏移），随开合进度淡入；只做 iOS，dark 下基本不可见，已接受。卡拆成两层：外层平移 + 投影，内层圆角裁切，免得阴影被裁掉。
  - 抽屉底座从 `card`（浅灰）改为 `background`（纯白），与卡之间的分隔交给阴影与白雾。
  - 「减少动态效果」的淡入淡出分支用同一种遮罩色与透明度。
  - 改动后 §6 第 7 条的性能闸须在 ProMotion 真机重跑（阴影随整卡平移，多一份 GPU 合成）。
- 动画用临界阻尼 spring，即 `damping = 2√(stiffness·mass)`，加 `overshootClamping: true`，**不过冲**（`coding-standards` 的 `animation.md`）。stiffness 以真机手感为准，原型取 400。
- 拉过全开位置后，位移按 0.2 系数衰减，最多到 108%。
- 开启「减少动态效果」时改成 200ms 淡入淡出（此时抽屉临时叠到最上层，位移全部关掉）。

### 6. 手势与行为

1. **打开**：点头像，或在 tab 根页从左边缘 20pt 内右滑。
   - 边缘手势用**原生识别器**，挂在包住 tab 容器的原生宿主 view 上（新 Expo 模块 `modules/sigla-drawer-edge`，JS 门放 `ui/infra/`，单门）：
     - 识别器用自定义 `UIPanGestureRecognizer` 子类：起点在左缘 20pt 内、且以横向右移为主才成立。宽度精确，模拟器上能自动化回归。系统 `UIScreenEdgePanGestureRecognizer` 只作真机手感对照的备选（模拟器注入不了真边缘触摸，没法回归）。
     - 宿主当识别器的 delegate，用 `shouldBeRequiredToFailBy` 判断「对方 pan 的 view 是不是我的后代」，是就让它等边缘识别器失败。pager-view、ScrollView / FlashList、RNGH 都覆盖，动态挂载的列表自动生效，不遍历子树。
     - 手势成立时取消 RN 进行中的触摸，左缘按下的 Pressable 不会误触发。
     - 进度经 Fabric 事件交给 Reanimated `useEvent`，在 UI 线程跟手，和松手判定、spring 共用一套代码。RNGH 不能复用：它没有 edge 手势，external 关系也接不到 pager-view。
   - 禁止两种接法：
     - 在 RN 祖先上挂 RNGH Pan 加 `hitSlop`。实测在 pager-view 上完全打不开抽屉，因为 pager 的原生识别器不在 RNGH 手势树里（ADR-0144）。
     - RN 透明边缘条。它会吞掉左 20pt 内起手的竖滚和点击。
   - Android：手势导航下以点头像为主；边缘右滑只在 `setSystemGestureExclusionRects` 排除带内生效（宽 20dp，每边上限据 2019 年官方文章为 200dp，待实测），由宿主 ViewGroup 在 `onInterceptTouchEvent` 里先拦截横向手势；三键导航下整条左缘可用。进度桥接与 iOS 相同。
2. **二级页不能打开抽屉**，这一点由结构天然保证：抽屉挂在 tab 容器内，二级页都是 root-Stack 覆盖层，盖住抽屉后，边缘滑动就是系统返回。不需要另外判断「当前是不是 tab 根页」。
3. **关闭**：在抽屉上左拖、拖主屏露出的部分，或点一下主屏。冷启动、回到前台时自动关闭。抽屉打开时，tab bar 被推开或被遮罩盖住，用户点不到；所以「切换 tab 时自动关闭」只对程序化切换（深链、点开通知）生效。
4. **物理**：全程跟手，动画进行中可以打断。松手时速度超过 500pt/s 按速度方向，否则看位置是否过半。
5. **点抽屉条目**：目标页直接推上来；**抽屉不演收回**——它保持展开态当背景，宿主等 push 转场走完（约 400ms）、屏幕已被新页盖住之后，才在背后把它瞬时归位。在推页同一拍归位会让转场第一帧看到主页面从展开态跳回正常态（闪一下），所以归位必须晚于转场。目标页仍是 root-Stack 覆盖层（推入、盖住 tab bar、带返回），不是替换 tab 根页：X / Facebook / LinkedIn 的抽屉条目同样走 push。返回时回到 tab 根页，抽屉保持关闭（原型已验证）。
6. **无障碍**：主屏设 `accessibilityElementsHidden`（实测对原生 tab bar 的子树也有效），抽屉设 `accessibilityViewIsModal`，并接上 `onAccessibilityEscape` 关闭。**a11y 状态在松手判出目标位置时就切换，不等动画落定**。Android 上，返回键先关抽屉：抽屉打开时注册一个启用状态的 `OnBackPressedCallback`，关闭时停用。
7. **性能闸**：手势和动画全部在 UI 线程运行。验收口径与原型的 `[drawer-perf]` 相同（UI 线程帧间隔统计）：
   - ProMotion 真机平均 ≥ 115fps，普通机型 ≥ 58fps；
   - JS 线程压到个位数 fps 时，以上数字不下降。

   模拟器只能证明帧率和 JS 负载无关，证明不了 120fps。

### 7. 未登录

抽屉照样能打开。身份区换成「登录 / 创建账户」，主区只保留探索，底部保留设置。Chat tab 显示模板的示例线程（现有能力）。

### 8. 范围

本次只做原生 mobile。web 和桌面不做抽屉；以后按本文 §3 的分组与顺序做常驻侧栏。届时再把条目定义抽到两壳共享的单一来源，现在不提前抽包。

## Consequences

- 2026-11-13 的 spike 在 iOS 26.5 模拟器上得出以下结论：
  - 通过：玻璃效果、和 JS 负载无关的 60fps、a11y 树隔离。
  - 待真机验证：120fps、真 VoiceOver、浅色玻璃。
  - 需要改方案：左边缘手势要换原生识别器。
- 同日第二次 spike 验证了原生识别器（模拟器）：左缘右滑开抽屉 6/6；同一区域竖滚、点击、行左滑照常；动态挂载的页自动覆盖；覆盖层上的系统返回不受影响；JS 压到 1fps 时 0 掉帧，松手判定 14/14 符合。Android 只做了调研。
- 新增 Expo 原生模块 `modules/sigla-drawer-edge`（照 `modules/sigla-content-scroll` 的结构）。不引入第三方依赖，不触发 ADR-0126 准入。Android 端（Kotlin 宿主 ViewGroup）要实测两点：和 RNGH 根 view 谁先拦截，以及和 ViewPager2 `requestDisallowInterceptTouchEvent` 的时序。
- 需要出设计稿：Chat 顶栏、抽屉（含账户展开态、待签名横幅、未登录态）、＋ 菜单、清空后的 Account 顶栏，深浅两套。照稿实现按 ADR-0190 / 0191 钉稿。
- 深链 `/referrals`、`/explore`、`/strategies` 等路由不变，只是多了正式入口。
- 界面术语（抽屉、Chats、＋ 菜单）属于壳层，不进任何 `CONTEXT.md`。
