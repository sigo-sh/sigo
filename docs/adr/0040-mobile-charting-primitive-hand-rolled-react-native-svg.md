---
status: accepted
date: 2026-06-26
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0120-mobile-chart-two-axes-handrolled-svg-and-webview-tradingview
codified_in: []
---

# 移动端图表原语 = 手搓 react-native-svg path，不引图表库

## Status

accepted（2026-06-26，mobile Earn/Vault tab grilling 产出）。承接 [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md)（mobile 视觉原语自建、行为库按需 surgical 引入），把它显式划出的「K 线/深度图另案」中**最轻的一档——静态走势面积图/sparkline**先行落地定调。

> ⚠️ **部分 superseded by [ADR-0120](./0120-mobile-chart-two-axes-handrolled-svg-and-webview-tradingview.md)**（2026-09-11）：**只取代 §Considered Options 里「引图表库」那条的反转触发条件**——原文写「mobile 长出需要交互（pan/zoom/crosshair）的图表，届时独立 spike 重评」，该条件已被 prediction 概率图的 hover 读数缺口触发，而 Expo SDK 57 基线上的重评结论是**仍不换库，crosshair 零依赖自己写**（走 `percentSliderMath` 的 `"worklet"` 纯函数 + RNGH + Reanimated 4 范式）。新的复核触发条件见 ADR-0120 决策 4。**本 ADR 的决策本体完全不动**：手搓 `react-native-svg` path、几何抽纯函数 + vitest、落点 `apps/mobile/src/ui/`，均在 SDK 57 的新候选集（`victory-native` / Skia / `wagmi-charts` / `react-native-graph`）上重新举证后维持。另：本 ADR 里「WebView 套 web 图表——仅在 TradingView 级复杂度才考虑（另案）」那条**不是被推翻，是被兑现**——K 线宿主由 ADR-0120 决策 3 追认为 `react-native-webview` + TradingView。

> 收敛注记（2026-06-26）：本 ADR 与 **mobile-portfolio**（先合入 main）并行各自手搓了图表原语——决策完全一致（手搓 RN-svg、不引图表库），只是实现重复。合并 feat/earn 时**收敛为一套**：保留 mobile-portfolio 已集成的 `areaCurveMath`（`areaCurvePoints`/`pointsToPolyline`/`pointsToAreaPath`，onLayout 自适应宽、直线 polyline）+ `AreaCurve`；本 feature 的 `Sparkline` 改建在 `areaCurveMath` 上、删除原 `chartPath`。故下文「手搓几何纯函数」的**唯一落地模块名 = `areaCurveMath`**（非早期草案的 `chartPath`）；平滑曲线/末点圆为早期草案细节，收敛后采直线版（与 portfolio 一致）。决策本体（手搓、不引库、纯函数几何 + 单测）不变。

## 背景

`apps/mobile` 的 Earn → Vault tab（见 `.scratch/mobile-earn-tab/PRD.md`）是**全 App 第一个有真实图表数据的面**：

- 详情页 performance 图（PNL/Value × 24H/7D/30D/All）数据走 `@sigla/vaults` 的 `VaultDetail.portfolio[].{accountValueHistory,pnlHistory}`（HL `/info vaultDetails` 真实回传）。
- 列表行 / featured 卡的 sparkline 走 `VaultDiscoveryItem.snapshot`（同样真实回传）。

与 markets 的 7d sparkline 不同——后者占位是因为**逐行 candle blocked on candleSnapshot（数据缺）**；vault 的图表**数据与渲染能力都已就绪**（`react-native-svg@15` 已是依赖）。问题只剩：**这两个简单形状（带渐变填充的面积曲线 + 无填充迷你折线）用什么实现，并为后续所有 mobile 图表定调。**

设计稿 `screen-vaults.jsx` / `screen-vault-detail.jsx` 里的 `AreaCurve`/`Sparkline` 本就是**手搓 SVG path**（web `<svg><path>`，points→归一化坐标→path d 字符串）——形状简单、无坐标轴/无手势/无 tooltip。

## 决策

1. **手搓 `react-native-svg` path**，不引任何图表库。复用已装的 `react-native-svg`，镜像 mockup 的 `AreaCurve`/`Sparkline`：`<Path>` 描边 + `<LinearGradient>` 填充。
2. **几何计算抽成纯函数 + 单测**：`apps/mobile/src/ui/chartPath.ts` 把 `points: readonly number[] → { areaPath, linePath }`（视口归一化），带 vitest（同 `percentSliderMath` 模式，含空/单点/全等值边界）。坐标几何是**展示用 number 运算**（视口像素，非金融值，金融算术白名单之外）；金额→number 的转换由调用方在**展示边界** `Number()` 一次性完成——图表不参与金融算术，金融值的 BigNumber 不变量在数据层（`@sigla/vaults` 的 `safeBN` 格式化器）已守住。
3. **物理落点 = `apps/mobile/src/ui/`**（同 ADR-0035 视觉原语层）：`AreaCurve.tsx` / `Sparkline.tsx` / `chartPath.ts`，导出进 `src/ui/index.ts`。当前唯一消费方 `apps/mobile`，按 YAGNI 不抽包。

## Considered Options

- **引图表库（`victory-native` / `react-native-skia` + `victory-native-xl`）** — 否。能力（坐标轴/手势/tooltip/动画）远超本期两个静态形状所需；`skia` 还需额外 native 配置 + iOS prebuild 重跑。为「两个简单面积图」付重型依赖 = 违最小变更。**反转触发条件**：mobile 长出需要交互（pan/zoom/crosshair）的图表（如原生 K 线），届时独立 spike 重评——但那是 ADR-0035 已划出的「K 线/深度图另案」，与本 ADR（静态走势图）正交。
- **`react-native-gifted-charts` 等轻量封装** — 否。仍是一层 opinionated API + 默认观感，覆写到设计稿专属样式是净负；手搓 path 行数相当且 100% 可控（同 ADR-0035「视觉无行为原语手写即净收益」逻辑）。
- **WebView 套 web 图表** — 否。重、桥接开销、与原生滚动/主题割裂；仅在 TradingView 级复杂度才考虑（另案）。

## Consequences

- **零新依赖**（`react-native-svg` 已装）。
- **定调**：后续「静态走势/sparkline/简单面积图」一律手搓 RN-svg path + 纯函数几何 + 单测；**交互式图表（K 线/深度，pan/zoom/crosshair）仍走 ADR-0035 划出的独立 spike**，不被本 ADR 预先约束。
- **复用面**：`chartPath`/`AreaCurve`/`Sparkline` 一旦建成，mobile Portfolio 曲线、其它走势展示可直接复用，无需再决策。
- **金融硬规则边界清晰**：图表是展示终点，`Number()` 转换只发生在喂图前的展示边界；任何**参与运算**的金额仍全程 BigNumber（数据层守）。
