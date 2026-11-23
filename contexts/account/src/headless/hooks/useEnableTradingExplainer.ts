/**
 * useEnableTradingExplainer —— Enable Trading 说明窗的开关编排（account ui）。
 * CONTEXT「Enable Trading 说明窗」。
 *
 * **仅持有「说明窗开/关」UI 态——不自建 useEnableTrading。** 签名动作 `run` 由调用方传入
 * （下单门走 `gate.enableTrading`，popover 走 `useEnableTrading().run`），避免双实例化导致
 * 两份 mutation 状态、按钮进度对不上。
 *
 * **开窗只有一条路：用户主动点「开启交易」按钮 → `requestEnableTrading()`。**
 * 不在进入 NeedsEnableTrading（访问/刷新页面）时自动弹——阻塞式签名弹窗需用户表达意图后才出现。
 *
 * 确认后留在窗内承载签名进度；成功才自动关闭，失败在窗内展示错误并允许重试。
 *
 * **签名进行中也可随时关窗**（Esc / 点遮罩 / 关闭钮）：钱包侧请求撤不回，关窗只收起说明窗，连签在后台
 * 继续（single-flight，Enable Trading 入口按钮保持 loading）；期间再表达交易写意图重开窗，看到的是当前进度。
 * 关窗期间失败不再把窗弹回来——用户已表达「不看了」，重试走再次点入口。与 mobile `EnableTradingSheet`
 * 的下滑 / 遮罩关闭行为一致。
 *
 * **放弃等钱包**（非静默签名器停在等切链 / 等签名时，如等手机确认）：窗内「Cancel request」作废这次连签，钱包晚回的
 * 签名不会上链；窗留着回到可重新确认，并提示用户去钱包里拒掉那条旧请求。
 */
import { useState } from "react";

import type { WalletOperationPhase } from "../../application/walletSigner";
import type { ApprovalStep } from "../../domain/onboarding";

type ExplainerPresentationSession = "closed" | "clean" | "failed" | "cancelled";

export interface EnableTradingExplainerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: () => void;
  readonly signsSilently: boolean;
  readonly steps: ReadonlyArray<ApprovalStep>;
  readonly activeStep: "idle" | ApprovalStep;
  readonly phase: WalletOperationPhase | null;
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly needsDeposit: boolean;
  readonly onOpenDeposit?: (() => void) | undefined;
  /** 此刻能否放弃等钱包：非静默签名器、连签停在等切链 / 等签名时。 */
  readonly canCancel: boolean;
  readonly onCancel: () => void;
  /** 刚放弃了一次等待——钱包里那条旧请求可能还在，签了也不会生效。 */
  readonly cancelled: boolean;
}

export interface EnableTradingExplainerControl {
  /** CTA 点击入口：打开说明窗（不直接签名）。 */
  requestEnableTrading: () => void;
  /** 透传给 `<EnableTradingExplainer />` 的受控 props。 */
  explainerProps: EnableTradingExplainerProps;
}

export function useEnableTradingExplainer(
  run: () => Promise<boolean>,
  cancel: () => void,
  signsSilently: boolean,
  steps: EnableTradingExplainerProps["steps"],
  status: Pick<
    EnableTradingExplainerProps,
    "activeStep" | "phase" | "isPending" | "error" | "needsDeposit" | "onOpenDeposit"
  > = {
    activeStep: "idle",
    phase: null,
    isPending: false,
    error: null,
    needsDeposit: false,
  },
): EnableTradingExplainerControl {
  const [presentationSession, setPresentationSession] =
    useState<ExplainerPresentationSession>("closed");
  const [isConfirming, setIsConfirming] = useState(false);

  const isSubmitting = status.isPending || isConfirming;
  const open = presentationSession !== "closed";
  const showsAttemptResult = presentationSession === "failed";
  const canCancel =
    isSubmitting &&
    !signsSilently &&
    (status.phase === "switchingChain" || status.phase === "awaitingSignature");

  const close = () => {
    setPresentationSession("closed");
  };

  return {
    requestEnableTrading: () => {
      setPresentationSession((current) => (current === "closed" ? "clean" : current));
    },
    explainerProps: {
      open,
      onOpenChange: (next) => {
        if (next) setPresentationSession("clean");
        else close();
      },
      signsSilently,
      steps,
      activeStep: status.activeStep,
      phase: status.phase,
      isPending: isSubmitting,
      error: showsAttemptResult ? status.error : null,
      needsDeposit: showsAttemptResult && status.needsDeposit,
      onOpenDeposit: status.onOpenDeposit,
      canCancel,
      cancelled: presentationSession === "cancelled",
      onCancel: () => {
        setPresentationSession("cancelled");
        cancel();
      },
      onConfirm: () => {
        setPresentationSession("clean");
        setIsConfirming(true);
        void run()
          .then((succeeded) => {
            if (succeeded) close();
            // 签名中途被关窗 → 失败不重开；主动放弃 → 留在「已取消」；其余（含关后重开）才落失败态。
            else
              setPresentationSession((current) =>
                current === "closed" || current === "cancelled" ? current : "failed",
              );
          })
          .finally(() => {
            setIsConfirming(false);
          });
      },
    },
  };
}
