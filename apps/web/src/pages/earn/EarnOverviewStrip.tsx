import type { ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type { EarnOverview } from "@sigla/portfolio/shell";
import { maskBalance } from "@sigla/trade-settings";
import { StatTile, StatTileGroup } from "@sigla/uikit";
import { Tooltip, TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { useMaskBalances } from "@/account";

import { formatEarnUsd } from "./lend/earnSummaryFormat";

/** 带符号金额：>0 `+$x`、<0 `-$x`；未知沿用 `--`。 */
function formatSignedEarnUsd(value: BigNumber | undefined, locale: string): string {
  if (value === undefined) return formatEarnUsd(value, "desktop", locale);
  const formatted = formatEarnUsd(value.abs(), "desktop", locale);
  if (value.isPositive() && !value.isZero()) return `+${formatted}`;
  return value.isNegative() ? `-${formatted}` : formatted;
}

function OverviewItem({
  label,
  testId,
  value,
  signed = false,
  tooltip,
}: {
  readonly label: ReactNode;
  readonly testId: string;
  readonly value: BigNumber | undefined;
  /** 带符号着色（Earned all-time）：隐私模式打码并去掉涨跌色（ADR-0137 决策 3）。 */
  readonly signed?: boolean;
  readonly tooltip?: ReactNode;
}) {
  const { i18n } = useLingui();
  const maskBalances = useMaskBalances();
  const text = signed
    ? formatSignedEarnUsd(value, i18n.locale)
    : formatEarnUsd(value, "desktop", i18n.locale);
  const tone =
    signed && !maskBalances && value !== undefined && !value.isZero()
      ? value.isNegative()
        ? "text-short"
        : "text-long"
      : "text-foreground";
  const labelNode =
    tooltip === undefined ? (
      label
    ) : (
      <TooltipProvider delayDuration={0}>
        <Tooltip content={tooltip} delayDuration={0}>
          <span
            data-testid={`${testId}-label`}
            className="w-fit cursor-help underline decoration-dashed underline-offset-2"
          >
            {label}
          </span>
        </Tooltip>
      </TooltipProvider>
    );
  return (
    <StatTile
      data-testid="earn-overview-item"
      label={labelNode}
      value={
        <span data-testid={testId} className={tone}>
          {maskBalance(text, maskBalances)}
        </span>
      }
    />
  );
}

/** 收益汇总条：合计、累计收益与 Vaults / Staking / Lend 三块当前价值，登录后才渲染。 */
export function EarnOverviewStrip({ overview }: { readonly overview: EarnOverview }) {
  const { t } = useLingui();
  return (
    <StatTileGroup aria-label={t`Your earnings`}>
      <OverviewItem
        label={<Trans>Total in Earn</Trans>}
        testId="earn-overview-total"
        value={overview.total}
      />
      <OverviewItem
        label={<Trans>Earned all-time</Trans>}
        testId="earn-overview-earned"
        value={overview.earned}
        signed
        tooltip={
          <Trans>
            Vault PnL (realized + unrealized, vaults you currently hold) + staking delegation
            rewards + lend supply interest, all converted to USD at current prices.
          </Trans>
        }
      />
      <OverviewItem
        label={<Trans>Vaults</Trans>}
        testId="earn-overview-vaults"
        value={overview.vaults}
      />
      <OverviewItem
        label={<Trans>Staking</Trans>}
        testId="earn-overview-staking"
        value={overview.staking}
      />
      <OverviewItem label={<Trans>Lend</Trans>} testId="earn-overview-lend" value={overview.lend} />
    </StatTileGroup>
  );
}
