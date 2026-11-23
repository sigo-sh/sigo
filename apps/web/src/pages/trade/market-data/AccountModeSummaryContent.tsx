import { useEffect, useRef } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type { AccountModeSummary } from "@sigla/portfolio";
import {
  formatOfficialQuote,
  formatPercent,
  formatRatioPercent,
  withThousands,
} from "@sigla/shared-kernel";
import { BALANCE_MASK } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit";
import { FlatButton } from "@sigla/uikit/ui/flat";
import { Icon } from "@sigla/uikit/ui/icon";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import ratioGaugeHighIcon from "@/assets/icons/account-ratio-gauge-high.svg";
import ratioGaugeNormalIcon from "@/assets/icons/account-ratio-gauge-normal.svg";

const MIN_DISPLAYED_PNL = "0.005";

interface SummaryRow {
  readonly testId?: string;
  readonly label: string;
  readonly tooltip?: string;
  readonly value: BigNumber | undefined;
  readonly format: "usd" | "pnl" | "ratio" | "leverage";
  readonly riskLevel?: "normal" | "high" | undefined;
  readonly riskLabel?: string;
  readonly showRiskIcon?: boolean;
  readonly flashOnChange?: boolean;
}

function SummaryRowLabel({ row }: { row: SummaryRow }) {
  const labelTone = "text-muted-foreground min-w-0 shrink";
  if (row.tooltip === undefined)
    return <span className={cn(labelTone, "text-label leading-4 font-normal")}>{row.label}</span>;
  return (
    // 浮层整体（含 px-3 + border，border-box）上限 400px，以官方 testnet 实测为准；短文案仍自适应。
    // 覆盖 uikit 快捷形态默认的 max-w-[300px]，字号 / 行高仍是 uikit Tooltip 默认档
    <Tooltip content={row.tooltip} className="max-w-[400px]" delayDuration={0}>
      <FlatButton
        type="button"
        variant="ghost"
        size="small"
        className={cn(
          labelTone,
          "h-auto cursor-help rounded-none p-0 underline decoration-dashed underline-offset-2 hover:bg-transparent hover:text-inherit",
        )}
      >
        {row.label}
      </FlatButton>
    </Tooltip>
  );
}

function isDisplayedPnlZero(value: BigNumber): boolean {
  return value.abs().isLessThan(MIN_DISPLAYED_PNL);
}

function isMoneyFormat(format: SummaryRow["format"]): boolean {
  return format === "pnl" || format === "usd";
}

function formatRowValue(row: SummaryRow, hideBalances: boolean): string {
  if (row.value === undefined) return "--";
  if (isMoneyFormat(row.format) && hideBalances) return BALANCE_MASK;
  if (row.format === "ratio") return `${withThousands(formatRatioPercent(row.value, 2))}%`;
  if (row.format === "leverage") return `${withThousands(formatPercent(row.value, 2))}x`;
  if (row.format === "pnl" && isDisplayedPnlZero(row.value)) return `$${formatOfficialQuote(0)}`;
  // 账户摘要（Account Value / Margin Used / PnL…）是只读对账列 → 镜像权威值门（HALF_UP）；
  // 符号在 `$` 外侧，套不上 withQuoteSign，故绝对值进门、符号手拼。
  const sign = row.value.isNegative() ? "-" : "";
  return `${sign}$${formatOfficialQuote(row.value.abs())}`;
}

function SummaryRowValue({ row, hideBalances }: { row: SummaryRow; hideBalances: boolean }) {
  const previousValue = useRef<BigNumber | undefined>(undefined);
  const valueElement = useRef<HTMLSpanElement>(null);
  const displayValue = formatRowValue(row, hideBalances);

  useEffect(() => {
    const element = valueElement.current;
    const previous = previousValue.current;
    previousValue.current = row.value;
    if (!row.flashOnChange || element === null || previous === undefined || row.value === undefined)
      return;

    const comparison = row.value.comparedTo(previous) ?? 0;
    if (comparison === 0) return;

    element.classList.remove("account-value-increase-flash", "account-value-decrease-flash");
    element.classList.add(
      comparison > 0 ? "account-value-increase-flash" : "account-value-decrease-flash",
    );
    // 同名 CSS animation 连续重加会复用旧 timeline；通过 WAAPI 归零，保证每次实际变化都重播。
    const animation = element.getAnimations?.()[0];
    animation?.cancel();
    animation?.play();
  }, [row.flashOnChange, row.value]);

  if (!row.flashOnChange) return displayValue;
  return <span ref={valueElement}>{displayValue}</span>;
}

