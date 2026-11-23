/**
 * `PerpsTwapRunningTime` —— perps 票据 ↔ 共享 `TwapRunningTimeInput` 的绑定件。
 * 仅 tab=twap 时由 PerpsOrderForm 渲染；组件本体与现货同一个（见 `../../../TwapRunningTimeInput`）。
 */
import type { JSX } from "react";

import { useOrderTicketSelection } from "@sigla/perps";

import { useOrderFieldFocusRef } from "../../../orderFieldFocus";
import { usePerpsOrderTicketContext } from "../../../PerpsOrderTicketContext";
import { TwapRunningTimeInput } from "../../../TwapRunningTimeInput";

export function PerpsTwapRunningTime(): JSX.Element {
  const { ticket } = usePerpsOrderTicketContext();
  const durationRef = useOrderFieldFocusRef("twapDuration");
  const value = useOrderTicketSelection(ticket, (view) => ({
    twapRunningDays: view.fields.twapRunningDays,
    twapRunningHours: view.fields.twapRunningHours,
    twapRunningMinutes: view.fields.twapRunningMinutes,
  }));

  return (
    <TwapRunningTimeInput
      value={value}
      inputRef={durationRef}
      onChange={(patch) => {
        ticket.dispatch({ type: "editTwapSchedule", patch });
      }}
      onCarry={() => {
        ticket.dispatch({ type: "carryTwapRunningTime" });
      }}
    />
  );
}
