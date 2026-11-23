/**
 * OutcomeYesNoToggle —— 两侧子选择（面板内，不进 URL），jojo 稿 09-29：40 高描边块，侧名后跟该侧 mid。
 * outcome 不能裸卖空，押反面靠买 No token——故两侧是核心下单维度。
 * 切 side 清空数量（持仓/可用按所选 token 变化，旧输入无意义）。
 */
import type { JSX } from "react";

import {
  useOutcomeMid,
  useOutcomeOrderTicketSelection,
  type OutcomeMarket,
  type OutcomeSide,
} from "@sigla/outcome";
import { cn } from "@sigla/uikit/lib/utils";
import { ToggleGroup, ToggleGroupItem } from "@sigla/uikit/ui/toggle-group";

import { useOutcomeOrderTicketContext } from "../OutcomeOrderTicketContext";

const SELECTED_CLASS: Record<OutcomeSide, string> = {
  yes: "data-[state=on]:bg-success/15 data-[state=on]:text-success data-[state=on]:ring-success/40 data-[state=on]:hover:bg-success/15 data-[state=on]:hover:text-success",
  no: "data-[state=on]:bg-destructive/15 data-[state=on]:text-destructive data-[state=on]:ring-destructive/40 data-[state=on]:hover:bg-destructive/15 data-[state=on]:hover:text-destructive",
};

export function OutcomeYesNoToggle({
  market,
  labels,
}: {
  market: OutcomeMarket;
  /** 两侧展示名（二元具名侧如 Up / Down，标准侧 Yes / No）。 */
  labels: Readonly<Record<OutcomeSide, string>>;
}): JSX.Element {
  const { ticket } = useOutcomeOrderTicketContext();
  const outcomeSide = useOutcomeOrderTicketSelection(ticket, ({ fields }) => fields.outcomeSide);
  const yesMid = useOutcomeMid(market.coinFor("yes"));
  const noMid = useOutcomeMid(market.coinFor("no"));
  const mids: Record<OutcomeSide, string | null | undefined> = { yes: yesMid, no: noMid };

  return (
    <ToggleGroup
      type="single"
      size="lg"
      value={outcomeSide}
      onValueChange={(v) => {
        if (v === "yes" || v === "no") {
          ticket.dispatch({ type: "chooseOutcomeSide", outcomeSide: v });
        }
      }}
      className="w-full"
      // spacing 以 spacing 单位计（×4px）：2 = 稿的 8px 间距，两块各占一半
      spacing={2}
    >
      {(["yes", "no"] as const).map((side) => {
        const mid = mids[side];
        return (
          <ToggleGroupItem
            key={side}
            value={side}
            className={cn(
              "ring-border hover:bg-fill-2 rounded-control flex-1 ring-1 ring-inset",
              SELECTED_CLASS[side],
            )}
          >
            <span className="flex items-baseline gap-1.5">
              {labels[side]}
              <span className="text-label font-normal tabular-nums opacity-80">
                {mid ? market.formatOfficialPrice(mid) : "—"}
              </span>
            </span>
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}
