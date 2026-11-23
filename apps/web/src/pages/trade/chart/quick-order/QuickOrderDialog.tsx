import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type { PerpMarket, QuickOrderTicket, QuickOrderTicketMode } from "@sigla/perps";
import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { NumberField } from "@sigla/uikit/ui/number-field";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

interface QuickOrderDialogProps {
  readonly market: PerpMarket;
  readonly ticket: QuickOrderTicket | null;
  readonly canSubmit: boolean;
  readonly isSubmitting: boolean;
  readonly portalContainer?: HTMLElement | null | undefined;
  readonly onChange: (patch: Partial<QuickOrderTicket>) => void;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
}

export function QuickOrderDialog({
  market,
  ticket,
  canSubmit,
  isSubmitting,
  portalContainer,
  onChange,
  onClose,
  onSubmit,
}: QuickOrderDialogProps): JSX.Element {
  const { t } = useLingui();

  return (
    <Dialog
      open={ticket !== null}
      onOpenChange={(open) => {
        if (!open && !isSubmitting) onClose();
      }}
    >
      <DialogContent
        draggable={false}
        {...(portalContainer !== undefined ? { portalContainer } : {})}
        data-testid="quick-order-dialog"
        showCloseButton={!isSubmitting}
        onEscapeKeyDown={(event) => {
          if (isSubmitting) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (isSubmitting) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            <Trans>Place Order</Trans>
          </DialogTitle>
        </DialogHeader>
        {ticket && (
          <div className="flex flex-col gap-3">
            <Tabs
              value={ticket.side}
              onValueChange={(value) => {
                onChange({ side: value as QuickOrderTicket["side"] });
              }}
            >
              <TabsList variant="secondary" className="w-full">
                <TabsTrigger
                  value="buy"
                  className="group-data-[variant=secondary]/tabs-list:data-[state=active]:border-long/40 group-data-[variant=secondary]/tabs-list:data-[state=active]:bg-long/15 group-data-[variant=secondary]/tabs-list:data-[state=active]:text-long"
                >
                  <Trans>Buy</Trans>
                </TabsTrigger>
                <TabsTrigger
                  value="sell"
                  className="group-data-[variant=secondary]/tabs-list:data-[state=active]:border-short/40 group-data-[variant=secondary]/tabs-list:data-[state=active]:bg-short/15 group-data-[variant=secondary]/tabs-list:data-[state=active]:text-short"
                >
                  <Trans>Sell</Trans>
                </TabsTrigger>
              </TabsList>
            </Tabs>

            {ticket.mode === "triggerMarket" ? (
              <div className="text-muted-foreground text-body-lg font-medium">
                <Trans>Trigger Market</Trans>
              </div>
            ) : (
              <Tabs
                value={ticket.mode}
                onValueChange={(value) => {
                  onChange({ mode: value as QuickOrderTicketMode });
                }}
              >
                <TabsList variant="line">
                  <TabsTrigger value="limit">
                    <Trans>Limit</Trans>
                  </TabsTrigger>
                  <TabsTrigger value="triggerLimit">
                    <Trans>Trigger Limit</Trans>
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            )}

            {ticket.mode !== "limit" && (
              <NumberField
                parse="strict-decimal"
                label={t`Trigger Price (Mark)`}
                value={ticket.triggerPrice}
                testid="quick-trigger-price"
                onChange={(triggerPrice) => {
                  onChange({ triggerPrice });
                }}
                correct={(value) => market.roundToValidTick(value, ticket.side)}
                display={(value) => market.roundToValidTick(value, ticket.side)}
                suffix={<Trans>USDC</Trans>}
              />
            )}
            {ticket.mode !== "triggerMarket" && (
              <NumberField
                parse="strict-decimal"
                label={t`Price`}
                value={ticket.price}
                testid="quick-limit-price"
                onChange={(price) => {
                  onChange({ price });
                }}
                correct={(value) => market.roundToValidTick(value, ticket.side)}
                display={(value) => market.roundToValidTick(value, ticket.side)}
                suffix={<Trans>USDC</Trans>}
              />
            )}
            <NumberField
              parse="strict-decimal"
              label={t`Amount`}
              value={ticket.amount}
              testid="quick-order-amount"
              onChange={(amount) => {
                onChange({ amount });
              }}
              correct={(value) => market.formatSize(value)}
              display={(value) => market.formatSizeForInput(value)}
              suffix={market.coin}
            />

            {ticket.side === "buy" ? (
              <BuyButton
                type="button"
                className="w-full"
                loading={isSubmitting}
                disabled={!canSubmit}
                onClick={onSubmit}
              >
                <Trans>Buy / Long</Trans>
              </BuyButton>
            ) : (
              <SellButton
                type="button"
                className="w-full"
                loading={isSubmitting}
                disabled={!canSubmit}
                onClick={onSubmit}
              >
                <Trans>Sell / Short</Trans>
              </SellButton>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