function SummaryRows({
  rows,
  hideBalances,
}: {
  rows: ReadonlyArray<SummaryRow>;
  hideBalances: boolean;
}) {
  return (
    <div className="flex flex-col gap-2">
      {rows.map((row) => (
        <div
          key={row.label}
          className="flex items-center justify-between gap-3"
          data-testid="trade-account-summary-row"
        >
          <SummaryRowLabel row={row} />
          <span
            data-testid={row.testId === undefined ? undefined : `account-summary-${row.testId}`}
            className={cn(
              "text-foreground text-label flex min-w-0 items-center gap-1 truncate text-right leading-4 font-normal",
              row.riskLevel === "normal" && "text-long",
              row.riskLevel === "high" && "text-short",
              row.format === "pnl" &&
                !hideBalances &&
                row.value !== undefined &&
                !isDisplayedPnlZero(row.value) &&
                (row.value.isNegative() ? "text-short" : "text-long"),
            )}
          >
            {row.showRiskIcon && (
              <Icon
                aria-hidden="true"
                className="shrink-0"
                data-testid="account-ratio-risk-icon"
                // 官方二态 gauge：>80% 指针右倾转红，其余（含未知）指针左倾青绿
                icon={row.riskLevel === "high" ? ratioGaugeHighIcon : ratioGaugeNormalIcon}
              />
            )}
            {row.riskLabel !== undefined && <span className="sr-only">{row.riskLabel}</span>}
            <SummaryRowValue row={row} hideBalances={hideBalances} />
          </span>
        </div>
      ))}
    </div>
  );
}

