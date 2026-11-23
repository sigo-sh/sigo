// 全屏下单页（SIGLA-2168）的顶栏按钮、`Buy Yes | Buy No` 与限价价输入——都是本面专用、不跨面复用，
// 与 `OutcomeOrderPanel` 同住 `outcome/` 面。
import { useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ActiveOutcomeMarket } from "@sigla/outcome";
import { outcomeCentsValue, sanitizeCentsInput } from "@sigla/outcome/shell";
import { centsToUnitPrice, unitPriceToCents } from "@sigla/shared-kernel";

import {
  Button,
  Field,
  FieldError,
  GlassIconButton,
  IconButton,
  supportsLiquidGlass,
} from "../../../ui";
import { useOutcomeOrderTicketContext } from "../OutcomeOrderTicketContext";

// 选中腿吃结果色填充：Yes / No 是二元结果，不随涨跌配色偏好翻转（ADR-0139 决策 10，SIGLA-2170）。
const SIDE_ACTIVE_CLASS = { yes: "bg-outcome-yes-fill", no: "bg-outcome-no-fill" } as const;

/** iOS 26+ 系统字形玻璃圆按钮；旧系统 / Android 退回 44 的无底图标钮（同 BackButton 的接法）。 */
export function OutcomeOrderChromeButton({
  symbol,
  name,
  accessibilityLabel,
  onPress,
  testID,
}: {
  readonly symbol: "slider.horizontal.3" | "xmark";
  readonly name: "options-outline" | "close";
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  if (supportsLiquidGlass(Platform)) {
    return (
      <GlassIconButton
        symbol={symbol}
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        testID={testID}
      />
    );
  }
  return (
    <IconButton
      name={name}
      tone="strong"
      size={44}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      testID={testID}
    />
  );
}

/** `Buy Yes | Buy No`：选中腿吃结果色填充（与 Pro 面的侧选择同口径），未选中中性。 */
export function OutcomeSideSwitch({
  value,
  yesLabel,
  noLabel,
  onChange,
}: {
  readonly value: "yes" | "no";
  readonly yesLabel: string;
  readonly noLabel: string;
  readonly onChange: (next: "yes" | "no") => void;
}) {
  const options = [
    { value: "yes" as const, label: yesLabel },
    { value: "no" as const, label: noLabel },
  ];
  return (
    <View className="flex-row gap-1 rounded-full bg-card p-1" accessibilityRole="radiogroup">
      {options.map((option) => {
        const on = option.value === value;
        return (
          <Pressable
            key={option.value}
            testID={`outcome-order-side-${option.value}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={option.label}
            onPress={() => onChange(option.value)}
            className={`h-8 min-w-0 flex-1 items-center justify-center rounded-full ${on ? SIDE_ACTIVE_CLASS[option.value] : ""}`}
          >
            <Text
              numberOfLines={1}
              className={`text-body font-bold ${on ? "text-on-fill" : "text-muted-foreground"}`}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** 限价价输入（¢）：草稿存 0~1 概率，失焦按买入侧量化回 HL tick（ADR-0134 决策 1）。 */
export function OutcomeLimitPriceField({
  market,
  price,
  mid,
  feedback,
}: {
  readonly market: ActiveOutcomeMarket;
  readonly price: string;
  readonly mid: string | undefined;
  readonly feedback: string | null;
}) {
  const { i18n, t } = useLingui();
  const ticket = useOutcomeOrderTicketContext();
  const [editing, setEditing] = useState<string>();
  const cents = price === "" ? "" : (unitPriceToCents(price)?.toFixed() ?? "");
  const enterPrice = (value: string): void => {
    ticket.dispatch({ type: "enterPrice", value });
  };
  return (
    <View className="gap-1">
      <View className="flex-row items-center gap-1.5">
        <Field
          size="ticket"
          className="flex-1"
          testID="outcome-order-price-input"
          label={t`Price (¢)`}
          accessibilityLabel={t`Limit price in cents`}
          value={editing ?? cents}
          inputMode="decimal"
          selectTextOnFocus
          onFocus={() => setEditing(cents)}
          onChangeText={(raw) => {
            const next = sanitizeCentsInput(raw);
            setEditing(next);
            enterPrice(centsToUnitPrice(next));
          }}
          onBlur={() => {
            const typed = centsToUnitPrice(editing ?? "");
            if (typed !== "") enterPrice(market.outcomeMarket.roundToValidTick(typed, "buy"));
            setEditing(undefined);
          }}
        />
        <Button
          testID="outcome-order-mid-price"
          variant="secondary"
          size="large"
          disabled={mid === undefined}
          accessibilityLabel={t`Use mid price`}
          onPress={() => {
            if (mid !== undefined) enterPrice(market.outcomeMarket.roundToValidTick(mid, "buy"));
          }}
        >
          {mid === undefined
            ? t`Mid`
            : i18n._(msg({ message: `Mid ${ph({ cents: outcomeCentsValue(mid, 1) ?? "" })}` }))}
        </Button>
      </View>
      {feedback !== null && (
        <FieldError testID="outcome-order-price-feedback" size="sm" className="mx-0.5">
          {feedback}
        </FieldError>
      )}
    </View>
  );
}
