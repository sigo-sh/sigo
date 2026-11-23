// Trailing Stop 专属输入（SIGLA-814）。回撤占价格槽，激活价落在选项行区——两段由 OrderForm 按稿分开放。
//
// 回撤单位与快捷值对齐官方 perps 表单（`.scratch/hl-trailing-stop/FINDINGS.md` §5）：`%` / `USDC`
// 两档，只有 `%` 档给 5% / 10%。激活价默认不勾，wire 的 `activationPx` 为 null；取消勾选时
// 内核 reducer 清掉隐藏值，本层不重复实现。合法性（空 / 非正 / 超 4 位小数 / tick）归
// `@sigla/perps` 的 assess，壳只派发 `editTrailingStop`。
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useOrderTicketSelection,
  type PerpMarket,
  type TrailingRetracementUnit,
} from "@sigla/perps";
import { TRAILING_RETRACEMENT_INPUT_RULES } from "@sigla/perps/shell";

import { Chip, FieldError } from "../../../../ui";
import { CheckRow } from "../../CheckRow";
import { useOrderFormFieldFocus } from "../../orderFormFocus";
import { OrderNumField } from "../../OrderNumField";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";
import { perpsOrderFieldIssueText } from "../perpsOrderFeedbackText";

function RetracementUnitToggle({
  unit,
  onPick,
}: {
  readonly unit: TrailingRetracementUnit;
  readonly onPick: (unit: TrailingRetracementUnit) => void;
}) {
  const next: TrailingRetracementUnit = unit === "percent" ? "absolute" : "percent";
  return (
    <Pressable
      testID="trailing-retracement-unit"
      accessibilityRole="button"
      accessibilityValue={{ text: unit === "percent" ? "%" : "USDC" }}
      onPress={() => onPick(next)}
      className="rounded-sm bg-chip px-[9px] py-1.5"
    >
      <Text className="text-label font-bold leading-none text-foreground">
        {unit === "percent" ? "%" : "USDC"}
      </Text>
    </Pressable>
  );
}

/** 价格槽：回撤数值 + 单位切换。`%` 档才出现 5% / 10% 快捷键。 */
export function TrailingRetracementInput() {
  const { t, i18n } = useLingui();
  const ticket = usePerpsOrderTicketContext();
  const retracementRef = useOrderFormFieldFocus("trailingRetracement");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    side: view.fields.side,
    trailingRetracement: view.fields.trailingRetracement,
    trailingRetracementUnit: view.fields.trailingRetracementUnit,
  }));
  const buy = useOrderTicketSelection(ticket, (view) => view.buy);
  const sell = useOrderTicketSelection(ticket, (view) => view.sell);
  const { side, trailingRetracement, trailingRetracementUnit } = fields;
  const isPercent = trailingRetracementUnit === "percent";
  const verdict = side === "buy" ? buy : sell;
  const error = perpsOrderFieldIssueText(verdict, "trailingRetracement", i18n);

  return (
    <View className="gap-1.5">
      <OrderNumField
        testID="trailing-retracement-input"
        label={t`Retracement`}
        value={trailingRetracement}
        onChange={(value) => {
          ticket.dispatch({ type: "editTrailingStop", patch: { trailingRetracement: value } });
        }}
        kind="decimal"
        // `%` 档 wire 最多 4 位小数；USDC 档是价差，步长可以小于 tick，不套价格精度。
        {...(isPercent ? { decimals: TRAILING_RETRACEMENT_INPUT_RULES.percentMaxDecimals } : {})}
        invalid={error !== undefined}
        inputRef={retracementRef}
        trailing={
          <RetracementUnitToggle
            unit={trailingRetracementUnit}
            onPick={(unit) => {
              ticket.dispatch({
                type: "editTrailingStop",
                patch: { trailingRetracementUnit: unit },
              });
            }}
          />
        }
      />
      {isPercent && (
        <View className="flex-row gap-1.5">
          {TRAILING_RETRACEMENT_INPUT_RULES.percentPresets.map((preset) => (
            <Chip
              key={preset}
              testID={`trailing-retracement-preset-${preset}`}
              on={trailingRetracement === preset}
              onPress={() => {
                ticket.dispatch({
                  type: "editTrailingStop",
                  patch: { trailingRetracement: preset },
                });
              }}
            >
              {preset}%
            </Chip>
          ))}
        </View>
      )}
      <Text className="text-label text-muted-foreground">
        <Trans>
          Triggers a market order once the mark price retraces by this amount from the best price
          recorded since activation.
        </Trans>
      </Text>
      {error !== undefined && (
        <FieldError testID="trailing-retracement-error" size="sm">
          {error}
        </FieldError>
      )}
    </View>
  );
}

/** 选项行区：勾选后才出现激活价。失焦量化方向与提交的 `roundToValidTick(_, side)` 同源。 */
export function TrailingActivationField({ market }: { readonly market: PerpMarket }) {
  const { t, i18n } = useLingui();
  const ticket = usePerpsOrderTicketContext();
  const activationRef = useOrderFormFieldFocus("trailingActivationPrice");
  const fields = useOrderTicketSelection(ticket, (view) => ({
    side: view.fields.side,
    trailingActivationEnabled: view.fields.trailingActivationEnabled,
    trailingActivationPrice: view.fields.trailingActivationPrice,
  }));
  const buy = useOrderTicketSelection(ticket, (view) => view.buy);
  const sell = useOrderTicketSelection(ticket, (view) => view.sell);
  const { side, trailingActivationEnabled, trailingActivationPrice } = fields;
  const verdict = side === "buy" ? buy : sell;
  const error = perpsOrderFieldIssueText(verdict, "trailingActivationPrice", i18n);

  return (
    <View className="gap-1.5">
      <CheckRow
        testID="trailing-activation-checkbox"
        on={trailingActivationEnabled}
        label={t`Activation Price`}
        onToggle={() => {
          ticket.dispatch({
            type: "editTrailingStop",
            patch: { trailingActivationEnabled: !trailingActivationEnabled },
          });
        }}
      />
      {trailingActivationEnabled && (
        <OrderNumField
          testID="trailing-activation-input"
          label={t`Activation Price (USDC)`}
          value={trailingActivationPrice}
          onChange={(value) => {
            ticket.dispatch({
              type: "editTrailingStop",
              patch: { trailingActivationPrice: value },
            });
          }}
          kind="price"
          market={market}
          side={side}
          invalid={error !== undefined}
          inputRef={activationRef}
        />
      )}
      {trailingActivationEnabled && error !== undefined && (
        <FieldError testID="trailing-activation-error" size="sm">
          {error}
        </FieldError>
      )}
    </View>
  );
}