export function AccountModeSummaryContent({
  summary,
  hideBalances,
}: {
  summary: AccountModeSummary;
  hideBalances: boolean;
}) {
  const { t } = useLingui();

  if (summary.kind === "loading")
    return (
      <p className="text-muted-foreground">
        <span data-testid="account-summary-loading">
          <Trans>Loading account mode…</Trans>
        </span>
      </p>
    );
  if (summary.kind === "unavailable")
    return (
      <p className="text-muted-foreground">
        <span data-testid="account-summary-unavailable">
          <Trans>Account summary unavailable</Trans>
        </span>
      </p>
    );

  if (summary.kind === "unified") {
    const riskLabel =
      summary.unifiedAccountRiskLevel === "high"
        ? t`High risk`
        : summary.unifiedAccountRiskLevel === "normal"
          ? t`Normal risk`
          : undefined;
    const rows: ReadonlyArray<SummaryRow> = [
      {
        label: t`Unified Account Ratio`,
        tooltip: t`Represents the risk of portfolio liquidation. When the value is greater than 95%, your portfolio may be liquidated.`,
        value: summary.unifiedAccountRatio,
        format: "ratio",
        riskLevel: summary.unifiedAccountRiskLevel,
        ...(riskLabel === undefined ? {} : { riskLabel }),
        showRiskIcon: true,
      },
      {
        label: t`Portfolio Value`,
        testId: "portfolio-value",
        value: summary.portfolioValueUsdc,
        format: "usd",
        flashOnChange: true,
      },
      { label: t`Unrealized PNL`, value: summary.unrealizedPnlUsdc, format: "pnl" },
      {
        label: t`Perps Maintenance Margin`,
        tooltip: t`The minimum portfolio value required to keep your cross positions open`,
        value: summary.perpsMaintenanceMarginUsdc,
        format: "usd",
      },
      {
        label: t`Unified Account Leverage`,
        tooltip: t`Unified Account Leverage = Total Cross Positions Value / Total Collateral Balance.`,
        value: summary.unifiedAccountLeverage,
        format: "leverage",
      },
    ];
    // 官方 rail 标题「Unified Account Summary」不再单列（面板标题条已是「Account」，稿只有一层标题；
    // 首行「Unified Account Ratio」已足以标明风险模型）。
    return <SummaryRows key={summary.kind} rows={rows} hideBalances={hideBalances} />;
  }

  if (summary.kind === "portfolioMargin") {
    const riskLabel =
      summary.portfolioMarginRiskLevel === "high"
        ? t`High risk`
        : summary.portfolioMarginRiskLevel === "normal"
          ? t`Normal risk`
          : undefined;
    const rows: ReadonlyArray<SummaryRow> = [
      {
        label: t`Portfolio Margin Ratio`,
        tooltip: t`Represents the risk of portfolio liquidation. When the value is greater than 95%, your portfolio may be liquidated.`,
        value: summary.portfolioMarginRatio,
        format: "ratio",
        riskLevel: summary.portfolioMarginRiskLevel,
        ...(riskLabel === undefined ? {} : { riskLabel }),
        showRiskIcon: true,
      },
      {
        label: t`Portfolio Value`,
        testId: "portfolio-value",
        value: summary.portfolioValueUsdc,
        format: "usd",
        flashOnChange: true,
      },
      { label: t`Unrealized PNL`, value: summary.unrealizedPnlUsdc, format: "pnl" },
      {
        label: t`Borrow Cap Used`,
        tooltip: t`When this value is 100%, further collateral will not contribute to portfolio margin`,
        value: summary.borrowCapUsed,
        format: "ratio",
      },
      {
        label: t`Perps Maintenance Margin`,
        tooltip: t`The minimum portfolio value required to keep your cross positions open`,
        value: summary.perpsMaintenanceMarginUsdc,
        format: "usd",
      },
      {
        label: t`Portfolio Account Leverage`,
        tooltip: t`Portfolio Account Leverage = Total Cross Positions Value / LTV-adjusted Portfolio Value.`,
        value: summary.portfolioAccountLeverage,
        format: "leverage",
      },
    ];
    return <SummaryRows key={summary.kind} rows={rows} hideBalances={hideBalances} />;
  }

  const crossMarginRiskLabel =
    summary.crossMarginRiskLevel === "high"
      ? t`High risk`
      : summary.crossMarginRiskLevel === "normal"
        ? t`Normal risk`
        : undefined;
  const equityRows: ReadonlyArray<SummaryRow> = [
    {
      label: t`Spot`,
      testId: "manual-spot",
      value: summary.spotEquityUsdc,
      format: "usd",
      flashOnChange: true,
    },
    {
      label: t`Perps`,
      testId: "manual-perps",
      tooltip: t`Balance + Unrealized PNL (approximate account value if all positions were closed)`,
      value: summary.perpsEquityUsdc,
      format: "usd",
      flashOnChange: true,
    },
  ];
  const perpsRows: ReadonlyArray<SummaryRow> = [
    {
      label: t`Balance`,
      tooltip: t`Total Net Transfers + Total Realized Profit + Total Net Funding Fees`,
      value: summary.perpsBalanceUsdc,
      format: "usd",
    },
    { label: t`Unrealized PNL`, value: summary.unrealizedPnlUsdc, format: "pnl" },
    {
      label: t`Cross Margin Ratio`,
      tooltip: t`Maintenance Margin / Portfolio Value. Your cross positions will be liquidated if Margin Ratio reaches 100%.`,
      value: summary.crossMarginRatio,
      format: "ratio",
      riskLevel: summary.crossMarginRiskLevel,
      ...(crossMarginRiskLabel === undefined ? {} : { riskLabel: crossMarginRiskLabel }),
    },
    {
      label: t`Maintenance Margin`,
      tooltip: t`The minimum portfolio value required to keep your cross positions open`,
      value: summary.maintenanceMarginUsdc,
      format: "usd",
    },
    {
      label: t`Cross Account Leverage`,
      tooltip: t`Cross Account Leverage = Total Cross Positions Value / Cross Account Value.`,
      value: summary.crossAccountLeverage,
      format: "leverage",
    },
  ];
  // 分离账户是两组（Spot / Perps 权益 + Perps 风险），分区小标题保留，与官方 rail 同名。
  return (
    <>
      <h3 className="text-foreground text-label leading-4 font-semibold">
        <Trans>Account Equity</Trans>
      </h3>
      <SummaryRows key="manual-equity" rows={equityRows} hideBalances={hideBalances} />
      <h3 className="text-foreground text-label pt-1 leading-4 font-semibold">
        <Trans>Perps Overview</Trans>
      </h3>
      <SummaryRows key="manual-perps" rows={perpsRows} hideBalances={hideBalances} />
    </>
  );
}
