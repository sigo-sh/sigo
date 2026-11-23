# sheet 关闭期间背后点击被吞 FINDINGS（SIGLA-1468，2026-10-16）

症状（大佬手动复现）：点杠杆按钮打开 bottom sheet，点蒙层关闭，**紧接着快速点杠杆按钮，要点两次才弹出**。

环境：iPhone 17e simulator（iOS 26.5）· RN 0.86.3 · Expo SDK 57 · `@lodev09/react-native-true-sheet@3.11.18` / `@gorhom/bottom-sheet@5.2.14` · `react-native-reanimated@4.5.1`。原始数据：`.scratch/mobile-sheet-double-tap/`（各轮 trace、截图、录像、脚本）。决策见 [ADR-0176](../../adr/0176-mobile-sheets-back-to-gorhom-with-public-config-fixes.md)。

## 0. 复现方法：agent-device 测不出

agent-device 单条命令约 1s，`batch` 每步 0.5~1.2s，两次点击进不了几百毫秒的窗口，首轮 12 次全部「一次就弹」，这是**假阴性**。

能复现的做法：用 CGEvent 直接点 Simulator 窗口（`.scratch/mobile-sheet-double-tap/diagnose-2026-10-16/clk.swift`，`clk x1 y1 gapMs x2 y2`）。
- 点之前必须先 `osascript -e 'tell application "Simulator" to activate'`，否则点击无效。agent-device 命令会抢焦点。
- 设备原点 = Simulator 窗口位置 + (31, 75)，窗口被挪动后要重新校准。
- 实际点击间隔 ≈ gapMs + 65~70ms。

JS 侧观测：在 `sheetHost` 和触发点埋 `globalThis.__sheetTrace` ring buffer，用 cdp `Runtime.evaluate` 读出。

## 1. TrueSheet：点击在 JS 之前就丢了

| 两次点击间隔 | 结果（TrueSheet 原样） |
| -- | -- |
| 60~520ms | 不弹 |
| ~570ms | 一成一败 |
| ≥620ms | 一次弹出 |

失败轮的 trace 只有 `willDismiss` 和 `didDismiss`，**没有 `open`**。分界线在 `didDismiss` 前后 ±20ms，即 UIKit 的 dismiss 转场期间（约 500ms）点击全部被吞。

## 2. TrueSheet 原生 patch 五版（均已撤回）

| 版本 | 改动 | 结果 |
| -- | -- | -- |
| JS 蒙层 | `dimmed={false}`，RN 根上画 Pressable 蒙层，点了调 `dismiss()` | 70–370ms 8/8 仍不弹；全高选币 sheet 顶部条带点不到 ⇒ 回归 |
| v1 | `shouldDismiss` 返回 NO 后改走自绘关闭；容器 `userInteractionEnabled=NO`；UIView 动画后无动画 dismiss | 窗口 ~575ms，无改善；滑出位移算错导致跳位 |
| v2 | 快照 overlay（不接收触摸）+ 立即无动画 dismiss，只动画快照 | 窗口 ~240–440ms；跳位消失 |
| v3 | 自装不依赖双击的蒙层单击识别器 | 识别器按下后约 50ms 就触发，但 `backdropTap` 到 dismiss 完成仍要 250–350ms，窗口无改善 |
| v4 | 点击当下容器退出 hit-test，禁用 UIKit 自带的蒙层识别器 | 略改善；UIKit 仍把**无动画** dismiss 推迟 230–280ms |
| v5 | 提前发 willDismiss（让 JS 排队），快照挂上即开始动画 | 可点边界约 335ms；0–170ms 内点杠杆 9/9 失败 |

v5 加 JS trace 后的决定性证据：
- 开始关闭后约 100ms，hit-test 已命中背后的 RN 视图，`isIgnoringInteractionEvents=0`。
- 但 `didDismiss` 之前的点击，JS 侧连下单面根 View 的 `onTouchStart` 都收不到（杠杆 9/9、Short 3/3）。
- 所以点击丢在 RN 原生触摸处理（`RCTSurfaceTouchHandler`）或 UIKit 投递环节，不在 JS 排队逻辑。

再往下就要 patch RN 核心，停止。

## 3. gorhom spike（worktree，分支 `spike/gorhom-config`，基于 672017746）

### 3.1 原样 gorhom 也吞点击

关闭期间点杠杆，0–270ms 内 11 轮全部不弹，trace 里同样没有 `open`。

原因在 JS 层：`BottomSheetBackdrop` 要等 `animatedIndex <= disappearsOnIndex`（关闭动画播完）才把 `pointerEvents` 设成 `none`，关闭期间蒙层一直挡着背后。

### 3.2 三项公开配置修复后

| 指标 | 修复前 | 修复后 |
| -- | -- | -- |
| 关闭回调（`animate 0->-1` 到 `onDismiss`） | 682–698ms | 281–334ms（5 组） |
| 弹出回调（`animate -1->0` 到 `onChange 0`） | — | 267–310ms |
| Add wallet 弹出 spring 启动次数 | 50+ 次，尾段爬行近 2s | 1 次，约 0.8s 到位 |
| 点蒙层后快速点杠杆（实际间隔约 140–345ms） | 0/11 | 8/9，走排队，`onDismiss` 后立即弹出 |
| 点蒙层后点 Short（约 140 / 240ms） | 0/4 | 4/4 |
| 下滑关闭后约 150ms 点杠杆 | 0/2 | 2/2 |

三项配置：
1. `animationConfigs={useBottomSheetTimingConfigs({ duration: 280 })}`
2. `overDragResistanceFactor={0}`
3. `onAnimate` 的目标 index < 0 时，蒙层外层 View 设 `pointerEvents="none"`

**残余**：
- 点蒙层后约 70ms 内的第二下点击仍会失败（3/3）。这一下落在 `onAnimate` 之后 10–18ms，关闭状态还没从 UI 线程回到 JS 重渲染。人手从蒙层移到另一个按钮做不到这么快，接受。
- 另有一轮在 170ms 档失败，原因是那一轮 dev 模式 JS 卡顿，关闭动画晚了 380ms 才开始。

## 4. 结论

- TrueSheet 在 UIKit 模态转场里吞点击，在本仓可控范围内修不干净。
- gorhom 的同类问题在 JS 层，用公开 API 就能修。ADR-0175 记录的两条 gorhom 缺陷也能用公开配置消除。
- 决策：底座回到 gorhom（[ADR-0176](../../adr/0176-mobile-sheets-back-to-gorhom-with-public-config-fixes.md)）。
