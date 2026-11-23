import { createElement, Fragment, useCallback, type ReactNode } from "react";

import { deriveTradingIntentGate } from "../../domain/tradingReadiness";
import { useEnableTrading } from "../hooks/useEnableTrading";
import {
  useEnableTradingExplainer,
  type EnableTradingExplainerProps,
} from "../hooks/useEnableTradingExplainer";
import { useTradingIntentGate } from "../hooks/useTradingIntentGate";
import { useAccountContext } from "./accountContext";
import { TradingWriteIntentAdapterProvider } from "./tradingWriteIntentContext";

export function TradingWriteIntentProvider({
  children,
  onOpenDeposit,
  renderExplainer,
}: {
  children: ReactNode;
  onOpenDeposit?: (() => void) | undefined;
  renderExplainer: (props: EnableTradingExplainerProps) => ReactNode;
}) {
  const gate = useTradingIntentGate();
  const enableTrading = useEnableTrading();
  const account = useAccountContext();
  const { connect, session } = account;
  const explainer = useEnableTradingExplainer(
    enableTrading.run,
    enableTrading.cancel,
    enableTrading.signsSilently,
    enableTrading.steps,
    {
      activeStep: enableTrading.step,
      phase: enableTrading.phase,
      isPending: enableTrading.isPending,
      error: enableTrading.error,
      needsDeposit: enableTrading.needsDeposit,
      onOpenDeposit,
    },
  );
  const openEnableTradingExplainer = explainer.requestEnableTrading;

  const requestEnableTrading = useCallback(() => {
    if (gate.kind === "NeedsEnableTrading") openEnableTradingExplainer();
  }, [gate.kind, openEnableTradingExplainer]);

  const guard = useCallback((): boolean => {
    const current = session ? deriveTradingIntentGate(session.getSnapshot().state) : gate;
    if (current.canSubmit) return true;
    if (current.kind === "NotReady") connect();
    else if (current.kind === "NeedsEnableTrading") openEnableTradingExplainer();
    return false;
  }, [connect, gate, openEnableTradingExplainer, session]);
  const captureReadiness = () => {
    const initial = session?.getSnapshot().state;
    let valid = true;
    const check = () => {
      const current = session?.getSnapshot().state;
      if (
        initial?.kind !== "Ready" ||
        current?.kind !== "Ready" ||
        current.masterAddress !== initial.masterAddress ||
        current.agentAddress !== initial.agentAddress
      )
        valid = false;
    };
    const release = session?.subscribe(check) ?? (() => undefined);
    return {
      isCurrent: () => {
        if (session) check();
        return valid;
      },
      release,
    };
  };
  return createElement(
    TradingWriteIntentAdapterProvider,
    { gateKind: gate.kind, guard, requestEnableTrading, connect, captureReadiness },
    createElement(Fragment, null, children, renderExplainer(explainer.explainerProps)),
  );
}
