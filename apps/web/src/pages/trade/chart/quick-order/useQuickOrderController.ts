import { useState } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import type {
  PerpMarket,
  QuickOrderAction,
  QuickOrderSelection,
  QuickOrderTicket,
} from "@sigla/perps";
import { createQuickOrderTicket, resolveQuickOrderSelection } from "@sigla/perps/shell";
import { toast } from "@sigla/uikit/ui/sonner";
import type { ChartQuickOrderPoint } from "@sigla/widgets/tradingview";

import { useQuickOrderPreferencesController } from "./useQuickOrderPreferencesController";
import { useQuickOrderSubmission } from "./useQuickOrderSubmission";

interface UseQuickOrderControllerInput {
  readonly market: PerpMarket;
  readonly markPrice: string | undefined;
  readonly midPrice: string | undefined;
  readonly point: ChartQuickOrderPoint | null;
  readonly onDismissPoint: () => void;
}

export function useQuickOrderController({
  market,
  markPrice,
  midPrice,
  point,
  onDismissPoint,
}: UseQuickOrderControllerInput) {
  const { i18n } = useLingui();
  const [floatingAmount, setFloatingAmount] = useState("");
  const [ticket, setTicket] = useState<QuickOrderTicket | null>(null);
  const selection = point
    ? resolveQuickOrderSelection(market, String(point.rawPrice), markPrice)
    : null;
  const submission = useQuickOrderSubmission({
    market,
    markPrice,
    midPrice,
    floatingAmount,
    ticket,
    onFloatingSubmitted: () => {
      setFloatingAmount("");
    },
    onTicketSubmitted: () => {
      setTicket(null);
    },
  });
  const preferencesController = useQuickOrderPreferencesController({
    onDisable: () => {
      setFloatingAmount("");
      setTicket(null);
      onDismissPoint();
    },
    onFloatingDisable: () => {
      setFloatingAmount("");
    },
    onPlusDisable: onDismissPoint,
  });

  return {
    ...submission,
    ...preferencesController,
    floatingAmount,
    ticket,
    selection,
    setFloatingAmount,
    openSelectionTicket: (current: QuickOrderSelection, action: QuickOrderAction): void => {
      if (!submission.ensureTradingReady()) return;
      const next = createQuickOrderTicket(current, action);
      if (!next) return;
      setTicket(next);
      onDismissPoint();
    },
    copyPrice: (current: Exclude<QuickOrderSelection, { status: "invalid" }>): void => {
      void navigator.clipboard.writeText(current.price).then(
        () => {
          toast.success(i18n._(msg`Price copied`));
          onDismissPoint();
        },
        () => {
          toast.error(i18n._(msg`Could not copy price`));
        },
      );
    },
    updateTicket: (patch: Partial<QuickOrderTicket>): void => {
      setTicket((current) => (current ? { ...current, ...patch } : null));
    },
    closeTicket: (): void => {
      setTicket(null);
    },
  };
}
