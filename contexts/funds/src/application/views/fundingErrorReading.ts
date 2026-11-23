/**
 * 资金写失败的安全读法（两壳共用）：闭合分类 + HL 明确拒绝的原文 + 提现拒签后账户变没变。
 * 分类口径归 application（`classifyFundingError` / `withdrawRejection`）与 infrastructure
 * （`hyperliquidRejectionMessage`）；壳只按结果映射固定文案，不读异常文本。渲染期与写回调里同一个调用。
 */
import { hyperliquidRejectionMessage } from "../../infrastructure/hyperliquidRejection";
import { classifyFundingError, type FundingErrorKind } from "../fundingError";
import { withdrawRejection, type WithdrawRejection } from "../withdrawRejection";

export interface FundingErrorReading {
  readonly kind: FundingErrorKind;
  /** HL 明确拒绝时的原文（剥 `cause` 链）；其余失败为 null，壳退回本地化稳定摘要。 */
  readonly exchangeMessage: string | null;
  /** 确定没提交的提现拒签：账户有没有变动；非此类失败为 null。 */
  readonly withdrawRejection: WithdrawRejection | null;
}

export function readFundingError(error: unknown): FundingErrorReading {
  return {
    kind: classifyFundingError(error),
    exchangeMessage: hyperliquidRejectionMessage(error),
    withdrawRejection: withdrawRejection(error),
  };
}
