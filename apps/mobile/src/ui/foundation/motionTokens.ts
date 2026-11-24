// 动画时长 / 缓动 token。新动画从这里取值，别再写字面量（ADR-0122 决策 3）。
// 取值来自两壳共用的刻度 `platform/theme/motion.generated.ts`（源 packages/design-tokens，ADR-0246）；
// 这里只做「组件语义 → 刻度档」的映射：同档不同名是故意的，调一个组件换档不会顺手改到别的组件。
// 纯视觉零业务常量，落 src/ui/（与 palette.ts 去 platform/theme 不冲突：主题有 provider/hook/runtime 切换，时长没有）。
import { cubicBezier } from "react-native-reanimated";

import {
  generatedMotionDurations as D,
  generatedMotionEasings as E,
} from "../../platform/theme/motion.generated";

export const motionDurations = {
  /** 远端 logo 交叉淡入（expo-image transition） */
  imageFade: D.instant,
  /** 面板内容淡入淡出 */
  fade: D.fast,
  /** tab 指示条位移 */
  indicator: D.base,
  /**
   * 方向切换器（`SideToggle`）滑动 pill 的位移过渡。对齐 web `BuySellToggle` 的
   * `motionSpring.snappy`（约 250ms 结算），配 `motionEasings.sideToggle` 一起用——
   * CSS transition 没有物理弹簧，时长 + 强调缓动是对它的近似。
   */
  sideToggle: D.moderate,
  /** 盒式输入框浮动 label 的两态过渡（ADR-0136 决策 2）。 */
  fieldLabel: D.base,
  /** 开关（`Toggle`）滑块位移 / 按下拉长 / 轨道换色的过渡，配 `motionEasings.toggle`。 */
  toggle: D.moderate,
  /** 骨架屏呼吸一周期（对齐 Tailwind `animate-pulse` 的 2s，SIGLA-892） */
  skeletonPulse: D.pulse,
  /** 抽屉退场 */
  sheetExit: D.base,
  /** 抽屉入场 */
  sheetEnter: D.moderate,
  /** 全局抽屉在「减少动态效果」下的淡入淡出（ADR-0286 §5：不平移，只淡入淡出 200ms）。 */
  drawerFade: D.base,
} as const;

// 缓动 token（Reanimated 4 的 CSS `transitionTimingFunction`）。交易界面不过冲（ADR-0246）：
// 刻度里的曲线 y 都落在 [0, 1]，由 packages/design-tokens 的 motion.test.ts 把关。
export const motionEasings = {
  /** 浮动 label 的两态过渡曲线（设计稿 `cubic-bezier(.22,.7,.24,1)`，ADR-0136 决策 2）。 */
  fieldLabel: cubicBezier(...E.emphasized),
  /** `SideToggle` 滑动 pill：快出、软停，不回弹。 */
  sideToggle: cubicBezier(...E.emphasized),
  /** `Toggle` 滑块：同上，iOS 开关「快出、软停」。 */
  toggle: cubicBezier(...E.emphasized),
  /** 全局抽屉「减少动态效果」下的淡入淡出：元素留在屏上换状态。 */
  drawerFade: cubicBezier(...E.standard),
  /** 骨架屏呼吸曲线（Tailwind `animate-pulse` 原值，SIGLA-892）。 */
  skeletonPulse: cubicBezier(...E.pulse),
} as const;
