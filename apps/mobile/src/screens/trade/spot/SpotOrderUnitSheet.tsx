// 现货数量单位 sheet body（SIGLA-594）—— 订阅打开它的 Order Ticket，关闭动画期间仍回读真实选中态；sheet 由
// 数量输入自持（ADR-0233），选中 / 点当前档经 `onDone` 交回持有者关闭。
// 行形态由 `ChoiceSheet` 单门出；本件只管档位词汇与 dispatch。
//
// 只有两档：计价币（`value`）在前、base coin（`size`）在后，顺序对齐官方与 perps（SIGLA-1110）。
// **没有 Margin 档**——现货无保证金，
// 稿 L198 同判（`isSpot ? [] : [...]`）。缺席是能力事实，不是留空或置灰（ADR-0117）。
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useSpotOrderTicketSelection,
  type SpotMarket,
  type SpotOrderTicketController,
  type SpotOrderTicketFields,
} from "@sigla/spot";

import { ChoiceSheet, type ChoiceOption } from "../../../ui";
import { useDismissSheetAfterSelectionCommit } from "../useDismissSheetAfterSelectionCommit";

/** 口径词汇归内核（`SpotOrderDraft["orderBasis"]`），壳不另起一份同名 union。 */
export type SpotOrderBasis = SpotOrderTicketFields["orderBasis"];

export function SpotOrderUnitSheet({
  ticket,
  market,
  exitRatio,
  onDone,
}: {
  readonly ticket: SpotOrderTicketController;
  readonly market: SpotMarket;
  /** 切单位即强制清空数量框（不做口径换算）——顺带退出百分比展示态。 */
  readonly exitRatio: () => void;
  /** 选择已生效（或点的就是当前档）：请持有者关闭 sheet。须是稳定引用（如 `sheet.confirm`）。 */
  readonly onDone: () => void;
}) {
  const value = useSpotOrderTicketSelection(ticket, ({ fields }) => fields.orderBasis);
  const dismissAfterCommit = useDismissSheetAfterSelectionCommit(value, onDone);
  const { i18n } = useLingui();
  const onSelect = (basis: SpotOrderBasis) => {
    // 点的就是当前档：没有状态要变，直接关，别跟未选中项区别对待。
    if (basis === value) {
      onDone();
      return;
    }
    // 切档后新档输入一律清空（内核 `switchSizeBasis` 已改为恒写 ""），壳不自建平行状态。
    dismissAfterCommit.prepare(basis);
    const outcome = ticket.dispatch({ type: "switchSizeBasis", basis });
    if (outcome.status === "rejected" || !outcome.changed) {
      dismissAfterCommit.cancel();
      return;
    }
    exitRatio();
  };
  const options: ReadonlyArray<ChoiceOption<SpotOrderBasis>> = [
    {
      value: "value",
      label: market.quoteDisplayName,
      description: i18n._(
        msg({
          message: `Enter and display the order by ${ph({ quote: market.quoteDisplayName })} value.`,
        }),
      ),
    },
    {
      value: "size",
      label: market.baseDisplayName,
      description: i18n._(
        msg({ message: `Enter and display the order in ${ph({ coin: market.baseDisplayName })}.` }),
      ),
    },
  ];

  return (
    <ChoiceSheet
      title={<Trans>Size unit</Trans>}
      testID="spot-order-size-unit"
      options={options}
      value={value}
      onSelect={onSelect}
    />
  );
}
