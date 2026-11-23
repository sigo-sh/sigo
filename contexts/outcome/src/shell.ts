/**
 * Outcome context 的 `/shell` 门：壳（apps/web / apps/mobile）的 React-free 消费面
 * （无 React / zustand / web 栈，`arch-headless-purity` 机检，与 `/server` 同污染规格）。
 *
 * 消费方（ADR-0323 §5）：
 * - 浏览 / 详情：收 `useOutcomeCards` / 活跃市场读回的卡片、市场、slot 与壳本地筛选态，出浏览投影、
 *   卡片、身份键、色板序号、两侧展示名、可切换的结果 / 侧与 24h 成交量。
 * - 持仓表 / 平仓：收 `useOutcomePositions` 读回的行与壳本地 Market 过滤态，出过滤器展示态、平仓计划、
 *   分组键与行内限价平仓草稿裁决。
 * - Convert 抽屉：按用户选的结果构造下单市场、到手预估与写抛错二分（提交回调里用）。
 * - 切换活跃 outcome slug 的写入口（点击回调 / effect / 选择器装配用）。
 *
 * 不收：要订阅数据的读模型（走 `.` 门 `use*` hook）；零消费者的名字（本门不是第二个胖包根）。
 */

// —— 活跃 slug 写入口 ——
export { selectOutcomeCoin } from "./application/outcomeActiveStore";

// —— 浏览 / 详情 ——
export { projectOutcomeBrowse } from "./application/browse/outcomeBrowse";
export {
  outcomeIconFallbackPaletteIndex,
  outcomeIdentityKeyOf,
  projectOutcomeCard,
  projectOutcomeDetailCard,
} from "./application/browse/outcomeCard";
export { outcomeSideTradeTargets } from "./application/browse/outcomeNavigation";
export { outcomeSlotVolume24h } from "./domain/calculators/outcomeCardCalculators";
export { outcomeSideLabels } from "./domain/value-objects/OutcomeSide";

// —— 持仓表 / 平仓 ——
export { outcomePositionMarketKeyOf } from "./application/account/outcomePositionMarketKey";
export { outcomePositionsTableOf } from "./application/account/projectOutcomePositions";
export { assessOutcomeCloseLimitDraft } from "./application/order/closeOutcomePositionAtLimit";

// —— Convert ——
export { buildOutcomeMarket } from "./application/browse/activeOutcomeMarket";
export { outcomeMergeProceedsOf } from "./domain/calculators/outcomeConvertMax";
export { classifyPlacementFailure as classifyOutcomeWriteFailure } from "./infrastructure/OutcomeExchangeRepository";

// —— outcome 价（0~1 概率）的美分展示 / 价格框键入清洗（两壳共用，ADR-0331 §1）——
export {
  formatOutcomeCents,
  outcomeCentsValue,
  sanitizeCentsInput,
} from "./domain/calculators/outcomeCents";

// —— 全屏下单页数字键盘的编辑态串变换（合法性 / 精度门 / 快捷金额叠加 / Max 档；两壳共用，ADR-0331 §1）——
export {
  addOutcomeAmountQuote,
  appendOutcomeAmountKey,
  maxOutcomeAmount,
  outcomeAmountMaxDecimals,
} from "./domain/calculators/outcomeAmountInput";
export type { OutcomeAmountKey } from "./domain/calculators/outcomeAmountInput";
