# gorhom sheet 弹出卡顿诊断 FINDINGS（2026-10-16）

症状：Home → 头部身份块 → Switch account sheet → 点「Add wallet」。旧 sheet 下滑后屏幕空白一段，新 sheet 弹出后最后几十 px 缓慢爬行近 2s。

环境：iPhone 17e simulator（iOS 26.5）· RN 0.86.3 · Expo SDK 57 · `react-native-reanimated@4.5.1` · `@gorhom/bottom-sheet@5.2.14`（带 pnpm patch）· develop `672017746`。

## 探针

`src/ui/sheetHost.tsx` 临时插桩（tag `DEBUG-sh7k`，已撤）：`replaceSheet` 起计时，记录 `onAnimate(from,to,fromPos,toPos)` / `onChange` / `onDismiss` / present 的 layout effect / `BottomSheetView.onLayout` 高度，外加 rAF 帧间隔 >34ms 记 jank；3s 后整段写 `expo-sqlite/kv-store` 键 `DEBUG-sh7k`，从 simctl app container 的 `Documents/SQLite/ExpoSQLiteStorage` 用 sqlite3 读。agent-device 驱动，共 8 轮。

## 根因 1：动画目标逐帧抖动 ⇒ spring 每帧从速度 0 重启

轮 6 原始数据节选（t = 距 `replaceSheet` 的 ms）：

```
{"ev":"layout h=415.333","t":761}
{"ev":"animate-1->0 844.00->357.667","t":786}
{"ev":"layout h=415.000","t":968}
{"ev":"animate-1->0 416.38->358.000","t":985}
{"ev":"layout h=415.333","t":985}
{"ev":"animate-1->0 414.16->357.667","t":1001}
… 交替持续到 t=2684，`onChange0` 直到其后才到
```

链路：gorhom `BottomSheetContent` 的 mask 容器 `paddingBottom = sqrt(max(highestDetentPosition, animatedPosition) + containerHeight) * overDragResistanceFactor` 且 `height` 同源 —— 依赖逐帧位置、且是 **layout 属性** ⇒ 弹出期间每帧重排 ⇒ 内容高度在 3x 像素网格上 `415.000 ↔ 415.333` 抖 ⇒ detent `358.000 ↔ 357.667` 抖 ⇒ `animateToPosition` 的「同目标 RUNNING 早退」失效 ⇒ `stopAnimation()` + 以 `velocity = 0` 重起 spring ⇒ 50+ 次重启、缓慢爬行。

因果验证：临时 `overDragResistanceFactor={0}`（padding 恒 0）后轮 7/8 各只 1 次 layout、1 次 `animate`，`onChange0` 于 +680ms 到达：

```
轮 7: animate0->-1 @2 · onDismiss @682 · layout h=415.333 @767 · animate-1->0 844->357.667 @788 · onChange0 @1466
```

## 根因 2：spring 收尾 ~680ms（视觉 ~300ms 已到位）

gorhom iOS 默认 `ANIMATION_CONFIGS = { damping: 500, stiffness: 1000, mass: 3, overshootClamping: true, restDisplacementThreshold: 10, restSpeedThreshold: 10 }`。Reanimated 4 已删 `restDisplacementThreshold` / `restSpeedThreshold`，改用相对 `energyThreshold`（默认 `6e-9`）；`zeta > 1` 走 `criticallyDampedSpringCalculations`（ω₀ = √(1000/3) ≈ 18.26）。按临界阻尼模型 450px 行程：200ms 余 54px · 300ms 余 12px · 400ms 余 2.5px，能量比到 6e-9 约需 650~700ms。

实测 8 轮 `animate0->-1` → `onChange-1/onDismiss` 恒为 **682~698ms**。`replaceSheet` 要等 `onDismiss` 才挂新内容 ⇒ 关闭动画视觉结束后白等约 380ms，再叠加新 body 挂载 2 帧 jank（40~118ms）。

## 结论

两条都是「JS 层模拟 sheet」与 Reanimated 4 语义错配的结构性问题，gorhom 5.2.14 为最新版（2026-05-09，此后无发版）。决策见 ADR-0175。
