/**
 * useEnableTrading —— Enable Trading **连签流程**（account headless，ADR-0108 决策 2）。
 *
 * 与门裁决（`useTradingIntentGate`）分家的另一半：只由授权 UI 消费（账户面 CTA、说明窗、
 * 下单门 Onboarding CTA、充值弹窗宿主、mobile 授权面板），写入口不该看见这些成员。
 * 编排唯一真源在 `AuthSession.enableTrading()`，本 hook 只做快照选择 + 能力派生。
 */
import type { WalletOperationPhase } from "../../application/walletSigner";
import type { ApprovalStep } from "../../domain/onboarding";
import { signsSilently as walletSignsSilently } from "../../domain/walletCapabilities";
import { classifyWalletError } from "../../domain/walletError";
import { useAccountContext } from "../providers/accountContext";

export type EnableTradingStep = "idle" | ApprovalStep;

export interface EnableTradingFlow {
  /** 本次 Enable Trading 要签的授权序列；说明窗展示与按钮进度共用同一真源。 */
  readonly steps: ReadonlyArray<ApprovalStep>;
  /** 当前在签的 step（idle = 未在连签）。 */
  readonly step: EnableTradingStep;
  /** 当前授权 operation 的真实生命周期（null = 未在执行）。 */
  readonly phase: WalletOperationPhase | null;
  readonly isPending: boolean;
  readonly error: Error | null;
  /** 最近一次失败是否为「需先充值」——说明窗据此改指向充值入口。 */
  readonly needsDeposit: boolean;
  /** 是否可静默签名——说明窗只据 capability 决定要不要提示钱包交互。 */
  readonly signsSilently: boolean;
  /** 按当前 missing 连签（委托 AuthSession 唯一真源）；返回是否全部成功。 */
  readonly run: () => Promise<boolean>;
  /** 放弃等钱包：只在等切链 / 等签名时生效，其余时刻 no-op（委托 AuthSession）。 */
  readonly cancel: () => void;
}

export function useEnableTrading(): EnableTradingFlow {
  const { state, masterWallet, enable, enableTrading, cancelEnableTrading } = useAccountContext();
  const steps: ReadonlyArray<ApprovalStep> = state.kind === "NeedsApproval" ? state.missing : [];
  const step: EnableTradingStep = enable.step ?? "idle";
  const silentSigning = masterWallet !== null && walletSignsSilently(masterWallet);
  const needsDeposit =
    enable.error !== null && classifyWalletError(enable.error) === "needsDeposit";

  return {
    step,
    phase: enable.phase,
    steps,
    isPending: enable.pending,
    error: enable.error,
    needsDeposit,
    signsSilently: silentSigning,
    run: enableTrading,
    cancel: cancelEnableTrading,
  };
}
