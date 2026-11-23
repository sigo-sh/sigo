/**
 * `OrderFooter` —— 下单面板底部方向摘要（强平价 / 订单价值 / 所需保证金 / Max / 滑点 / 手续费率）。
 * 每格读 order ticket 逐侧 `footer` 的值状态（value / notApplicable / unknown，ADR-0107 Addendum B4）：
 * 空数量回落、reduce-only、未连接、不可预览、滑点的规则全在内核；费率取 `fields.feeRates`
 * （HL userFees + builder fee，见 `orderFeeRates`）。
 * 组件只按 `kind` 分支 + `PerpMarket.format*` 格式化，不做金融计算。
 *
 * 滑点一行（位置对齐官方：Margin 与 Fees 之间）：
 * - 官方是 `Slippage  Est: 0% / Max: 8.00%`。Est 按入口模式投影方向值（双按钮买/卖双列），
 *   Max 单值且可点（`MaxSlippageTrigger` 就地弹窗，不跳设置抽屉）。
 * - 滑点信息只对立即执行的普通 Market 展示；未来触发与限价订单均不渲染滑点行。
 */
import type { JSX, ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  useOrderTicketSelection,
  type OrderSide,
  type PerpMarket,
  type PerpsOrderTicketFooter,
} from "@sigla/perps";
import {
  formatOfficialQuote,
  formatRatioPercent,
  safeBN,
  withThousands,
} from "@sigla/shared-kernel";
import { useMaxSlippageBps, useOrderEntryMode } from "@sigla/trade-settings";
import { MaxSlippageTrigger } from "@sigla/trade-settings/web";
import {
  formatFeeRatePercent,
  formatMakerFeePercent,
  maxSlippageBpsToPercent,
  type FooterCell,
} from "@sigla/trading-kernel";

import {
  LiquidationAbsentInfoText,
  OrderFeeExplanation,
  SlippageInfoText,
} from "../../OrderFeeExplanation";
import { OrderInfoLabel } from "../../OrderInfoLabel";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

const DASH = "--";
/** 净仓为 0 / 无解 = 强平价**不存在**（官方同印 `N/A`）；与「未连钱包 / 无估算」的 `--` 是两种空态。 */
const NOT_APPLICABLE = "N/A";

/** 费率小数串 → 百分比展示（0-1 ratio，全程 BigNumber）。 */
function toPercent(rate: string | undefined): string {
  if (rate === undefined) return DASH;
  return `${withThousands(formatRatioPercent(safeBN(rate), 3))}%`;
}

/** 预估滑点比率 → 百分比展示（对齐官方：四位小数、恰为零时印 `0%`）。 */
function toSlippagePercent(ratio: BigNumber): string {
  return ratio.isZero() ? "0%" : `${withThousands(formatRatioPercent(ratio, 4))}%`;
}

/**
 * USDC 金额展示（镜像门 HALF_UP）：Order Value / Margin Required 是 px×sz 派生的只读预估，
 * 从不进 wire，故与官方逐位一致（ADR-0132 Addendum，SIGLA-1093）。
 */
function quote(value: BigNumber): string {
  return `${formatOfficialQuote(value)} USDC`;
}

/** 值状态 → 展示串：`notApplicable` 印 N/A，`unknown` 印 `--`。 */
function formatCell<T>(cell: FooterCell<T>, format: (value: T) => string): string {
  if (cell.kind === "value") return format(cell.value);
  return cell.kind === "notApplicable" ? NOT_APPLICABLE : DASH;
}

function Row({
  label,
  value,
  tooltip,
}: {
  label: string;
  value: ReactNode;
  tooltip?: ReactNode;
}): JSX.Element {
  return (
    <div className="flex items-center justify-between">
      {tooltip === undefined ? (
        <span className="text-muted-foreground font-normal">{label}</span>
      ) : (
        <OrderInfoLabel tooltip={tooltip}>{label}</OrderInfoLabel>
      )}
      <span className="text-foreground/80 font-normal">{value}</span>
    </div>
  );
}

export function OrderFooter({ market }: { market: PerpMarket }): JSX.Element {
  const { t } = useLingui();
  const maxSlippageBps = useMaxSlippageBps();
  const { ticket } = usePerpsOrderTicketContext();
  const selectedSide = useOrderTicketSelection(ticket, (view) => view.fields.side);
  const tab = useOrderTicketSelection(ticket, (view) => view.fields.tab);
  const footers: Readonly<Record<OrderSide, PerpsOrderTicketFooter>> = {
    buy: useOrderTicketSelection(ticket, (view) => view.buy.footer),
    sell: useOrderTicketSelection(ticket, (view) => view.sell.footer),
  };
  // 本单实际适用费率（HL 费率 + builder fee），与确认页预估手续费同源。
  const fees = useOrderTicketSelection(ticket, (view) => view.fields.feeRates);
  const orderEntryMode = useOrderEntryMode();

  const formatSides = (format: (footer: PerpsOrderTicketFooter) => string): string =>
    orderEntryMode === "single-submit"
      ? format(footers[selectedSide])
      : `${format(footers.buy)} / ${format(footers.sell)}`;
  const liquidationDisplay = formatSides((footer) =>
    formatCell(footer.liquidationPrice, (price) =>
      market.formatOfficialPriceFormattedForDisplay(price, price),
    ),
  );
  // 官方「无价才挂 Tooltip」：展示的各侧强平价都不存在时挂缺席释义（未知不挂）。
  const shownSides: ReadonlyArray<OrderSide> =
    orderEntryMode === "single-submit" ? [selectedSide] : ["buy", "sell"];
  const liquidationAbsent = shownSides.every(
    (side) => footers[side].liquidationPrice.kind === "notApplicable",
  );
  // Order Value 单值（两侧同一名义额），预览门逐侧 ⇒ 取当前所选侧。
  const orderValue = footers[selectedSide].orderValue;
  const takerFee = formatFeeRatePercent(fees?.takerRate, 3);
  const makerFee = formatMakerFeePercent(fees?.makerRate, 3);

  return (
    <div data-testid="order-footer" className="text-label flex flex-col gap-1.75 pt-0.5 leading-4">
      <Row
        label={t`Liquidation Price`}
        value={liquidationDisplay}
        tooltip={liquidationAbsent ? <LiquidationAbsentInfoText /> : undefined}
      />
      <Row label={t`Order Value`} value={formatCell(orderValue, quote)} />
      <Row
        label={t`Margin Required`}
        value={formatSides((footer) =>
          formatCell(footer.marginRequired, (margin) => quote(margin.amount)),
        )}
      />
      {tab === "market" && (
        <Row
          label={t`Slippage`}
          tooltip={<SlippageInfoText />}
          value={
            <Trans>
              Est:{" "}
              <span data-testid="est-slippage">
                {formatSides((footer) => formatCell(footer.slippage, toSlippagePercent))}
              </span>{" "}
              / Max:{" "}
              <MaxSlippageTrigger data-testid="max-slippage">
                {maxSlippageBpsToPercent(maxSlippageBps)}%
              </MaxSlippageTrigger>
            </Trans>
          }
        />
      )}
      <Row
        label={t`Fees`}
        tooltip={
          <OrderFeeExplanation
            takerFee={takerFee}
            makerFee={makerFee.percent}
            makerIsRebate={makerFee.isRebate}
          />
        }
        value={
          <Trans>
            Taker {toPercent(fees?.takerRate)} / Maker {toPercent(fees?.makerRate)}
          </Trans>
        }
      />
    </div>
  );
}
