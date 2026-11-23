/**
 * FundingFlowToasts — 资金流程角落 toast（挂 layout，单例）：收集各流程的条目交给共用宿主。
 * Deposit Flow 与 Withdrawal Flow 各至多一条，按此顺序堆叠（ADR-0156 决策 6）。
 */
import { useDepositFlowToast } from "./deposit/useDepositFlowToast";
import { FundingFlowToastStack, type FundingFlowToastItem } from "./FundingFlowToastStack";
import { useWithdrawalFlowToast } from "./withdraw/useWithdrawalFlowToast";

export function FundingFlowToasts() {
  const deposit = useDepositFlowToast();
  const withdrawal = useWithdrawalFlowToast();
  const items = [deposit, withdrawal].filter((item): item is FundingFlowToastItem => item !== null);
  return <FundingFlowToastStack items={items} />;
}
