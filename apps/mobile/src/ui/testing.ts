// `ui` 的测试件入口（ADR-0185 决策 2）：与 `./index` 并列的第二道公开门，只给 `*.test.ts(x)` 用——
// 业务源码 import 它是 lint error（`mobile-ui-entry/no-deep-ui-import`）。同 context 包的 `/testing` 门：
// 测试替身 / 取值器是原语契约的一部分，住在原语旁边，但不进生产入口。
export { ChoiceSheetFake } from "./patterns/choice-sheet/choiceSheetTestFake"; // ChoiceSheet 替身：容器测试只关心选中 / 点击 / 关闭
export {
  queryRefreshControl,
  refreshControlOf,
  type PullRefreshControlElement,
} from "./infra/pull-refresh-control/pullRefreshTestUtils"; // PullRefreshControl 取值器（refreshControl 是 prop 不是子节点）
export {
  publishSheetPresence,
  setSheetOccludingScreen,
  withdrawSheetPresence,
} from "./infra/sheet-presence/sheetPresence"; // sheet 遮挡态直写（生产由 sheet 的实际位置驱动，测试里没有真 sheet）；publish / withdraw 模拟「别的功能有 sheet 在场」
export { nativeSheetFake } from "./infra/sheet/nativeSheetFake"; // 原生 sheet（TrueSheet）替身的控制面：手动推进呈现 / 关闭 / 位置事件，验生命周期与接线（不能作为原生触摸证据）
export { SkeletonListFake } from "./patterns/skeleton-list/skeletonListTestFake"; // SkeletonList 替身：屏测试不必替身 reanimated 也能断言骨架外壳与槽位
