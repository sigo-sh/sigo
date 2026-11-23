import { useEffect, type JSX } from "react";
import { useLingui } from "@lingui/react/macro";

import { useTradingGateKind } from "@sigla/account";
import { useChaseRunner } from "@sigla/perps";
import { useSpotChaseRunner } from "@sigla/spot";
import type { ChaseId } from "@sigla/trading-kernel";
import { formatReject } from "@sigla/trading-kernel/headless";
import { toast } from "@sigla/uikit/ui/sonner";

import { useActiveChaseCount } from "./useActiveChaseCount";

interface LifecycleChaseRunner {
  get(chaseId: ChaseId): { readonly status: "active" | "completed" | "stopped" } | undefined;
  stopAll(): void;
  subscribeFailures(
    listener: (notice: { readonly chaseId: ChaseId; readonly reason: string }) => void,
  ): () => void;
  subscribeTerminated(listener: (notice: { readonly chaseId: ChaseId }) => void): () => void;
}

/** Chase 的浏览器标签页生命周期提示；不在 headless 内核引用 window。 */
export function ChaseBrowserLifecycle(): JSX.Element | null {
  const runner = useChaseRunner();
  const spotRunner = useSpotChaseRunner();
  const activeCount = useActiveChaseCount();
  // 不是写入口（没有按钮），是「一旦不再能提交就停掉所有 chase」的生命周期观察者：
  // 门只给 kind（ADR-0108 决策 3），可提交 ⇔ Ready。
  const canTrade = useTradingGateKind() === "Ready";
  useStopChaseOnTradingLoss(canTrade, runner);
  useStopChaseOnTradingLoss(canTrade, spotRunner);
  useChaseBeforeUnloadWarning(activeCount > 0);
  useChaseFailureToast(runner);
  useChaseFailureToast(spotRunner);
  useChaseTerminatedToast(runner);
  useChaseTerminatedToast(spotRunner);
  return null;
}

function useChaseFailureToast(runner: LifecycleChaseRunner | null): void {
  const { i18n } = useLingui();
  useEffect(
    () =>
      runner?.subscribeFailures(({ chaseId, reason }) => {
        if (!runner.get(chaseId)) return;
        toast.error(formatReject(reason, i18n));
      }),
    [i18n, runner],
  );
}

/** 腿被外部撤掉/改掉触发的自动终止播报；与手动 Terminate 成功同一句文案（复用同一条译文）。 */
function useChaseTerminatedToast(runner: LifecycleChaseRunner | null): void {
  const { t } = useLingui();
  useEffect(
    () => runner?.subscribeTerminated(() => toast.success(t`Chase order terminated.`)),
    [runner, t],
  );
}

function useStopChaseOnTradingLoss(canTrade: boolean, runner: LifecycleChaseRunner | null): void {
  useEffect(() => {
    if (!canTrade) runner?.stopAll();
  }, [canTrade, runner]);
}

function useChaseBeforeUnloadWarning(hasActive: boolean): void {
  useEffect(() => {
    if (!hasActive) return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasActive]);
}
