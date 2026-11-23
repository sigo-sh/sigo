// TWAP 档的专属输入（运行时长 + 高级边界）。
// Chase 的价格行与常驻披露、Scale 的区间与子单数四格都已按稿挪到价格槽（`OrderForm`，
// SIGLA-813）；Scale 的阶梯摘要按稿撤下——稿的 Scale 档摘要只有 Margin Req. 一行。

// 本件不开 sheet：只读草稿与逐侧裁决，编辑经 ticket.dispatch。
import { useOrderTicketSelection, type PerpMarket } from "@sigla/perps";
import { useOrderEntryMode } from "@sigla/trade-settings";

import { usePerpsOrderFields, usePerpsOrderTicketContext } from "../PerpsOrderTicketContext";
import { TwapDurationInput } from "../TwapDurationInput";
import { TwapAdvancedSettings } from "./inputs/TwapAdvancedSettings";

export function PerpsOrderDetails({ market }: { market: PerpMarket }) {
  const ticket = usePerpsOrderTicketContext();
  const orderEntryMode = useOrderEntryMode();
  const draft = usePerpsOrderFields(["side"]);
  const duration = useOrderTicketSelection(ticket, (view) => ({
    twapRunningDays: view.fields.twapRunningDays,
    twapRunningHours: view.fields.twapRunningHours,
    twapRunningMinutes: view.fields.twapRunningMinutes,
  }));
  const buy = useOrderTicketSelection(ticket, (view) => view.buy);
  const sell = useOrderTicketSelection(ticket, (view) => view.sell);
  const selectedVerdict = draft.side === "buy" ? buy : sell;
  return (
    <>
      {/* TWAP 运行时长（总量复用上面的数量 + 滑块） */}
      <TwapDurationInput
        value={duration}
        onChange={(patch) => ticket.dispatch({ type: "editTwapSchedule", patch })}
        onCarry={() => ticket.dispatch({ type: "carryTwapRunningTime" })}
        invalid={selectedVerdict.feedback.has("twapDuration")}
      />
      <TwapAdvancedSettings
        market={market}
        entryMode={orderEntryMode}
        side={draft.side}
        buyFeedback={buy.feedback}
        sellFeedback={sell.feedback}
      />
      {/* 调度摘要（运行时间 / 每子单量 / 费率档）已按稿撤下（SIGLA-813）：稿的 TWAP 块到
              勾选项为止，且每子单量本就是客户端 estimate 而非协议值——CONTEXT 的「TWAP 子单调度」
              词条早已裁过「不展示 Frequency / Order Count / Size per Order」。时长是用户自己输的，
              费率与预估费用在下单确认 sheet 仍在。 */}
    </>
  );
}
