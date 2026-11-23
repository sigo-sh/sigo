// TWAP 运行时长输入（天 / 小时 / 分钟三格 + 范围提示）——perps 与现货两个下单面共用**同一个**组件
// （官方两面也是同一个 Running Time 组件，ADR-0154）。纯呈现：三格原始串由调用方从各自票据读出；
// 两个 context 的草稿字段同名，故 `onChange` 的 patch 可原样作为 `editTwapSchedule` 的 patch 回写。
// 整数分钟，越界（非 5m–7d）只影响提交门控（各 context 的 invalidTwapDuration），不在此 clamp。
// 被 order-form 与 spot 两个面消费 ⇒ 按落点判据住区块根（同 CheckRow）。
//
// 组级失焦进位（SIGLA-907，对齐官方）：焦点离开三格组时调 `onCarry`，由 context 的
// `carryTwapRunningTime` 把三格规范化（`99m` → `1h 39m`）；组内三格之间切焦不进位。
// RN 没有 web 的 `relatedTarget`：格间切焦是「旧格 blur / 新格 focus」两个事件，故记下当前聚焦格，
// 任一格 blur 后等下一帧，届时组内仍无格聚焦才算离组。blur 只清掉「自己」——两事件乱序到达
// （新格 focus 先于旧格 blur）也不会误判离组。（`TextInput.State.currentlyFocusedInput()` 也由这同
// 一对 JS focus/blur 事件维护，不多给信息，还得把三格 ref 与表单 focus 注册件合并，故用组内标记。）
import { useEffect, useRef } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import { TWAP_MAX_MINUTES, TWAP_MIN_MINUTES } from "@sigla/trading-kernel";

import { useOrderFormFieldFocus } from "./orderFormFocus";
import { OrderNumField } from "./OrderNumField";

const TWAP_MAX_DAYS = TWAP_MAX_MINUTES / 24 / 60;

type DurationCell = "days" | "hours" | "minutes";

/** perps / spot 草稿里同名的三格。 */
interface TwapDurationDraft {
  readonly twapRunningDays: string;
  readonly twapRunningHours: string;
  readonly twapRunningMinutes: string;
}

export function TwapDurationInput({
  value,
  onChange,
  onCarry,
  invalid = false,
}: {
  readonly value: TwapDurationDraft;
  readonly onChange: (patch: Partial<TwapDurationDraft>) => void;
  /** 焦点离开三格组（组内切焦不触发）。 */
  readonly onCarry: () => void;
  readonly invalid?: boolean;
}) {
  const { t } = useLingui();
  const durationRef = useOrderFormFieldFocus("twapDuration");
  const focusedCell = useRef<DurationCell | null>(null);
  const pendingCheck = useRef<number | null>(null);
  // 卸载（切订单类型 / 离开交易页）时丢弃未决检查，不向已不可见的时长格补发进位。
  useEffect(
    () => () => {
      if (pendingCheck.current !== null) cancelAnimationFrame(pendingCheck.current);
    },
    [],
  );
  const focusCell = (cell: DurationCell) => {
    focusedCell.current = cell;
  };
  const blurCell = (cell: DurationCell) => {
    if (focusedCell.current === cell) focusedCell.current = null;
    if (pendingCheck.current !== null) cancelAnimationFrame(pendingCheck.current);
    pendingCheck.current = requestAnimationFrame(() => {
      pendingCheck.current = null;
      if (focusedCell.current === null) onCarry();
    });
  };

  return (
    <View className="gap-1.5">
      <Text className="px-1 text-caption font-medium text-text-3">
        <Trans>
          Runtime ({TWAP_MIN_MINUTES}m–{TWAP_MAX_DAYS}d)
        </Trans>
      </Text>
      <View className="flex-row gap-1.5">
        <OrderNumField
          className="flex-1"
          label={t`Days`}
          value={value.twapRunningDays}
          onChange={(v) => onChange({ twapRunningDays: v })}
          kind="integer"
          invalid={invalid}
          testID="twap-duration-days"
          onFocus={() => focusCell("days")}
          onBlur={() => blurCell("days")}
          inputRef={durationRef}
        />
        <OrderNumField
          className="flex-1"
          label={t`Hours`}
          value={value.twapRunningHours}
          onChange={(v) => onChange({ twapRunningHours: v })}
          kind="integer"
          invalid={invalid}
          testID="twap-duration-hours"
          onFocus={() => focusCell("hours")}
          onBlur={() => blurCell("hours")}
        />
        <OrderNumField
          className="flex-1"
          label={t`Minutes`}
          value={value.twapRunningMinutes}
          onChange={(v) => onChange({ twapRunningMinutes: v })}
          kind="integer"
          invalid={invalid}
          testID="twap-duration-minutes"
          onFocus={() => focusCell("minutes")}
          onBlur={() => blurCell("minutes")}
        />
      </View>
    </View>
  );
}
