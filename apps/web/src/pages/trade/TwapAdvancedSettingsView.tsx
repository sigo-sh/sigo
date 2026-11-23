/**
 * TWAP Advanced Settings 的展示件（perps / spot 共用）：勾选框 + Trigger / Max·Min 输入。
 * 与市场无关——取值、派发与聚焦 ref 由各市场的绑定件传入；规则归 kernel（ADR-0154）。
 */
import type { JSX, RefCallback } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { rejectEdit } from "@sigla/uikit/lib/number-input";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { FieldGroup } from "@sigla/uikit/ui/field";
import { NumberField } from "@sigla/uikit/ui/number-field";

export interface TwapAdvancedValues {
  readonly enabled: boolean;
  readonly triggerPrice: string;
  readonly maxPrice: string;
  readonly minPrice: string;
}

export interface TwapAdvancedSettingsViewProps {
  readonly values: TwapAdvancedValues;
  readonly showMax: boolean;
  readonly showMin: boolean;
  /** 价格后缀（quote 币）；缺省 USDC（perps）。 */
  readonly quoteLabel?: string | undefined;
  /** Trigger 相对 mark 的方向，决定标签后缀；缺省 / null = 原文案。 */
  readonly triggerRelation?: "above" | "below" | null | undefined;
  readonly triggerError?: string | undefined;
  readonly maxError?: string | undefined;
  readonly minError?: string | undefined;
  readonly triggerRef?: RefCallback<HTMLInputElement> | undefined;
  readonly maxRef?: RefCallback<HTMLInputElement> | undefined;
  readonly minRef?: RefCallback<HTMLInputElement> | undefined;
  readonly onToggle: (enabled: boolean) => void;
  /** 返回 false = 输入闸拒收（价格精度越界），NumberField 据此回退这次编辑。 */
  readonly onEditTrigger: (value: string) => boolean;
  readonly onEditMax: (value: string) => boolean;
  readonly onEditMin: (value: string) => boolean;
}

export function TwapAdvancedSettingsView({
  values,
  showMax,
  showMin,
  quoteLabel,
  triggerRelation,
  triggerError,
  maxError,
  minError,
  triggerRef,
  maxRef,
  minRef,
  onToggle,
  onEditTrigger,
  onEditMax,
  onEditMin,
}: TwapAdvancedSettingsViewProps): JSX.Element {
  const { t } = useLingui();
  // 上下界共用同一句释义（对齐官方：Max / Min 两侧文案一致）。
  const boundTooltip = <Trans>TWAP is terminated when the mark price reaches this value.</Trans>;
  const triggerLabel =
    triggerRelation === "above"
      ? t`Trigger Price (Above)`
      : triggerRelation === "below"
        ? t`Trigger Price (Below)`
        : t`Trigger Price`;
  const priceInputProps = {
    parse: "strict-decimal" as const,
    layout: "inline" as const,
    size: "md" as const,
    typography: "flat" as const,
    suffix: (
      <span className="text-muted-foreground text-label">{quoteLabel ?? <Trans>USDC</Trans>}</span>
    ),
  };

  return (
    <FieldGroup>
      <label className="text-muted-foreground text-label flex cursor-pointer items-center gap-2">
        <Checkbox
          data-testid="twap-advanced-checkbox"
          checked={values.enabled}
          onCheckedChange={(checked) => {
            onToggle(checked === true);
          }}
        />
        <span>
          <Trans>Advanced Settings</Trans>
        </span>
      </label>
      {values.enabled && (
        <FieldGroup>
          <NumberField
            {...priceInputProps}
            label={triggerLabel}
            labelTooltip={
              <Trans>TWAP will be triggered when the mark price reaches this value.</Trans>
            }
            testid="twap-trigger-input"
            inputRef={triggerRef}
            value={values.triggerPrice}
            error={triggerError}
            onChange={(value) => (onEditTrigger(value) ? undefined : rejectEdit())}
          />
          {showMax && (
            <NumberField
              {...priceInputProps}
              label={t`Max Price`}
              labelTooltip={boundTooltip}
              testid="twap-max-input"
              inputRef={maxRef}
              value={values.maxPrice}
              error={maxError}
              onChange={(value) => (onEditMax(value) ? undefined : rejectEdit())}
            />
          )}
          {showMin && (
            <NumberField
              {...priceInputProps}
              label={t`Min Price`}
              labelTooltip={boundTooltip}
              testid="twap-min-input"
              inputRef={minRef}
              value={values.minPrice}
              error={minError}
              onChange={(value) => (onEditMin(value) ? undefined : rejectEdit())}
            />
          )}
        </FieldGroup>
      )}
    </FieldGroup>
  );
}
