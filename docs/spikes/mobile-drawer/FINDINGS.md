# 移动端全局抽屉可行性 spike（ADR-0286 §5 §6）

> 日期：2026-11-13 · 分支：`prototype/mobile-drawer`（基于 origin/develop `0c5739628`，不合 develop）
> 原型代码：`apps/mobile/src/screens/navigation/drawer-prototype/`（`DrawerPrototype.tsx` / `FpsHud.tsx` / `drawerPrototypeStore.ts`），挂在 `TabsLayout` 外层包住 `NativeTabs`。
> 设备：iOS Simulator iPhone 17 Pro Max（udid `BADBBE35…`，iOS 26.5），Xcode 27.1 编的本检出 dev 壳，metro :8153。
> 证据目录 `E` = `docs/spikes/mobile-drawer/evidence/`。PNG / TXT 已提交；**mp4 与抽帧目录体积大（约 70MB）未提交**，只留在本 worktree 本地同一路径下。

> 2026-11-14 起本文档随 SIGLA-2357 一并进入 develop：§1–§3 与「原生边缘识别器」两轮 iOS spike 的取证文件仍在 `prototype/mobile-drawer` 分支（原型不合入）；Android 实测见 §4，证据在 `docs/spikes/mobile-drawer/evidence/android-2357/`。

## 结论一览

| # | 问题 | 结论 |
|---|---|---|
| 1 | Liquid Glass tab bar 随主屏平移会不会破 / 闪 | **通过**（模拟器、深色）。A/B/C 三种变体下玻璃都完整，没有闪烁、变色块或采样错位 |
| 2 | 左边缘 20pt 手势能否和 Account `SwipePager`、Trade `SwipeTabs` 分开 | **部分通过**。用「20pt 透明条」接法可以分开，代价是左边 20pt 内起手的竖滚和点击被吞；把 RNGH Pan 挂在主屏容器上加 `hitSlop` 的接法，在 pager 上**完全打不开抽屉**，不可用 |
| 3 | Trade 行情推送 + JS 线程占满时的拖动帧率 | **模拟器 60Hz 下通过**：JS 压到 2–6fps 时三变体 UI 线程仍是 avg 60fps，和不压没有区别。**120fps 只能上 ProMotion 真机验**，模拟器给不出这个数 |
| 4 | VoiceOver 焦点能否锁在抽屉内 | **a11y 树层面通过**：打开后主屏和系统 tab bar 的按钮全部从树里消失，只剩抽屉。真 VoiceOver 和 escape 手势要真机补验 |

**推荐 A**（与 ADR 现文一致）。B 否决，C 作为备选。理由见文末。

---

## 1. Liquid Glass tab bar 随主屏平移

做法：主屏是一个 `Animated.View`，里面放整个 `NativeTabs`（`UITabBarController`）。改的是 `transform: translateX`，B 变体再加 `scale`，另外加 `borderRadius` 和 `overflow: hidden`。玻璃 bar 是系统画的，原型没有动它。

| 变体 | 录像（本地） | 拖到一半的截图 | tab bar 抽帧（2fps） |
|---|---|---|---|
| A 平移 | `E/1-glass-A-drag1.mp4`（Chats）· `E/1-glass-A-trade-dark.mp4`（Trade） | `E/1-glass-A-drag1-mid.png` · `E/1-glass-A-trade-dark-mid.png` | `E/frames-A1/tabbar-sheet.png` · `E/frames-A-trade/tabbar-sheet.png` |
| B 平移 + 缩到 0.9 | `E/1-glass-B-trade-dark.mp4` | `E/1-glass-B-trade-dark-mid.png` | `E/frames-B/tabbar-sheet.png` |
| C 抽屉盖上来 | `E/1-glass-C-trade-dark.mp4` | `E/1-glass-C-trade-dark-mid.png` | `E/frames-C/tabbar-sheet.png` |

观察（逐帧看了抽帧拼图，关键帧我自己也复看过）：

- **A**：胶囊 bar 和独立的搜索圆钮跟着主屏整体平移，始终是半透明玻璃，没有变成实心块。玻璃里透出的模糊内容（背后持仓行的数字）和背后实际内容对得上，选中 pill 稳定。搜索圆钮会跟着被推出屏幕右缘。主屏左缘的圆角把 bar 左端裁得很干净，没有撕裂。
- **B**：bar 跟着一起缩小。半程静帧里文字和图标没有明显发虚，但这只是静帧，**缩放动画过程中会不会发虚没有排除**。这正是 ADR §5 不要缩放的理由。
- **C**：主屏不动，玻璃完全不受影响。抽屉从左边盖上来，把「Chats」格干净地裁掉。
- 遮罩在平移层里面，跟着主屏一起移动，符合 ADR「主屏盖一层暗色遮罩」的写法。

缺口：

- 本 App 只有深色（`simctl ui appearance light` 对它没有作用，`E/1-glass-A-trade-light-mid.png` 仍是深色），**浅色下的玻璃没测**。要在 App 内 Preferences → Theme 切浅色再看一次。
- 模拟器的玻璃渲染和真机有差别（SIGLA-1891 记过 iOS 26.5 玻璃件的渲染噪声）。结论要在真机上复看一遍，这件事交给大佬亲手判断手感的时候顺带做。
- 圆角用的是常数 55pt（`DEVICE_CORNER`），实测截图里看着约 35pt。生产代码要按机型取真实屏幕圆角，见 §5 修改建议。

## 2. 左边缘手势 vs 页内横滑

原型里两种接法，都可以在 HUD 的 `edge` 按钮上切换：

- **strip**：在主屏之上叠一条宽 20pt、透明的 `View`，挂 RNGH Pan。触摸在 hit-test 阶段就落在这条上，下面的 pager 收不到。
- **hitSlop**：RNGH Pan 挂在主屏容器上，用 `hitSlop({ left: 0, width: 20 })` 限定只认左 20pt 内起手。

Account 页三页 `SwipePager`，变体 A，拖动的 y=300。拼图：`E/3-acct-strip-sheet.png`、`E/3-acct-hitslop-sheet.png`，单张截图是 `E/3-acct-{strip,hitslop}-t1…t7-*.png`。

