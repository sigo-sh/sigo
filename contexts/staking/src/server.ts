// @sigla/staking/server —— 本 context 的**内核消费面**（ADR-0323 §5：跨 context 生产代码走本门，不走 `.`）。
//
// 消费方：`@sigla/portfolio` 的 staking 权益计算（HYPE 的 USDC 估值按 staking token 定位）。
// 出口纪律同其他 `/server` 门：禁 React 与 zustand，只导出真有消费方的符号；这里只是再导出，文件不挪动。
export { STAKING_TOKEN_COIN } from "./domain/Staking";
export type { StakingSummary } from "./domain/Staking";
