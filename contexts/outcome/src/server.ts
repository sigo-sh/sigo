// @sigla/outcome/server —— 本 context 的**服务端消费面**（SIGLA-2298；先例 `@sigla/perps/server` / `@sigla/spot/server`，
// ADR-0083 D4 / ADR-0049 Addendum 2026-07-25）。
//
// `.` 门分「平台 UI 轴」（两壳共同消费的 headless Published Language），本门分「运行时目标轴」：消费方是 Worker
// （`apps/server` 的群聊自动群绑定解析），只要 HL `/info` 读 repository 与纯投影，不要 hooks / store。
// 出口纪律同 perps / spot：禁 React 与 zustand（`arch-headless-purity` + `tooling/server-gate-probe` bundle 闸），
// 门后模块的 kernel 值依赖走 `@sigla/shared-kernel/server`。这里只是**再导出**，文件不挪动。

export { OutcomeInfoRepository } from "./infrastructure/OutcomeInfoRepository";
export type { OutcomeMetaDto } from "./infrastructure/outcomeUniverseDto";
/** 在架可交易 outcome → 所属市场 / 标题 / recurring 系列（群聊绑定解析）。 */
export { projectOutcomeGroupMarkets } from "./infrastructure/browse/outcomeGroupMarkets";
export type {
  OutcomeGroupMarketEntry,
  OutcomeRecurringSeries,
} from "./infrastructure/browse/outcomeGroupMarkets";

// —— 其他 context（`@sigla/portfolio` 账户活动读模型）的生产代码要的纯实体 / 函数（ADR-0323 §5：`.` 门只放
// hook / 类型 / 装配，纯函数与实体类走本门；React-free，浏览器侧同样可消费）——
export {
  OutcomeMarket,
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
} from "./domain/entities/OutcomeMarket";
export { outcomeIdOfCoin } from "./domain/entities/OutcomeQuestion";
export { outcomeSideLabel } from "./domain/value-objects/OutcomeSide";
export { outcomePositionMarketKeyOf } from "./application/account/outcomePositionMarketKey";
export { resolveActiveOutcomeMarket } from "./application/browse/activeOutcomeMarket";
export type { ActiveOutcomeMarket } from "./application/browse/activeOutcomeMarket";
