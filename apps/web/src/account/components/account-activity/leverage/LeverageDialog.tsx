import { useState, type JSX, type ReactElement } from "react";
import { Trans } from "@lingui/react/macro";

import { useMasterAddress, useTradingWriteEntryAction } from "@sigla/account";
import { useResolvedTradingMode, type PerpMarket } from "@sigla/perps";
import { withThousands } from "@sigla/shared-kernel";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@sigla/uikit/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@sigla/uikit/ui/drawer";
import { FlatButton, FlatDialogContent } from "@sigla/uikit/ui/flat";

import { useTradeLayoutMode } from "@/platform/trade/useTradeLayoutMode";

import { LeverageEditor } from "./LeverageEditor";
import { useLeverageForm } from "./useLeverageForm";

interface LeverageDialogProps {
  market: PerpMarket;
  trigger?: ReactElement;
}

export function LeverageDialog({ market, trigger }: LeverageDialogProps): JSX.Element {
  const isCompact = useTradeLayoutMode("perp") === "compact";
  const entryAction = useTradingWriteEntryAction();
  const address = useMasterAddress();
  const resolved = useResolvedTradingMode(market, address);
  const [isOpen, setIsOpen] = useState(false);
  const form = useLeverageForm({
    market,
    resolved,
    onClose: () => setIsOpen(false),
  });

  const handleOpenChange = (nextOpen: boolean): void => {
    if (nextOpen) {
      void entryAction.run().then((outcome) => {
        if (!outcome.ran) return;
        form.actions.reset();
        setIsOpen(true);
      });
      return;
    }
    if (!form.state.isPending) setIsOpen(false);
  };

  const selectedLeverage = form.state.isValid ? form.state.sliderValue : null;
  const maxPositionNotional =
    selectedLeverage === null ? null : market.maxPositionNotionalAtLeverage(selectedLeverage);
  const leverageSummary = (
    <>
      <div className="bg-fill-2 rounded-container text-label flex flex-col gap-2 px-3.5 py-3 leading-4">
        {maxPositionNotional !== null && (
          <div
            className="flex items-center justify-between gap-3"
            data-testid="leverage-max-position"
          >
            <span className="text-muted-foreground">
              <Trans>Max position size</Trans>
            </span>
            <span className="text-foreground tabular-nums">
              {/* eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 官方文案印整数美元（0dp），四门固定 2dp 覆盖不到；方向 HALF_UP 与镜像门同源 */}
              {`$${withThousands(maxPositionNotional.toFixed(0))}`}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">
            <Trans>Max leverage</Trans>
          </span>
          <span className="text-foreground tabular-nums">
            {market.maxLeverage}
            {"x"}
          </span>
        </div>
      </div>
      <p
        className="text-warning text-label leading-4.5 text-pretty"
        data-testid="leverage-risk-note"
      >
        <Trans>Note that setting a higher leverage increases the risk of liquidation.</Trans>
      </p>
    </>
  );

  const Trigger = isCompact ? DrawerTrigger : DialogTrigger;
  const Header = isCompact ? DrawerHeader : DialogHeader;
  const Title = isCompact ? DrawerTitle : DialogTitle;
  const Description = isCompact ? DrawerDescription : DialogDescription;
  const triggerElement = (
    <Trigger asChild>
      {trigger ?? (
        <FlatButton
          type="button"
          size="small"
          variant="secondary"
          className="flex-1"
          data-testid="leverage-btn"
        >
          {resolved.leverage}
          {"x"}
        </FlatButton>
      )}
    </Trigger>
  );
  const body = (
    <>
      <Header
        className={
          isCompact
            ? "px-0 pt-0 group-data-[vaul-drawer-direction=bottom]/drawer-content:text-left"
            : undefined
        }
      >
        <Title>
          <Trans>Adjust Leverage</Trans>
        </Title>
        <Description>
          <Trans>
            {market.displayName} · current leverage {resolved.leverage}x
          </Trans>
        </Description>
      </Header>
      <LeverageEditor
        summary={leverageSummary}
        state={{
          draft: form.state.draft,
          sliderValue: form.state.sliderValue,
          maxLeverage: market.maxLeverage,
          isDraftValid: form.state.isValid,
          isPending: form.state.isPending,
          canConfirm: form.state.canConfirm,
        }}
        actions={{
          onDraftChange: form.actions.changeDraft,
          onStep: form.actions.step,
          onBlur: form.actions.blur,
          onCancel: () => handleOpenChange(false),
          onConfirm: form.actions.submit,
        }}
      />
    </>
  );

  if (isCompact) {
    return (
      <Drawer open={isOpen} onOpenChange={handleOpenChange} dismissible={!form.state.isPending}>
        {triggerElement}
        <DrawerContent
          className="gap-3 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+16px)]"
          data-testid="leverage-dialog"
        >
          {body}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      {triggerElement}
      <FlatDialogContent
        showCloseButton={!form.state.isPending}
        // 稿:719：超高时弹窗内滚动（max-h = 视口 − 48）
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="leverage-dialog"
      >
        {body}
      </FlatDialogContent>
    </Dialog>
  );
}
