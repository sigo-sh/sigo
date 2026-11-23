/**
 * OutcomePositionCard —— outcome 交易面下单区下方的「Your position」卡（jojo 稿 09-29，占 perp / spot
 * 账户摘要的槽位）。只看当前市场、当前所选侧那一个 token 的持仓——与盘口 / 表单的「卖出 = 卖所持份额」
 * 同一视角；数值全来自 `@sigla/outcome` 的持仓读模型（与账户活动 Outcomes 表同源）。
 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import { useMasterAddress } from "@sigla/account";
import {
  useActiveOutcomeMarket,
  useOutcomeOrderTicketSelection,
  useOutcomePositions,
  type OutcomePosition,
} from "@sigla/outcome";
import { outcomeSideLabels } from "@sigla/outcome/shell";
import { ACTIVE_MARKET_DATA_DEMAND, formatOfficialQuote } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit/lib/utils";

import { useOptionalOutcomeOrderTicketContext } from "./OutcomeOrderTicketContext";

const MISSING_VALUE = "—";

export function OutcomePositionCard({ className }: { className?: string }): JSX.Element {
  const address = useMasterAddress();
  const { market } = useActiveOutcomeMarket(ACTIVE_MARKET_DATA_DEMAND);
  const ticketContext = useOptionalOutcomeOrderTicketContext();
  const { positions, isLoading } = useOutcomePositions(address, ACTIVE_MARKET_DATA_DEMAND);

  const om = market?.outcomeMarket;
  const ticketSide = useOutcomeOrderTicketSelection(
    ticketContext?.ticket,
    ({ fields }) => fields.outcomeSide,
  );
  const outcomeSide = ticketSide ?? market?.side ?? "yes";
  const token = om?.tokenIdFor(outcomeSide);
  const position = positions.find((row) => row.token === token && row.size.gt(0));
  const sideLabels = outcomeSideLabels(market?.slot.sides);
  const sideLabel = sideLabels[outcomeSide] ?? position?.sideLabel;

  return (
    <section
      data-testid="outcome-position-card"
      className={cn("trade-card flex min-h-40 min-w-0 flex-1 flex-col", className)}
    >
      <div className="border-border text-label flex h-10 shrink-0 items-center justify-between gap-2 border-b px-3">
        <h2 className="text-foreground font-normal">
          <Trans>Your position</Trans>
        </h2>
        {position && market && (
          <span className="bg-success/15 text-success rounded-control px-1.5 py-0.5 leading-4 whitespace-nowrap">
            {sideLabel ? `${sideLabel} · ${market.slot.name}` : market.slot.name}
          </span>
        )}
      </div>

      {position && om ? (
        <dl className="text-label m-0 flex flex-col gap-2 p-3">
          <PositionRow label={<Trans>Shares</Trans>}>
            {om.formatSizeForDisplay(position.size)}
          </PositionRow>
          <PositionRow label={<Trans>Avg. price</Trans>}>
            {position.entryPrice ? om.formatOfficialPrice(position.entryPrice) : MISSING_VALUE}
          </PositionRow>
          <PositionRow label={<Trans>Mark price</Trans>}>
            {position.markPrice ? om.formatOfficialPrice(position.markPrice) : MISSING_VALUE}
          </PositionRow>
          <PositionRow label={<Trans>Value</Trans>}>
            {position.positionValue
              ? `${formatOfficialQuote(position.positionValue)} ${om.quoteToken}`
              : MISSING_VALUE}
          </PositionRow>
          <PositionRow label={<Trans>PNL</Trans>} className={pnlToneClass(position.pnl)}>
            {position.pnl ? `${signedQuote(position.pnl)} ${om.quoteToken}` : MISSING_VALUE}
          </PositionRow>
        </dl>
      ) : (
        !isLoading && (
          <p className="text-muted-foreground text-label m-0 flex flex-1 items-center justify-center px-3 py-4 text-center">
            <Trans>No position in this market</Trans>
          </p>
        )
      )}
    </section>
  );
}

function PositionRow({
  label,
  className,
  children,
}: {
  label: ReactNode;
  className?: string | undefined;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("text-foreground m-0 tabular-nums", className)}>{children}</dd>
    </div>
  );
}

/** 稿：盈利带 `+`、亏损带 `-`，金额取绝对值走镜像门。 */
function signedQuote(value: NonNullable<OutcomePosition["pnl"]>): string {
  return `${value.isNegative() ? "-" : "+"}${formatOfficialQuote(value.abs())}`;
}

function pnlToneClass(pnl: OutcomePosition["pnl"]): string | undefined {
  if (pnl === null || pnl.isZero()) return undefined;
  return pnl.isPositive() ? "text-long" : "text-short";
}
