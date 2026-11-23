// 下单摘要行（SIGLA-774）—— Margin / Liq. Price 两行。
// 只格式化 order ticket 已裁决好的投影，本组件零金融算术。
//
// **行集是封闭的**，判据在 perps glossary「下单 footer 估算」：footer 的词汇表只有
// 强平价 / 保证金估算 / Max / 手续费率 / Order Value / Margin Required，不得再塞第二个价格锚点。
// `Order Value` 已暂时下线（大佬要求 mobile 不展示）。
// 曾经多出的 `Entry Price` 已撤下——它锚内核 `referencePrice`，与同卡的 Order Value / Liq. Price
// 同源，摆在一起是冗余；稿画的那个「吃档均价」又是另一口径，两种解释都不该留在这张卡上。
// 曾经多出的 `Fees` 也已撤下——footer 那一格的领域语义是**费率**（现货面仍印费率），
// 而这里印的是**金额**；金额在下单确认 sheet 已有 `Est. Fees`，锚同一个 `confirmation.fee.estimated`。
//
// **单值不逐侧**：稿画的是单值摘要，故三行一律读**草稿当前 side** 的裁决（side 由上方 SideToggle
// 定，两种 orderEntryMode 都在）。逐侧双值只留给下面 Max / Margin 那行——它是「这颗按钮能下多少」，
// dual 的两颗按钮各有各的答案；摘要说的是「这张草稿长什么样」，草稿只有一个 side。
import { View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { useOrderTicketSelection, type PerpMarket } from "@sigla/perps";
import { formatOfficialQuote } from "@sigla/shared-kernel";
import type { FooterCell } from "@sigla/trading-kernel";

import { usePerpsOrderFields, usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";
import { TICKET_DASH, TicketSummaryRow } from "../../TicketRows";
import { LIQUIDATION_ABSENT_INFO } from "../tradeInfoCopy";

/** 值状态 `notApplicable`（净仓为 0 / 无解的强平价、reduce-only 的保证金）印 N/A；
 *  `unknown`（未连接 / 不可预览 / 未就绪）印 —。两种空态的判据全在内核。 */
const NOT_APPLICABLE = "N/A";

function formatCell<T>(cell: FooterCell<T>, format: (value: T) => string): string {
  if (cell.kind === "value") return format(cell.value);
  return cell.kind === "notApplicable" ? NOT_APPLICABLE : TICKET_DASH;
}

export function PerpsOrderSummary({ market }: { readonly market: PerpMarket }) {
  const { t, i18n } = useLingui();
  const ticket = usePerpsOrderTicketContext();
  const draft = usePerpsOrderFields(["capabilities"]);
  const verdict = useOrderTicketSelection(ticket, (view) => view[view.fields.side]);
  const { liquidationPrice, marginRequired } = verdict.footer;
  const liquidationDisplay = formatCell(liquidationPrice, (price) =>
    market.formatOfficialPriceFormatted(price),
  );
  // px×sz 派生的只读预估、从不进 wire ⇒ 镜像门（HALF_UP，ADR-0132 Addendum），与官方逐位一致。
  const marginRequiredDisplay = formatCell(
    marginRequired,
    (margin) => `${formatOfficialQuote(margin.amount)} USDC`,
  );
  // 稿只给「余额不足」这一处告警色。判据取同一次裁决的数量字段反馈；空态（N/A / —）不上色——
  // 判的是值状态，不是格式化后的字面量，免得改一次占位符就静默失效。
  const hasMarginAlert =
    marginRequired.kind === "value" && verdict.feedback.get("size")?.code === "insufficientMargin";

  return (
    <View testID="order-summary" className="gap-px">
      <TicketSummaryRow
        testID="order-summary-margin-required"
        label={<Trans>Margin</Trans>}
        // 告警色的判据取内核裁决的字段反馈（壳不自己比大小，金融派生不下放到壳）；
        // N/A（reduce-only 不适用）与 —（投影缺席）是空态不是告警，一律不上色。
        tone={hasMarginAlert ? "alert" : "muted"}
        value={marginRequiredDisplay}
      />
      {/* Scale 档不印强平价（稿 `{!isSpot && !isScale && sumRow("Liq. Price")}`）：一张草稿铺出
          N 条不同价位的腿，单一强平价没有对应的那一笔，印出来是把某一条腿的数字冒充整张草稿的。 */}
      {!draft.capabilities.isScale && (
        <TicketSummaryRow
          testID="order-summary-liquidation-price"
          label={<Trans>Liq. Price</Trans>}
          value={liquidationDisplay}
          info={
            liquidationPrice.kind === "notApplicable"
              ? {
                  title: t`Liq. Price`,
                  description: i18n._(LIQUIDATION_ABSENT_INFO),
                  testID: "order-summary-liquidation-price-info",
                }
              : undefined
          }
        />
      )}
    </View>
  );
}
