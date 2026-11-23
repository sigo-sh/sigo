// Enable Trading sheet 的 mobile 视图投影。状态与命令唯一真源是 AccountContext/AuthSession；
// 此处只补充说明窗需要的钱包交互文案字段，不再自行查询 builder fee 或构 signer。
import {
  useAccountContext,
  useSessionTradingGateKind,
  type ApprovalStep,
  type TradingGateKind,
} from "@sigla/account";

export interface TradingReadiness {
  /** 两壳共享就绪词汇。 */
  readonly status: TradingGateKind;
  /** 一次性 Enable Trading + 刷新就绪。返回是否成功。 */
  readonly enableTrading: () => Promise<boolean>;
  readonly isEnabling: boolean;
  // ── Enable Trading 说明窗用（ADR-0058）：连签进度 ────────────────────
  /** 本次 Enable Trading 的连签序列（= NeedsApproval.missing，1~2 道）。 */
  readonly steps: ReadonlyArray<ApprovalStep>;
  /** 当前在签的 step（null=未在连签）——进度计数 = steps.indexOf(activeStep)。 */
  readonly activeStep: ApprovalStep | null;
  /** 最近连签错误（说明窗内展示 + 允许重试）。 */
  readonly enableError: Error | null;
}

export function useTradingReadiness(): TradingReadiness {
  const { state, enable, enableTrading } = useAccountContext();
  const status = useSessionTradingGateKind();

  return {
    status,
    enableTrading,
    isEnabling: enable.pending,
    // 只有真差授权才有连签序列。
    steps: status === "NeedsEnableTrading" && state.kind === "NeedsApproval" ? state.missing : [],
    activeStep: enable.step,
    enableError: enable.error,
  };
}
