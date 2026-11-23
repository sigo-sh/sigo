/**
 * `ScaleLadderSummary` —— Scale 分批阶梯摘要（替代 Scale 模式下的 OrderFooter）。
 *
 * 首末腿 / 总名义价值 / 所需保证金由 Order Ticket 投影提供（结构非法 → 各行 —）；
 * 行集对齐官方，不出子单数与价格步长。任一子单名义价值 < $10 时显警示——**不硬拦**（见 PRD §D2），
 * 让用户在整笔 bulk 被 HL 拒前知情。组件只读投影并用 `PerpMarket.format*` 格式化。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { useOrderTicketSelection, type PerpMarket, type ScaleSuborder } from "@sigla/perps";
import {
  formatOfficialQuote,
  formatRatioPercent,
  safeBNNullable,
  withThousands,
} from "@sigla/shared-kernel";

import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

const DASH = "--";
/** 减仓单不占用保证金，与官方 / 限价 footer / mobile Scale 同口径（ADR-0107 Addendum B4，SIGLA-1334）。 */
const NOT_APPLICABLE = "N/A";

function formatRate(rate: string | undefined): string {
  const parsed = safeBNNullable(rate);
  return parsed === null ? DASH : `${withThousands(formatRatioPercent(parsed, 4))}%`;
}

function formatScaleLegText(market: PerpMarket, leg: ScaleSuborder): string {
  const size = market.formatSizeFormatted(leg.size);
  // leg.price 由 scaleLadder 计算器量化到合法 tick（提交同源）；这里只补尾零 + 千分位。
  const price = market.formatOfficialPriceFormattedForDisplay(leg.price, leg.price);
  return `${size} ${market.coin} @ ${price} USDC`;
}

function Row({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="flex items-center justify-between" role="group" aria-label={label}>
      <span className="text-muted-foreground">{label}</span>
      <span className="text-muted-foreground">{value}</span>
    </div>
  );
}

export function ScaleLadderSummary({ market }: { market: PerpMarket }): JSX.Element {
  const { t } = useLingui();
  const { ticket } = usePerpsOrderTicketContext();
  const selectedSide = useOrderTicketSelection(ticket, (view) => view.fields.side);
  const fields = useOrderTicketSelection(ticket, (view) => ({
    feeRates: view.fields.feeRates,
    ladder: view.fields.scalePreview?.ladder,
  }));
  // Margin Required 读内核逐侧 footer cell（唯一规则实现），不自算——与官方 / 限价 footer / mobile Scale 同源。
  const marginRequired = useOrderTicketSelection(
    ticket,
    (view) => view[selectedSide].footer.marginRequired,
  );
  const ladder = fields.ladder;

  const first = ladder?.suborders[0];
  const last = ladder?.suborders[ladder.suborders.length - 1];
  const marginRequiredText = !ladder?.valid
    ? DASH
    : marginRequired.kind === "value"
      ? `${formatOfficialQuote(marginRequired.value.amount)} USDC`
      : marginRequired.kind === "notApplicable"
        ? NOT_APPLICABLE
        : DASH;

  return (
    <div className="text-label flex flex-col gap-1.5 px-3 pb-3">
      {/* Scale Ladder 抬头行已删：dot+label 与上方订单类型下拉重复，无信息量（纯装饰）。
          子单数 / 价格步长两行已删：前者是上方输入框的回显，后者官方摘要没有。
          `ScaleLadder.priceStep` 字段保留（阶梯的领域概念，非孤儿）。 */}
      <Row
        label={t`Start`}
        value={ladder?.valid && first ? formatScaleLegText(market, first) : DASH}
      />
      <Row label={t`End`} value={ladder?.valid && last ? formatScaleLegText(market, last) : DASH} />
      <Row
        label={t`Order Value`}
        value={ladder?.valid ? `${formatOfficialQuote(ladder.totalNotional)} USDC` : DASH}
      />
      <Row label={t`Margin Required`} value={marginRequiredText} />
      <Row
        label={t`Fees`}
        value={`${formatRate(fields.feeRates?.takerRate)} / ${formatRate(fields.feeRates?.makerRate)}`}
      />
      {ladder?.belowMinNotional && (
        <div className="text-destructive flex items-center justify-end pt-0.5">
          <Trans>Smallest order must have minimum value of 10 USDC.</Trans>
        </div>
      )}
    </div>
  );
}
