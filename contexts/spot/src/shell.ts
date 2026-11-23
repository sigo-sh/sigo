/**
 * Spot context 的 `/shell` 门：壳（apps/web / apps/mobile）的 React-free 消费面
 * （无 React / web 栈，`arch-headless-purity` 机检）。
 *
 * 消费方：
 * - 切活跃 spot 市场的写口（`selectSpotMarket`）：行内跳转 / 选市场回调 / 壳的交易目标装配里直接调；
 * - 原生 chart 屏 Buy/Sell bar 预选下单方向（`presetSpotOrderSide`，点击回调里调）；
 * - 余额表分享卡投影（`spotShareSnapshotsOf`，入参是父组件注入的余额 / 估值价 / 拓扑反查）。
 *
 * 不收：要订阅数据的读模型（走 `.` 门 `use*` hook）；零消费者的名字（本门不是第二个胖包根）。
 */
export { spotShareSnapshotsOf } from "./application/balance/spotShareSnapshot";
export { selectSpotMarket } from "./application/market/activeSpotMarketStore";
/** 市场 → 规范定位串（`PURR/USDC` / `@NNN`）：币种标签候选与点开路由共用（SIG-251）。 */
export { spotMarketLocator } from "./application/market/spotMarketLocator";
export { presetSpotOrderSide } from "./application/order/presetSpotOrderSide";
/** 现货下单回执 → 本地化文案（两壳共用文案表，ADR-0331 §1）。 */
export { formatSpotOrderFeedback } from "./headless/feedback/spotOrderFeedbackText";
