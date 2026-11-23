import type { TradingWriteEffect } from "../../domain/trading-write/tradingWriteReceipt";
import { useAccountContext } from "../providers/accountContext";

/**
 * 交易写回执 `effect` 的执行器（ADR-0187 决策 4）：两壳共用，壳拿到回执只调它。
 *
 * - `refreshAuthorization`：重读链上授权，闸翻成 NeedsApproval{builderFee}（SIGLA-1395）；
 * - `invalidateAgent`：从当前 agent 源摘除并清持久身份，随后 refresh 进入重新授权门
 *   （mobile = 金库静默档 agent 重新装配，ADR-0177）。
 *
 * fire-and-forget：自愈失败不得外溢进下单反馈路径（错误进 AuthSession 快照）。
 */
export function useTradingWriteEffectRunner(): (receipt: {
  readonly effect?: TradingWriteEffect;
}) => void {
  const { refresh, invalidateAgent } = useAccountContext();
  return (receipt) => {
    const effect = receipt.effect;
    if (effect === undefined) return;
    if (effect.kind === "refreshAuthorization") void refresh();
    else void invalidateAgent(effect.agentAddress);
  };
}
