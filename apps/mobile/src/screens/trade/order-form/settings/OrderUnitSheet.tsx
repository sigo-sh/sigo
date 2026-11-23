// 数量单位 sheet body —— 订阅打开它的 Order Ticket，关闭动画期间仍回读真实选中态；sheet 由数量输入自持
// （ADR-0233），选中 / 点当前档经 `onDone` 交回持有者关闭。
// 行形态由 `ChoiceSheet` 单门出（标签 + 说明句 + 打勾）；本件只管档位词汇与 dispatch。
//
// 报价币逐字 USDC——HL perps 就是 USDC 计价，与 apps/web 同一面一致；稿上写的 USDT 是错的。
// 切档一律清空新档输入（不做口径换算），顺带退出百分比展示态；本件只管档位词汇与 dispatch。
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useOrderTicketSelection,
  type OrderBasis,
  type PerpMarket,
  type PerpsOrderTicketController,
} from "@sigla/perps";

import { ChoiceSheet, type ChoiceOption } from "../../../../ui";
import { useDismissSheetAfterSelectionCommit } from "../../useDismissSheetAfterSelectionCommit";

export function OrderUnitSheet({
  ticket,
  market,
  exitRatio,
  onDone,
}: {
  readonly ticket: PerpsOrderTicketController;
  readonly market: PerpMarket;
  /** 切单位即强制清空数量框（不做口径换算）——顺带退出百分比展示态。 */
  readonly exitRatio: () => void;
  /** 选择已生效（或点的就是当前档）：请持有者关闭 sheet。须是稳定引用（如 `sheet.confirm`）。 */
  readonly onDone: () => void;
}) {
  const { value, leverage } = useOrderTicketSelection(ticket, ({ fields }) => ({
    value: fields.orderBasis,
    leverage: fields.leverage,
  }));
  const dismissAfterCommit = useDismissSheetAfterSelectionCommit(value, onDone);
  const { t, i18n } = useLingui();
  const onSelect = (basis: OrderBasis) => {
    // 点的就是当前档：没有状态要变，直接关，别跟未选中项区别对待。
    if (basis === value) {
      onDone();
      return;
    }
    dismissAfterCommit.prepare(basis);
    const outcome = ticket.dispatch({ type: "switchSizeBasis", basis });
    if (outcome.status === "rejected" || !outcome.changed) {
      dismissAfterCommit.cancel();
      return;
    }
    // 偏好发布（margin 不进偏好）归 ticket 的偏好 port（SIGLA-968）。
    exitRatio();
  };
  const coin = market.coin;
  const options: ReadonlyArray<ChoiceOption<OrderBasis>> = [
    {
      value: "value",
      label: "USDC",
      description: t`Enter and display the order by USDC notional value.`,
    },
    {
      value: "size",
      label: coin,
      description: i18n._(msg({ message: `Enter and display the order in ${ph({ coin })}.` })),
    },
    {
      value: "margin",
      label: t`Margin · USDC`,
      description: i18n._(
        msg({
          message: `Enter margin; order notional equals margin × ${ph({ leverage })}× leverage.`,
        }),
      ),
    },
  ];

  return (
    <ChoiceSheet
      title={<Trans>Size unit</Trans>}
      testID="order-size-unit"
      options={options}
      value={value}
      onSelect={onSelect}
    />
  );
}
