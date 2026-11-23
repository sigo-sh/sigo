/** 下单入口模式——默认对齐 Hyperliquid，也保留 Sigla 原有双按钮直提模式。 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import { cn } from "@sigla/uikit/lib/utils";
import { RadioGroup, RadioGroupItem } from "@sigla/uikit/ui/radio-group";

import {
  tradeSettingsStore,
  useOrderEntryMode,
  type OrderEntryMode,
} from "../store/tradeSettingsStore";
import { SettingsSection } from "./SettingsSection";

/** 模式卡片（稿：两列并排）：标题 + 右上单选圈，下方说明；选中描主色边 + accent 底。 */
function ModeCard({
  value,
  active,
  label,
  description,
}: {
  readonly value: OrderEntryMode;
  readonly active: boolean;
  readonly label: ReactNode;
  readonly description: ReactNode;
}): JSX.Element {
  return (
    <label
      className={cn(
        "flex cursor-pointer flex-col gap-1.5 rounded-lg border p-3 transition-colors",
        active ? "border-primary bg-accent" : "border-border hover:border-ring",
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-foreground text-xs leading-4 font-medium">{label}</span>
        <RadioGroupItem value={value} data-testid={`order-entry-mode-${value}`} />
      </span>
      <span className="text-muted-foreground text-xs leading-4 text-pretty">{description}</span>
    </label>
  );
}

export function OrderEntryModeField(): JSX.Element {
  const mode = useOrderEntryMode();

  return (
    <SettingsSection title={<Trans>Order entry mode</Trans>}>
      <RadioGroup
        value={mode}
        onValueChange={(value) => {
          tradeSettingsStore.getState().set("orderEntryMode", value as OrderEntryMode);
        }}
        className="grid grid-cols-2 gap-2"
      >
        <ModeCard
          value="single-submit"
          active={mode === "single-submit"}
          label={<Trans>Single button</Trans>}
          description={<Trans>Select Buy / Long or Sell / Short, then place the order</Trans>}
        />
        <ModeCard
          value="dual-submit"
          active={mode === "dual-submit"}
          label={<Trans>Dual buttons</Trans>}
          description={<Trans>Submit directly with Buy / Long or Sell / Short</Trans>}
        />
      </RadioGroup>
    </SettingsSection>
  );
}
