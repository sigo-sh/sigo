/**
 * `SpotTwapFields` —— 现货票据 ↔ 共享 `TwapRunningTimeInput`（天 / 时 / 分三格，与 perps 同一个
 * 组件）的绑定件 + Randomize。
 *
 * 整数分钟；空 / 越界（非 5m–7d）由内核判 `missingTwapDuration` / `invalidTwapDuration`，与官方同不印
 * inline 报错（SIGLA-908）：点下单由提交尝试聚焦时长组，不 clamp 用户输入。时长规则归 kernel（ADR-0154）。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { useSpotOrderTicketSelection } from "@sigla/spot";
import { Checkbox } from "@sigla/uikit/ui/checkbox";

import { useOrderFieldFocusRef } from "../../orderFieldFocus";
import { TwapAdvancedSettingsView } from "../../TwapAdvancedSettingsView";
import { TwapRunningTimeInput } from "../../TwapRunningTimeInput";
import { useSpotOrderTicketContext } from "../SpotOrderTicketContext";

interface SpotTwapFieldsProps {
  readonly triggerError?: string | undefined;
  readonly boundError?: string | undefined;
  readonly quoteLabel?: string | undefined;
}

export function SpotTwapFields({
  triggerError,
  boundError,
  quoteLabel,
}: SpotTwapFieldsProps): JSX.Element {
  const { ticket } = useSpotOrderTicketContext();
  const fields = useSpotOrderTicketSelection(ticket, ({ fields }) => ({
    twapRunningDays: fields.twapRunningDays,
    twapRunningHours: fields.twapRunningHours,
    twapRunningMinutes: fields.twapRunningMinutes,
    twapRandomize: fields.twapRandomize,
    side: fields.side,
    twapAdvancedEnabled: fields.twapAdvancedEnabled,
    twapTriggerPrice: fields.twapTriggerPrice,
    twapMaxPrice: fields.twapMaxPrice,
    twapMinPrice: fields.twapMinPrice,
  }));
  const {
    twapRunningDays,
    twapRunningHours,
    twapRunningMinutes,
    twapRandomize: randomize,
  } = fields;
  const runningTime = { twapRunningDays, twapRunningHours, twapRunningMinutes };
  const durationRef = useOrderFieldFocusRef("twapDuration");
  const triggerRef = useOrderFieldFocusRef("twapTriggerPrice");
  const maxRef = useOrderFieldFocusRef("twapMaxPrice");
  const minRef = useOrderFieldFocusRef("twapMinPrice");

  return (
    <div className="flex flex-col gap-2" data-testid="spot-twap-fields">
      <TwapRunningTimeInput
        inputRef={durationRef}
        value={runningTime}
        onChange={(patch) => {
          ticket.dispatch({ type: "editTwapSchedule", patch });
        }}
        onCarry={() => {
          ticket.dispatch({ type: "carryTwapRunningTime" });
        }}
      />
      <label className="text-muted-foreground text-label flex cursor-pointer items-center gap-2">
        <Checkbox
          data-testid="spot-twap-randomize-checkbox"
          checked={randomize}
          onCheckedChange={(checked) => {
            ticket.dispatch({
              type: "editTwapSchedule",
              patch: { twapRandomize: checked === true },
            });
          }}
        />
        <span>
          <Trans>Randomize</Trans>
        </span>
      </label>
      <TwapAdvancedSettingsView
        values={{
          enabled: fields.twapAdvancedEnabled,
          triggerPrice: fields.twapTriggerPrice,
          maxPrice: fields.twapMaxPrice,
          minPrice: fields.twapMinPrice,
        }}
        // 现货票据一次只亮一侧：Buy=Max、Sell=Min。
        showMax={fields.side === "buy"}
        showMin={fields.side === "sell"}
        quoteLabel={quoteLabel}
        triggerError={triggerError}
        maxError={boundError}
        minError={boundError}
        triggerRef={triggerRef}
        maxRef={maxRef}
        minRef={minRef}
        onToggle={(enabled) => ticket.dispatch({ type: "toggleTwapAdvanced", enabled })}
        onEditTrigger={(value) =>
          ticket.dispatch({ type: "editTwapBounds", patch: { twapTriggerPrice: value } }).status ===
          "accepted"
        }
        onEditMax={(value) =>
          ticket.dispatch({ type: "editTwapBounds", patch: { twapMaxPrice: value } }).status ===
          "accepted"
        }
        onEditMin={(value) =>
          ticket.dispatch({ type: "editTwapBounds", patch: { twapMinPrice: value } }).status ===
          "accepted"
        }
      />
    </div>
  );
}
