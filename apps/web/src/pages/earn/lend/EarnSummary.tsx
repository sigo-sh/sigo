import type { ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { formatEarnHealthFactor } from "@sigla/lending/shell";
import { maskBalance } from "@sigla/trade-settings";
import { Button } from "@sigla/uikit/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@sigla/uikit/ui/card";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import { useMaskBalances } from "@/account";

import { formatEarnUsd } from "./earnSummaryFormat";

interface EarnSummaryItemProps {
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly tooltip?: ReactNode;
}

function EarnSummaryItem({ label, value, tooltip }: EarnSummaryItemProps) {
  const labelElement = <span data-testid="earn-summary-label">{label}</span>;

  return (
    <Card data-testid="earn-summary-item" className="min-w-0 gap-2 py-4 sm:py-5">
      <CardHeader className="min-w-0 px-4 sm:px-5">
        <CardTitle>
          <span className="text-muted-foreground text-label block min-w-0 leading-4 font-medium">
            {tooltip === undefined ? (
              labelElement
            ) : (
              <Tooltip content={tooltip} delayDuration={0}>
                <Button type="button" variant="link" size="small" className="max-w-full">
                  {labelElement}
                </Button>
              </Tooltip>
            )}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="min-w-0 px-4 sm:px-5">
        <div className="text-foreground text-title-lg sm:text-headline min-w-0 truncate font-mono leading-6 font-semibold tabular-nums">
          {value}
        </div>
      </CardContent>
    </Card>
  );
}

function ResponsiveUsd({
  testId,
  value,
}: {
  readonly testId: string;
  readonly value: BigNumber | undefined;
}) {
  const { i18n } = useLingui();
  const maskBalances = useMaskBalances();
  return (
    <>
      <span data-testid={`${testId}-desktop`} className="hidden lg:inline">
        {maskBalance(formatEarnUsd(value, "desktop", i18n.locale), maskBalances)}
      </span>
      <span data-testid={`${testId}-compact`} className="lg:hidden">
        {maskBalance(formatEarnUsd(value, "compact", i18n.locale), maskBalances)}
      </span>
    </>
  );
}

export interface EarnSummaryProps {
  readonly healthFactorPercent: BigNumber | undefined;
  readonly totalSuppliedUsdc: BigNumber | undefined;
  readonly totalBorrowedUsdc: BigNumber | undefined;
}

export function EarnSummary({
  healthFactorPercent,
  totalSuppliedUsdc,
  totalBorrowedUsdc,
}: EarnSummaryProps) {
  const { t } = useLingui();

  return (
    <section aria-label={t`Earn account summary`} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <EarnSummaryItem
        label={<Trans>Your Health Factor</Trans>}
        value={
          <span data-testid="earn-summary-health-factor">
            {formatEarnHealthFactor(healthFactorPercent)}
          </span>
        }
        tooltip={
          <Trans>
            Account Value weighted by LTV / Borrowed Amount. If this number is below 100%, the
            account cannot borrow more.
          </Trans>
        }
      />
      <EarnSummaryItem
        label={<Trans>Your Total Supplied</Trans>}
        value={<ResponsiveUsd testId="earn-summary-total-supplied" value={totalSuppliedUsdc} />}
      />
      <EarnSummaryItem
        label={<Trans>Your Total Borrowed</Trans>}
        value={<ResponsiveUsd testId="earn-summary-total-borrowed" value={totalBorrowedUsdc} />}
      />
    </section>
  );
}
