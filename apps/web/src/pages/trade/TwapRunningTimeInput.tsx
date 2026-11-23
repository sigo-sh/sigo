/**
 * `TwapRunningTimeInput` —— TWAP 运行时长输入（天 / 小时 / 分钟三格 + 区间标题），
 * perps 与现货两个下单面共用**同一个**组件（官方两面也是同一个 Running Time 组件，ADR-0154）。
 *
 * 纯呈现：三格原始串由调用方从各自票据读出；两个 context 的草稿字段同名，故 `onChange` 的
 * patch 可原样作为 `editTwapSchedule` 的 patch dispatch 回各自票据。
 * 整数分钟，越界（非 5m–7d）只由 context 判 `invalidTwapDuration`，不在此 clamp 用户输入。
 * 非法时长与官方同：不印 inline 报错，只由 Place Order 的 disabled 通道表达（SIGLA-908）；
 * 标题 `Running Time (5m - 7d)` 的区间由 kernel 常量拼出。
 *
 * 组级失焦进位（SIGLA-907，对齐官方）：焦点离开三格组时调 `onCarry`，由 context 的
 * `carryTwapRunningTime` 把三格规范化（`99m` → `1h 39m`）；组内三格之间切焦不进位。
 * 判据同官方 bundle：`relatedTarget` 仍在组容器内即组内切焦，null（点空白处）算离组。
 *
 * 跨面共享件 ⇒ 住两个下单面（order-form / spot）的最近共同祖先（禁兄弟面互引）。
 */
import { useId, type JSX, type RefCallback } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { TWAP_MAX_MINUTES, TWAP_MIN_MINUTES } from "@sigla/trading-kernel";
import { FlatNumberField } from "@sigla/uikit/ui/flat";

const TWAP_MAX_DAYS = TWAP_MAX_MINUTES / 24 / 60;

/** perps / spot 草稿里同名的三格。 */
interface TwapRunningTimeDraft {
  readonly twapRunningDays: string;
  readonly twapRunningHours: string;
  readonly twapRunningMinutes: string;
}

export function TwapRunningTimeInput({
  value,
  onChange,
  onCarry,
  inputRef,
}: {
  readonly value: TwapRunningTimeDraft;
  readonly onChange: (patch: Partial<TwapRunningTimeDraft>) => void;
  /** 焦点离开三格组（组内切焦不触发）。 */
  readonly onCarry: () => void;
  /** 宿主表单的程序化聚焦入口：落在三格组的第一格。 */
  readonly inputRef?: RefCallback<HTMLInputElement> | undefined;
}): JSX.Element {
  const { t } = useLingui();
  const labelId = useId();

  return (
    <div className="flex flex-col gap-2" data-testid="twap-running-time">
      <span id={labelId} className="text-muted-foreground text-label">
        <Trans>
          Running Time ({TWAP_MIN_MINUTES}m - {TWAP_MAX_DAYS}d)
        </Trans>
      </span>
      {/* 三列格放不下行内标签，标签落井上（stacked）；井与下单面其余字段同一描边档 */}
      <div
        role="group"
        aria-labelledby={labelId}
        className="grid grid-cols-3 gap-2"
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && event.currentTarget.contains(next)) return;
          onCarry();
        }}
      >
        <FlatNumberField
          parse="strict-decimal"
          allowDecimal={false}
          layout="stacked"
          size="md"
          label={t`Days`}
          placeholder="0"
          testid="twap-days-input"
          inputRef={inputRef}
          clearable={false}
          value={value.twapRunningDays}
          onChange={(v) => {
            onChange({ twapRunningDays: v });
          }}
        />
        <FlatNumberField
          parse="strict-decimal"
          allowDecimal={false}
          layout="stacked"
          size="md"
          label={t`Hours`}
          placeholder="0"
          testid="twap-hours-input"
          clearable={false}
          value={value.twapRunningHours}
          onChange={(v) => {
            onChange({ twapRunningHours: v });
          }}
        />
        <FlatNumberField
          parse="strict-decimal"
          allowDecimal={false}
          layout="stacked"
          size="md"
          label={t`Minutes`}
          placeholder="0"
          testid="twap-minutes-input"
          clearable={false}
          value={value.twapRunningMinutes}
          onChange={(v) => {
            onChange({ twapRunningMinutes: v });
          }}
        />
      </div>
    </div>
  );
}