| 场景 | strip | hitSlop |
|---|---|---|
| (a) x=8 右滑，1200ms，pager 在第 1 页 | 抽屉打开，pager 不动 | **什么都没发生** |
| (a') 同上，300ms 快滑 | 抽屉打开 | **什么都没发生** |
| x=40 右滑，第 1 页 | 无反应（已经是第 1 页），抽屉不动 | 同左 |
| (b) x=300 左滑 | pager 翻到第 2 页，抽屉不动 | 同左 |
| (c) pager 在第 2 页，x=8 右滑 | **抽屉赢**，pager 留在第 2 页 | 无反应，pager 也没回第 1 页 |
| pager 在第 2 页，x=60 右滑 | 回到第 1 页，抽屉不动 | pager 没动（疑似把 pager 手势也打坏了，未复跑确认） |
| Chats 页（没有 pager），x=8 右滑 | 打开 | 打开（`E/3-chats-hitslop-sheet.png`）；x=20 时不开 |

strip 的代价，在 Trade 页实测：

- **左 20pt 内起手的竖滚被吞**：x=8 起手往上拖，页面不滚（`E/2-trade-vertical-from-edge8-strip.png`）；对照组 x=100 起手正常滚动（`E/2-trade-vertical-from-x100-control.png`）。
- **左 20pt 内的点击疑似被吞**：x=17 点「Hide other markets」勾选框没有反应，x=22 和 x=30 有反应（`E/2-trade-tap-x17-crop.png`）。勾选框自己的热区可能从 x≈17 才开始，所以这条证据偏弱。
- 有一次 strip 模式的首拖没有打开抽屉（`E/2-acct-strip-sheet.png`），之后的所有 strip 拖动都能打开。记为偶发，没有复现。

原因：

- hitSlop 失败，是因为 pager-view 的原生 `UIScrollView`/SwiftUI 横滑识别器不在 RNGH 手势树里（ADR-0144）。它在左缘起手时先识别成功，祖先上的 RNGH Pan 被取消，RNGH 这边没法声明谁让谁。
- strip 能成功，是因为它在 hit-test 层把触摸整个截走了。代价同样来自这一点：截走的不只是横滑，竖滚和点击也一起截走。

可行的修法（未实现，下一步要做的 spike）：

- **原生屏幕边缘识别器**：在 tab 容器所在的原生 view 上挂 `UIScreenEdgePanGestureRecognizer`（`edges = .left`），再让 pager / 列表的 `panGestureRecognizer.require(toFail: edgePan)`。这是 UIKit 处理系统返回手势和滚动视图共存的标准做法。好处是边缘只认横向右滑，竖滚和点击都放行。代价是新开一个 Expo 原生模块（参考 `modules/sigla-content-scroll` 的写法），把识别器的进度通过 Reanimated 共享值交给 UI 线程。需要单独 spike 一次，确认它和 RNGH 的 UI 线程驱动能不能接上。
- 退而求其次：保留 strip，但只在识别到横向位移时才截走触摸。这在 RN 层做不到，因为 hit-test 早于手势判定，所以本质上还是要靠原生方案。

## 3. 帧率

方法：

- `useFrameCallback` 在 UI 线程统计每一次「拖动 → 松手 → spring 落定」窗口内的帧数、最长单帧间隔、掉帧数（间隔大于 1.5 倍刷新间隔），落定时打一行 `console.log("[drawer-perf] {json}")`。
- JS 线程 fps 用 rAF 计数，同一行里的 `jsFps` 字段记录。
- JS 压测档 `heavy` 是每 405ms 忙等 400ms。

第二轮数据（权威数据，Trade 页行情推送中，模拟器 refreshHz=60）。原始日志 `E/round2/perf-raw.txt`，heavy 开始前的 HUD 截图 `E/round2/hud-{A,B,C}-heavy.png`：

| 变体 | JS | 动作 | avgFps（均/最小） | worstFps 最小 | dropped/frames | jsFps |
|---|---|---|---|---|---|---|
| A | off | 边缘拖开 ×3 | 60/60 | 37 | 2/273 | 50–60 |
| A | heavy | 边缘拖开 ×3 | 60/60 | 37 | 2/273 | **2–5** |
| A | heavy | 点主屏关 ×3 | 66/66* | 60 | 0/129 | 2 |
| B | off | 边缘拖开 ×3 | 60/60 | 35 | 3/273 | 50–60 |
| B | heavy | 边缘拖开 ×3 | 60/60 | 34 | 2/273 | **2–5** |
| B | heavy | 点主屏关 ×3 | 66/65* | 30 | 1/129 | 2–6 |
| C | off | 边缘拖开 ×3 | 60/60 | 37 | 3/273 | 56–60 |
| C | heavy | 边缘拖开 ×3 | 60/60 | 36 | 2/273 | **2** |
| C | heavy | hud-open / 关 ×2 | 60 / 68* | 60 | 0/164 | 2 |

\* 关闭窗口约 650ms，统计时窗口起点取的是上一帧的时间戳，所以平均值会偏高超过 60。这是统计口径的误差，不是真的超过 60fps。完整的 24 行见子 agent 交回的原表，结论相同。

读表：

- **JS 被占满（2–6fps）时，三变体拖动和动画的 UI 线程帧率和不压时没有区别**。手势和动画都在 UI 线程上跑，这一点成立。
- 每组 2–3 次的 worstFps 在 34–37 左右，off 和 heavy 对称出现，多半落在拖拽起手那一帧，和 JS 负载无关。B 在第一轮出现过单帧 8 / 13fps（`E/perf-raw.txt`），第二轮最差是 30。缩放让单帧尖刺更多，这是不选 B 的理由之一，但证据不算强。
- 跟手性：heavy 下 A、B 各录一段慢拖（`E/round2/heavy-{A,B}.mp4`，抽帧 `E/round2/frames-heavy-{A,B}.png`；第一轮 C 的录像是 `E/3-heavy-C-drag.mp4`）。主屏逐帧匀速跟着手指，没有停顿、回弹或跳帧（抽帧只有 4.5fps，细微抖动没有排除）。
- 第一轮的 heavy 档只把 JS 压到 17fps（忙等 100ms），不算占满，已改成 400ms 重测。第一轮数据（`E/perf-raw.txt`）的 `refreshHz=80` 是最小帧间隔估算的 bug，已改成 120/60 两档归一。

缺口：**模拟器跑在 60Hz，ADR 的「ProMotion 120fps」这一条没有被验证**。真机上要看两件事：

1. 拖动时 UI 线程能不能稳定 120fps：HUD 绿条满格，`[drawer-perf]` 的 `refreshHz` 是 120。
2. `useFrameCallback` 本身会不会把显示链路锁在某个帧率上。

## 4. VoiceOver 焦点锁

做法：

- 主屏容器在抽屉打开时设置 `accessibilityElementsHidden` 和 `importantForAccessibility="no-hide-descendants"`。
- 抽屉面板设置 `accessibilityViewIsModal`，并接上 `onAccessibilityEscape={close}`。
- 这些状态在 spring 落定时由 JS 同步一次。

证据：`E/4-a11y-{A,B,C}-{closed,open}.txt` 和 `E/4-a11y-{A,B,C}-open.png`。

- 关闭时，树里有主屏、`bot-screen`、系统 `tab-bar` 和 Chats / Trade / Account / Search 四个按钮、边缘条和 HUD。
- 打开时（三变体都一样），树缩到 13 个节点，只剩抽屉：标题、5 个占位行、A/B/C、Hide FPS HUD。**`UITabBarController` 的按钮也从树里消失了**，说明 RN 的 `accessibilityElementsHidden` 对原生 tab 子树生效。

缺口：

- 这些证据来自 XCTest 的 a11y 树，不是真 VoiceOver。模拟器上没法开 VoiceOver。真机上要补验三件事：焦点不会被右滑划到主屏、escape 双指 Z 手势能关闭抽屉、打开时朗读焦点落在抽屉第一项。
- 打开过程中（spring 还没落定）a11y 状态仍是关闭态，读屏用户在这几百毫秒里还能碰到主屏。生产代码应该在目标确定时（`onEnd` 判出 target）就切换，而不是等落定。

## 其他行为

- **点抽屉条目**：开抽屉 → 点 Referrals，页面推上来（`E/5-row-referrals-pushed.png`）；返回后回到 Chats 根页，抽屉已关（`E/5-row-referrals-back.png`）。符合 §6。
- **二级页不能开抽屉**：不用额外处理。抽屉挂在 `TabsLayout` 里，二级页都是 root-Stack 覆盖层（tab 内的 Stack 只放根屏），覆盖层盖住抽屉以后，边缘手势就是系统返回。
- **抽屉开着时切 tab**：A 下整条 tab bar 被推出屏幕，点不到 tab；C 下露出半个搜索钮，点它只会关闭抽屉（遮罩在上面），不会切 tab（`E/5-tabswitch-C-*.png`）。tab 切换只会发生在抽屉关着的时候，§6 写的「切换 tab 时自动关闭」在交互上碰不到，只对程序化切换（深链 / 通知点开）有意义。原型已经在 `tabPress` 和回到前台时都调了关闭。
- **spring 手感**：`stiffness 400 / damping 40 / mass 1`，阻尼比 = 1（临界阻尼），外加 `overshootClamping`，不过冲。点主屏关闭的落定窗口约 650ms，其中后半段是亚像素收尾。手感要大佬亲手判断：觉得拖沓就把 stiffness 提到 500–600，并相应设 `damping = 2√k`。
- 取证时子 agent 误触过一次 Chats 里的某个对话（坐标点偏了），只是进入对话页，没有发送任何内容，也没有签名或下单。

## 推荐：A

- **A（平移不缩放）**：玻璃完整，帧率达标，文字不发虚，主屏露出的 72pt 能自然地接住「点 / 拖主屏关闭」。和 ADR §5 现文一致。
- **B（平移 + 缩放）**：否决。玻璃 bar 被一起缩小；单帧尖刺比 A/C 多（第一轮出现过 8 / 13fps）；缩放过程中文字发虚的风险没有排除。没有任何收益能抵这些成本。
- **C（覆盖，主屏不动）**：备选。玻璃风险最低，因为 `UITabBarController` 完全不动。但它少了「主屏被推开」的空间感：右侧露出的主屏只是被压暗，没有位移。如果真机上 A 的玻璃出问题，C 是零代价的退路，两者手势和 a11y 的代码完全一样。

手势接法：**不能用 hitSlop**。strip 能用，但会吞左 20pt。「极致体验」的目标要靠原生 `UIScreenEdgePanGestureRecognizer`，需要再开一个小 spike。在它落地之前，strip 可以作为过渡。

## ADR-0286 §5 §6 的修改建议

§5 形态与动效：

1. 「主屏四角圆角跟随设备屏幕圆角」要补实现口径：系统没有公开读取屏幕圆角的 API，按机型表取值（不用私有 `_displayCornerRadius`），未知机型回落到一个保守值。原型里写死的 55pt 偏大。
2. spring 写死参数口径：临界阻尼（`damping = 2√(stiffness·mass)`）+ `overshootClamping: true`。stiffness 最终值等真机手感定（原型用 400）。
3. 橡皮筋阻尼补一个数：超过全开后位移按 0.2 系数衰减，最多到 108%。
4. 明确「遮罩在平移层里面」，HUD 一类全局浮层在平移层外面。

§6 手势与行为：

1. **左边缘 20pt 打开，实现须用原生 `UIScreenEdgePanGestureRecognizer`**，让页内滚动视图的 pan `require(toFail:)` 它。明确禁止两种做法：RN 祖先上的 RNGH Pan 加 `hitSlop`（实测在 pager-view 上完全失效），以及长期使用 RN 透明边缘条（会吞左 20pt 的竖滚和点击）。原生方案落地前，边缘条是可以接受的过渡。Android 另议（原型没测）。
2. 「二级页不能打开抽屉」改为说明它由结构天然保证：抽屉挂在 tab 容器内，二级页是 root-Stack 覆盖层。不需要额外判断「是否 tab 根页」。
3. 「切换 tab 时自动关闭」补一句：抽屉打开时 tab bar 被推开或被遮罩盖住，用户点不到，这条只对程序化切换生效。
4. 无障碍：主屏 `accessibilityElementsHidden`（实测对原生 tab bar 子树有效）+ 抽屉 `accessibilityViewIsModal`；**a11y 状态在松手判出目标时就切换，不等动画落定**。真 VoiceOver 要真机验。
5. 性能闸改成可执行的验收口径：用 `[drawer-perf]` 同口径（UI 线程帧间隔统计）在 ProMotion 真机上 avg ≥ 115fps，并且 JS 压到个位数 fps 时不下降。模拟器只能证明「和 JS 负载无关」，证明不了 120。

Consequences 第一条 spike 的四件事：1 / 3 / 4 在模拟器层面成立，真机待补（120fps、真 VoiceOver、浅色玻璃）；2 的结论是要换原生边缘识别器，需要新开一个 spike。

## 怎么装机切变体（给大佬亲手判断手感）

模拟器（在本 worktree 根目录）：

```bash
export DEVELOPER_DIR=/Applications/Xcode-27.1.0.app/Contents/Developer   # 本机 xcode-select 指向 CLT 时需要
node scripts/dev-slot.mjs ios start --ticket drawer-spike --udid <空闲模拟器 udid>
# 本 worktree 的 ios/ 已 prebuild 并编好（含 sigla-approval-key 原生模块），无需 --build
```

真机：`pnpm -C apps/mobile ios:device`（见 `run-mobile` skill「真机调试」节）。ProMotion 的 120fps 和真玻璃只有真机能看。

App 内操作：

- **打开抽屉**：在 Chats / Trade / Account 任一 tab 根页，从屏幕最左缘往右滑；或者点右上 HUD 的「☰ open」。
- **切变体**：抽屉里 Variant 行的 A / B / C；或者点 HUD 的「var X」按钮循环切换。切完立即生效，不用重启。
- **关闭**：点 / 拖主屏露出的部分，在抽屉上左拖，或者切 tab。
- **HUD**：第一行是 UI 线程 / JS 线程 fps，绿条是 UI 线程实时 fps（JS 卡死也照常动）；`last …` 行是上一次开合窗口的统计。`edge` 按钮切边缘接法（strip / hitSlop），`JS` 按钮切 JS 满载压测，`hide` 隐藏 HUD（抽屉里的 Show FPS HUD 可以找回）。
- 「减少动态效果」打开后会变成 200ms 淡入淡出（已实现，没有取证）。
- Metro 控制台 grep `[drawer-perf]` 可以看到每次开合的帧统计 JSON。

---

# 原生边缘识别器（第二个 spike）

> 日期：2026-11-13 · 同一分支 · 原型提交 `1c1663fc1`（之后另有一次文档提交）
> 验证 ADR-0286 §6 第 1 条（已按上一节修订）。设备同前：iPhone 17 Pro Max 模拟器，iOS 26.5，udid `BADBBE35…`。
> 证据：`E/edge-native/`（系统 `UIScreenEdgePan` 那一轮，含 lldb 记录）、`E/edge-native-pan/`（自定义 edge-start pan 那一轮）。录像 `E/edge-native-pan/6-heavy.mp4`（32MB）没有提交，只在本地。

## 结论一览

| # | 问题 | 结论 |
|---|---|---|
| 1 | 原生识别器能否让 pager、ScrollView / FlashList、RNGH 的 pan 都 `require(toFail:)` 它：左缘右滑开抽屉，同一区域的竖滚和点击照常 | **能**。机制和实测都成立（模拟器）。不遍历子树，靠 delegate 的 `shouldBeRequiredToFailBy` 逐对判断「对方的 view 是不是我的后代」，动态挂载的列表自动覆盖 |
| 1' | 会不会误伤 root-Stack 覆盖层的系统返回 | **不会**。覆盖层上左缘右滑，原生日志一次 `began` 都没出现，系统返回照常回退 |
| 2 | 进度能否在 UI 线程跟手，JS 满载时仍跟手，松手判定和 spring 接管无跳变 | **能**。原生发 Fabric 事件，JS 侧用 Reanimated `useEvent` 在 UI 线程同步消费。JS 压到 1fps 时 avg 59–60fps、0 掉帧，14/14 次松手判定都符合 |
| 3 | Android | 只做了调研，方案见下 |
| — | **系统 `UIScreenEdgePanGestureRecognizer` 本身** | **模拟器上验证不了**：自动化注入的触摸在 touchesBegan 就被 UIKit 判失败。接线已用 lldb 确认正确，「真边缘触摸能开抽屉」只能真机验 |

**推荐实现：自定义 edge-start pan（`UIPanGestureRecognizer` 子类，起点在左 20pt 内且横向右移才成立），不用系统 `UIScreenEdgePanGestureRecognizer`。** 两者的等待机制和桥接完全一样，差别有三点：自定义版的 20pt 精确可控，正好对上 ADR 里的数；能在模拟器上自动化回归；不依赖系统没有公开的边缘判定。如果真机手感不如系统版，切回去只是换一个参数（原型的 HUD 里 `edge native` / `edge nativePan` 两档可以直接对比）。

## 实现

代码在 `apps/mobile/modules/sigla-edge-pan/`，是一个 Expo 原生模块，照 `sigla-content-scroll` 的结构写。

- **宿主**：`EdgePanHostView`（`ExpoView`）包住整个 `NativeTabs`。lldb 看过 view 树，它在 `RNSTabsHostComponentView` 之上，frame 是全屏（`E/edge-native/lldb-view-tree.txt`）。宿主上挂两只识别器，由 `kind` prop 二选一：
  - `screenEdge`：`UIScreenEdgePanGestureRecognizer(edges: .left)`。
  - `edgeStartPan`：自定义的 `EdgeStartPanGestureRecognizer`。touchesBegan 时起点 x 超过 20pt（或多指）就当场判失败；`gestureRecognizerShouldBegin` 只放行以横向为主、向右的移动。
- **怎么找到页内的识别器**：不遍历子树。宿主同时是识别器的 delegate，实现 `gestureRecognizer(_:shouldBeRequiredToFailBy:)`：只要对方是 `UIPanGestureRecognizer`、它的 view 是宿主的后代、且不是自己那两只，就返回 `true`。UIKit 每次识别时都会现问，所以后挂载的列表、切页才挂上的 pager 页都自动覆盖，卸载时也不用撤销。实测命中的三类（`E/edge-native-pan/native-log.txt`）：
  ```
  [edge-pan] requireToFail RNBetterPanGestureRecognizer@RNGestureHandlerDetector     ← RNGH（行左滑 SwipeActions 等）
  [edge-pan] requireToFail UIScrollViewPanGestureRecognizer@RCTEnhancedScrollView    ← ScrollView / FlashList
  [edge-pan] requireToFail UIScrollViewPanGestureRecognizer@PagingCollectionView     ← pager-view（SwipePager / SwipeTabs）
  ```
- **点击照常**：边缘识别器和 RN 的触摸识别器（`RCTSurfaceTouchHandler`）同时识别（`shouldRecognizeSimultaneouslyWith`），点击不受影响。边缘手势一旦成立，就把 RN 的触摸识别器关开一次，让 JS 收到 touchCancel。这样左缘按下的 Pressable 不会在拖完以后误触发（RNGH 激活时也是这么做的）。
- **桥接到 UI 线程**：先查了 RNGH 能不能复用。它没有 edge 手势；`blocksExternalGesture` / `requireExternalGestureToFail` 只认 RNGH 自己的 ref 或用 `Gesture.Native()` 包过的 RNGH 组件，接不到 pager-view，也接不到外来的原生识别器，所以不可复用。改为自己写桥：
  - 原生侧用 `EventDispatcher` 发 `onEdgePan {state, translationX, velocityX}`，走 Fabric 事件管线。
  - JS 侧用 `Animated.createAnimatedComponent(EdgePanHostView)` 加 `useEvent(worklet, ["onEdgePan"])`，和 `useSwipeTabsPager` 消费 pager-view `onPageScroll` 是同一条路。worklet 在 UI 线程同步执行，不经过 JS 线程。
  - began / changed / ended 直接调用原型已有的 `onDragBegin` / `onDragUpdate` / `onDragEnd`，所以「500pt/s 或过半」的判定和 spring 都是同一套代码。
- **宿主恒挂**：切到别的边缘模式时只关 `enabled`，不会因为切模式重挂 `NativeTabs`。

## 1. 手势分流（edge nativePan，变体 A）

| 场景 | 结果 | 证据（`E/edge-native-pan/`） |
|---|---|---|
| Account 第 1 页，x=2 / 8 / 15 右滑，慢 1200ms、快 300ms 各一次 | 6/6 开抽屉，pager 不动 | `1a-x{2,8,15}-{slow,fast}.png` |
| Account x=30 / 40 右滑、x=300 左滑 | pager 正常翻页，抽屉不开，无 began | `1b-*.png` |
| Account pager 在第 2 页，x=8 右滑 | 抽屉赢，pager 留在原页 | `1c2-*.png` |
| Account x<20 点击（x=19 点 Positions） | 生效 | `1e-*.png` |
| Trade x=8 右滑（空白区、持仓行） | 开抽屉 | `2a-open.png`、`2a2-poswrow-x8.png` |
| Trade x=8 竖拖，对照 x=100 | 两者滚动结果一致，无 began | `2d-vscroll-x8.png`、`2d-vscroll-x100.png` |
| Trade「Hide other markets」勾选框（点 x≈23） | 生效，已恢复原状（上一节 strip 模式下这里被吞） | `2e-hide-other-tap{1,2}.png` |
| Chats x=8 右滑（在行上） | 开的是抽屉，不是行动作 | `3a-chats-drawer.png`、`3d-rowright-edge.png` |
| Chats x=8 竖滚列表 | 正常滚动，无 began | — |
| Chats x=300 行左滑 | Pin / Mute / Clear 正常滑出 | `3c-rowleft.png` |
| 动态挂载的页（Account 第 3 页、Trade Open Orders） | 右滑开抽屉，竖拖无 began，等待关系自动覆盖 | `4*.png` |

和第一个 spike 比：strip 吞掉左 20pt 竖滚和点击的问题没了，hitSlop 在 pager 上打不开抽屉的问题也没了。

缺口：

- **竖滚起滚延迟没有逐帧量**。按机制，左 20pt 内起手的竖拖要等边缘识别器在 pan 的起动阈值（约 10pt）处判失败，滚动视图才开始滚，可能有一下可感知的「粘滞」，要真机亲手判断。只有左 20pt 内起手的竖拖受影响。
- Account 三页内容都装得下一屏，在 Account 上量不到竖滚，竖滚改在 Trade 和 Chats 上测，都通过。Trade 的 Open Orders 是空的，动态挂载的列表只验了右滑。

## 1'. root-Stack 覆盖层的系统返回

- **结构上**：覆盖层是 root Stack 上的新 VC。它盖住 tab 容器后，触摸 hit-test 落在覆盖层上，宿主 view 不在响应链里，识别器收不到触摸。等待关系也只作用于宿主的后代，而导航控制器的返回识别器是宿主的祖先，不受影响。
- **实测**：开抽屉 → 点 Referrals → 在覆盖层上从 x=8 右滑，全程原生日志没有 began，抽屉没开。系统返回在快 pan（250ms）和 `swipe right-edge` 下正常回退。回到 tab 根页后，左缘右滑仍能开抽屉（`E/edge-native-pan/5*.png`）。
- **缺口**：慢速 pan（500–800ms）在覆盖层上触发不了返回，从 x=100 起手也一样。这是驱动合成慢速触摸的特性，覆盖层上从未出现 began，可以排除原型的影响。但也因此没法验「慢拖一半取消返回」，留给真机。

## 2. UI 线程跟手与松手判定（Trade，变体 A，edge nativePan）

数据来自 `[drawer-perf]` 和原生日志的 `end` 行，模拟器 60Hz。

| JS | 手势 | n | avgFps | worstFps | dropped/frames | jsFps | 松手 vx | 结果 / 是否符合判定 |
|---|---|---|---|---|---|---|---|---|
| heavy | 慢拖 250pt / 900ms | 3 | 59–60 | 60 | 0/261 | **1** | 176 | 开 / 符合（速度未过阈值，按过半） |
| heavy | 快甩 250pt / 300ms | 2 | 59–60 | 60 | 0/107 | **1** | 720 | 开 / 符合（速度 > 500，向右） |
| heavy | 半拖 140pt / 1200ms | 2 | 60 | 60 | 0/208 | **1** | 76 | 关（回弹） / 符合（未过半） |
| off | 慢拖 | 3 | 59 | 60 | 0/261 | 54–60 | 176–180 | 开 / 符合 |
| off | 快甩 | 2 | 59 | 60 | 0/106 | 52–54 | 720 | 开 / 符合 |
| off | 半拖 | 2 | 60 | 60 | 0/208 | 58–60 | 76–78 | 关 / 符合 |

另有一次 fling（vx 1457.8）正确打开。

- **JS 压到 1fps 时，帧率和判定与不压时完全一样**：原生事件经 `useEvent` 在 UI 线程消费，这一点在负载下成立。
- 对比上一节用 RNGH 边缘条的数据：这一轮 worstFps 恒为 60、0 掉帧，起手帧 34–37fps 的尖刺消失了。
- **跳变**：录像 `6-heavy.mp4`（本地）抽帧看，主屏从静止到全开单调滑动，起手到 began 之间没看到位置跳变。
- **began 前的不动段**：识别器成立（began）时，手指已经移动了约 10–15pt。`onDragUpdate(translationX)` 用的是从起手算起的累计位移，所以 began 那一帧主屏会一次补上这段位移。肉眼看不出跳变，但严格说，起手第一帧到 began 之间主屏是不动的，要在真机上确认手感。
- 「松手到 spring 接管」这一段没有单独逐帧放大看。逻辑上 spring 的初速度取松手时的 vx，不会不连续。

## 系统 `UIScreenEdgePanGestureRecognizer` 为什么在模拟器上验不了

- lldb（只读 attach，已 detach）确认接线是对的：识别器 `sigla.drawer.edgePan` 状态为 `isEnabled=YES`、`edges=.left`，delegate 是宿主，也确实收到了 touchesBegan（`E/edge-native/lldb-view-tree.txt`）。
- 但 agent-device 合成的左缘触摸，在 touchesBegan 里就被 UIKit 自己的边缘判定置为 Failed（`setState: 5`）。调用栈是 `_UISEMuxGestureFeature _incorporateSample:` → `_UISEGestureFeature _setState:`（`E/edge-native/lldb-edgepan-setState-failed.txt`）。
- 同一次轻扫里，react-native-screens 自己的 `RNSScreenEdgeGestureRecognizer`（也是 `UIScreenEdgePan` 子类）同样是 Failed。push 页真正完成返回的是 `_UIParallaxTransitionPanGestureRecognizer`，那是普通 pan（`E/edge-native/lldb-pushed-page-recognizer-states.txt`）。
- 所以这是测试驱动注入不了真边缘触摸，不是原型的问题。系统版要真机，或用真鼠标验。用 Simulator 窗口鼠标拖需要给终端开辅助功能权限，这次没有申请。

这也是选自定义 edge-start pan 的一条理由：**系统版在模拟器上没法自动化回归**，以后任何改动都只能靠真机人工测。

## 3. Android（只做了调研，没有实测）

**已确认的事实**

- 手势导航下，系统返回是从左右两侧边缘往内滑，会和 App 的边缘手势冲突：「The new system gesture for back is an inward swipe from either the left or the right edge of the screen. This might interfere with app navigation elements in those areas.」<https://developer.android.com/develop/ui/views/touch-and-input/gestures/gesturenav>
- 可以用 `View.setSystemGestureExclusionRects()`（Android 10+，`ViewCompat` 里也有）让指定区域不触发返回。Home 和快速切换手势排除不掉。同一页写着：「The `DrawerLayout` and `SeekBar` components support automatic opt-out behavior out of the box.」
- 排除区有上限，但现行官方页面没写具体数字。数字只见于 Chris Banes 2019 年的文章：「apps can only exclude up to 200dp per edge」「The system will only honor the bottom-most 200dp which you requested」，并且系统返回区默认宽 20dp。<https://medium.com/androiddevelopers/gesture-navigation-handling-gesture-conflicts-8ee9c2665c69>。**200dp 要在真机上核实。**
- Predictive back 默认开启：「the last added enabled `OnBackPressedCallback` takes precedence」<https://developer.android.com/guide/navigation/custom-back/predictive-back-gesture>。对应 §6「Android 返回键先关抽屉」：抽屉打开时注册一个启用状态的回调，关闭时停用它。

**方案**

1. **打开入口**：手势导航下以点头像为主。边缘右滑只在排除带内生效：宿主 view 设一条左缘排除带，宽 20dp，高不超过 200dp，放在屏幕中下部、手指够得着的位置；排除带以外的左缘仍然是系统返回。三键导航下没有这个冲突，整条左缘都可用。
2. **分流**：Android 没有 `require(toFail:)`，等价做法是父容器拦截。写一个原生 ViewGroup 宿主（同一个 Expo 模块的 Kotlin 端）：
   - `onInterceptTouchEvent` 里，ACTION_DOWN 的 x 不超过 20dp 时开始跟踪；
   - 横向位移先超过 `touchSlop` 且明显大于纵向，就返回 `true` 拦截，子 view（ViewPager2 的 RecyclerView、ScrollView）会收到 ACTION_CANCEL；
   - 纵向优先就放手。

   父容器的 `onInterceptTouchEvent` 先于子 view 处理，只要阈值比 ViewPager2 的拖动阈值低，就能在它调用 `requestDisallowInterceptTouchEvent(true)` 之前拦下。androidx `ViewDragHelper` 的 edge tracking 就是这个模式，可以直接用，也可以照着写。
3. **桥接**：和 iOS 一样，原生 Fabric 事件交给 Reanimated `useEvent`，JS 侧两端共用。
4. **风险**：RNGH 的根 view 在 Android 上也会拦截触摸，宿主 ViewGroup 和 RNGH root 谁先拦要实测；ViewPager2 的嵌套滚动和 `requestDisallowInterceptTouchEvent` 的时序也要实测。

## 推荐实现与对 ADR §6 的修改建议

**推荐实现**：新建一个正式模块（建议叫 `modules/sigla-drawer-edge`，iOS 端照原型写），JS 门放在 `ui/infra/`，单门，和 sheet、content-scroll 同样处理。具体做法：

- 识别器用自定义 edge-start pan，起点在左 20pt 内。
- delegate 的 `shouldBeRequiredToFailBy` 判断对方是不是宿主的后代。
- 边缘手势成立时取消 RN 的进行中触摸。
- 进度走 Fabric 事件，交给 Reanimated `useEvent`。

不新增第三方依赖，所以不触发 ADR-0126 准入。

§6 第 1 条建议改为：

> 边缘手势用**原生识别器**，挂在包住 tab 容器的原生宿主上：起点在左缘 20pt 内、横向右移才成立。页内所有 pan（pager-view、ScrollView/FlashList、RNGH）都由宿主 delegate 的 `shouldBeRequiredToFailBy` 按「是我的后代」要求等它失败，动态挂载的列表自动覆盖；手势成立时取消 RN 的进行中触摸。识别器实现选自定义 `UIPanGestureRecognizer` 子类（宽度精确，可在模拟器回归），系统 `UIScreenEdgePanGestureRecognizer` 作为真机手感对照的备选。进度经 Fabric 事件交给 Reanimated `useEvent`，在 UI 线程跟手（RNGH 不能复用：它没有 edge 手势，external 关系也接不到 pager-view）。
>
> Android：手势导航下以点头像为主；边缘右滑只在 `setSystemGestureExclusionRects` 排除带内生效（每边上限据 2019 年官方文章为 200dp，待实测），由宿主 ViewGroup 在 `onInterceptTouchEvent` 里先拦截横向手势；三键导航下整条左缘可用。返回键用启用状态的 `OnBackPressedCallback` 先关抽屉。

**真机待验清单**（可以并入 ADR Consequences）：

1. 自定义 edge-start pan 和系统版的手感对比，包括 began 前约 10pt 主屏不动的那一段；
2. 左 20pt 内起手竖滚时的起滚粘滞感；
3. 覆盖层上慢拖返回，以及拖一半取消；
4. ProMotion 120fps；
5. 真 VoiceOver。

## 装机对比（大佬亲手判断）

- 步骤同前文。注意：本 worktree 的 iOS 壳已经包含 `sigla-edge-pan`，换机器或换模拟器时要用本 worktree 编出来的包（`apps/mobile/ios/build/...`）。
- 打开抽屉后看 HUD 的 `edge` 按钮，点一下切一档，顺序是：`nativePan`（默认，自定义 edge-start pan）→ `native`（系统 UIScreenEdgePan，**只能在真机上用**）→ `strip` → `hitSlop`。

---

# 4. Android 实测（SIGLA-2357）

> 日期：2026-11-14 · 分支 `feat/sigla-2348-mobile-global-drawer` · 实现 `apps/mobile/modules/sigla-drawer-edge/android/`
> 设备：Android Emulator `Sigla_Drawer_API36`（API 36，1080×2400 px，420dpi / density 2.625），本检出的 debug APK（`apps/mobile/android` prebuild + `:app:assembleDebug`），metro 8197 + `adb reverse`。
> 导航模式：手势导航（`navigation_mode=2` + overlay `gestural`）与三键导航（overlay `threebutton`）各一轮。
> 证据：`docs/spikes/mobile-drawer/evidence/android-2357/`（PNG + logcat 片段）。

## 结论一览

| # | 问题 | 结论 |
|---|---|---|
| 1 | 手势导航下排除带内右滑 | **通过**。左缘 20dp、200dp 高（中心 60% 高）的带内（y=1200 / 1450 / 1690 px）能开抽屉 |
| 2 | 排除带外左缘 | **通过**。y=1150（带上沿之上 28px）、y=700 由系统返回接管，宿主收不到 ACTION_DOWN |
| 3 | 排除带真实上限 | **200dp / 每边**（实测：临时改成 400dp，系统只保住底部 200dp） |
| 4 | 三键导航 | **通过**。整条左缘可用（y=700 也能开抽屉）。切模式必须 `cmd overlay enable-exclusive --category …threebutton`，只写 `navigation_mode=0` 无效 |
| 5 | 宿主 vs RNGH 根 view | 宿主 `onInterceptTouchEvent` 先拿到 MOVE；拦截后子 view 收 CANCEL，RNGH 没有抢先 |
| 6 | 和 ViewPager2 的时序 | 在 pager 请求 `requestDisallowInterceptTouchEvent` 之前就拦下：跟踪期间从未打印 `child requestDisallowIntercept while tracking`，松手后 pager 仍停原页 |
| 7 | 左缘竖滚 | **通过**。x=8 竖拖，列表滚 330px，抽屉不开（只有 `down` 日志，无 `intercept`） |
| 8 | 二级页 | **通过**。Explore 上左缘右滑 = 系统返回（回 Trade），抽屉不开；宿主按 `useIsFocused` 置 `enabled=false`，排除带一并撤掉 |
| 9 | 返回键 | **通过**。开抽屉时按返回只关抽屉、App 不退；关着时交还导航 |

## 1. 排除带与系统返回的分界

宿主日志每次 `updateExclusionRects` 打一行 `exclusion band=…`（debug 包）。实测注册值：

```
exclusion band=[0,1178][53,1703] windowX=0
```

= 宽 53px（20dp）、高 525px（200dp），中心 1440px（2400 × 0.6）。

| 起手点 | 结果 | 证据 |
|---|---|---|
| x=8, y=1200（带内，近上沿） | 抽屉开（`intercept dx=15.3`、`state=1`） | `01-inband-open.log` |
| x=8, y=1450（带内，中心） | 抽屉开（`state=3 tx=244.6 vx=543`） | `01-inband-open.png/.log` |
| x=8, y=1690（带内，近下沿） | 抽屉开（`intercept dx=21.0`） | 同上轮次 |
| x=8, y=1150（带上沿之上 28px） | **系统返回**（`CoreBackPreview: startBackNavigation`），宿主无 `down` 日志 | `02-outband-1150.log` |
| x=8, y=700（远处左缘） | **系统返回**，宿主无日志 | 同上轮次 |

带外的触摸在宿主之前就被系统返回手势拿走，所以宿主连 ACTION_DOWN 都收不到——「带外的左缘仍是系统返回」在结构上成立，不靠 JS 判断。

## 2. 排除带的真实上限：每边最下面 200dp

9.0 官方文档没写上限数字，2019 年 Chris Banes 的文章写「每边最多 200dp，且只认最下面 200dp」。**实测**：把 `EXCLUSION_HEIGHT_DP` 临时改成 `400f` 重编（增量 6:47），注册值变成 `[0,915][53,1965]`（1050px）：

| 起手点 | 结果 |
|---|---|
| x=8, y=950（在 400dp 请求里，但在底部 200dp 之外） | 宿主收到 `down` + `intercept dx=55.0`，但**系统返回同时触发**（`CoreBackPreview: startBackNavigation`），抽屉没有开（panel 仍为关闭态） |
| x=8, y=1900（底部 200dp 内） | 正常开抽屉（`intercept dx=16.1`，panel 打开） |

即：请求更高时系统只保住**底部 200dp**，上半段被系统返回抢走（宿主拿到事件也开不了）。结论与 2019 文章一致，`EXCLUSION_HEIGHT_DP = 200f` 已是上限，不能再高。测完已改回 200。

## 3. 宿主 ViewGroup vs RNGH 根 view

- 宿主是 NativeTabs 外包的一层 `ViewGroup`，`onInterceptTouchEvent` 先于子树拿到事件。实现在 `ACTION_DOWN` 记起点，`ACTION_MOVE` 里 dx 过 `touchSlop` 且 dx > 1.5·|dy| 时返回 `true`，子 view 收到 `ACTION_CANCEL`。日志 `intercept dx=…` 出现在内容位移之前，内容（pager / 列表）不动。
- 拦截成立时 `parent.requestDisallowInterceptTouchEvent(true)` + `NativeGestureUtil.notifyNativeGestureStarted`：RNGH 根 view 取消进行中的 RNGH 手势，JS 触摸取消（左缘按下的 Pressable 不误触发）。
- 没有观察到 RNGH 根 view 先于宿主拦截；RNGH 是宿主后代的 native root，事件分发顺序由宿主先判。

## 4. 和 ViewPager2 的时序

Trade 底部 `panel-tab-pager`（positions / orders / strategy）：

- 中间横滑（x=1000→150, y=2080）：翻页 positions → orders，宿主完全不参与（无 `drawer-edge` 日志）。
- 左缘右滑（x=8→650, y=1450）：宿主 `intercept dx≈16`，抽屉开，**pager 仍停在 orders**（`07-pager-edge-open.png`），松手后没有回弹到 positions。
- 全程没有出现 `child requestDisallowIntercept while tracking` 这条日志：说明我们的拦截发生在 ViewPager2 调 `requestDisallowInterceptTouchEvent(true)` 之前。代码里那条「跟踪期间子 view 想独占时只往上传、自己继续判」的分支是为反向竞速留的兜底，这一轮没有触发。

## 5. 竖滚与左缘点击

- x=8 起手竖拖（y=1600→1000）：列表内容上移 330px（`bot-guest-templates` bounds `[42,1103]` → `[42,773]`），抽屉不开，日志只有 `down x=3.0 y=609.5`（`03-vertical-scroll.*`）。纵向优先时宿主 `reset()` 把触摸还给子树。
- 左缘 20dp 内的点击照常（头像 / 列表行没被吞）。

## 6. 二级页与返回键

- 二级页（Explore）上左缘右滑：宿主 `enabled=false`（`tabsFocused=false`），排除带也撤（`exclusion band=[]`）；手势落到系统返回，回到 tab 根页（`08-explore-pushed.png` → `09-explore-edge-back.png`）。
- 🔴 **为什么覆盖层盖住时要把识别器关掉**：排除带登记在窗口上，宿主被覆盖层盖住不会自动失效。实测过不关的情况：Explore 页左缘带内右滑既不开抽屉、也不再是系统返回（被自己的排除区吃掉）。所以 `GlobalDrawer` 用 `useIsFocused()` 判断 tab 容器是否在最上面，`enabled={!open && tabsFocused}`。
- 返回键：抽屉开着时按 `KEYCODE_BACK` 只关抽屉、App 留在前台（`10-back-before/after.png` + `10-back-close.log` 的排除带重登记）。关闭后返回键交还导航。

## 7. 与 ADR §6 原写法的偏差：返回键不用 `OnBackPressedCallback`

ADR §6 原写「抽屉打开时注册一个启用状态的 `OnBackPressedCallback`」。实测不可行：`ReactActivity` 覆写了 `onBackPressed()`，且 manifest 的 `enableOnBackInvokedCallback=false`，返回键/返回手势直接进 RN 再进 JS `BackHandler`；原生 dispatcher 里排在队尾的启用回调轮不到（实测：回调启用状态下按返回仍是导航栈先后退）。

现实现是 JS `BackHandler.addEventListener("hardwareBackPress")`（`screens/navigation/drawer/useCloseDrawerOnBack.ts`）：只在抽屉开着时注册，返回 `true` 吃掉这次返回。iOS 没有返回键，监听永不触发。

## 8. 其它观察

- **三键导航切换**：只 `settings put secure navigation_mode 0` 不会换 overlay，必须 `cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton`（切回来同理 `…navbar.gestural` + `navigation_mode 2`）。切换会重建 Activity，dev client 需要重新 `adb reverse`。
- **减少动态效果**：把 `animator_duration_scale` 置 0 会被 Reanimated 当成 reduced motion，抽屉走淡入淡出分支。这一档在 Android 上观察到主屏不位移、面板可能被主屏盖住（一次实测抽屉不可见）。不属于本票范围，记为待查。
- **测试注入**：`adb shell input swipe` 能触发系统返回手势，但起点要贴边（x≤4）；排除带边界用 y=1150 / 1200 两个点验证。
- LogBox 的 dev 通知条会盖住 tab bar 并吞点击（开发包专有），取证时先关掉。
