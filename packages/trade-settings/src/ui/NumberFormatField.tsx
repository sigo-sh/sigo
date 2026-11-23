/**
 * 数字格式——官方 Number Formatting 4 档单选 + 一键 Reset（SIGLA-1038 / ADR-0168）。
 * 档位取值即示例串（`1.234,56`），直接当选项文案，无需翻译；只影响展示，不影响输入解析。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { isNumberFormat, NUMBER_FORMATS } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { RadioGroup, RadioGroupItem } from "@sigla/uikit/ui/radio-group";

import { resetNumberFormat, setNumberFormat, useNumberFormat } from "../store/tradeSettingsStore";
import { SettingsSection } from "./SettingsSection";

export function NumberFormatField(): JSX.Element {
  const numberFormat = useNumberFormat();

  return (
    <SettingsSection
      title={
        <span className="flex items-center justify-between gap-2">
          <Trans>Number formatting</Trans>
          <Button
            variant="link"
            size="small"
            className="h-auto p-0"
            data-testid="number-format-reset"
            onClick={resetNumberFormat}
          >
            <Trans>Reset</Trans>
          </Button>
        </span>
      }
    >
      <RadioGroup
        value={numberFormat}
        onValueChange={(value) => {
          if (isNumberFormat(value)) setNumberFormat(value);
        }}
        className="grid grid-cols-2 gap-2"
      >
        {NUMBER_FORMATS.map((format) => (
          <label
            key={format}
            className={cn(
              "flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2.5 transition-colors",
              format === numberFormat
                ? "border-primary bg-accent"
                : "border-border hover:border-ring",
            )}
          >
            <span className="text-foreground text-xs leading-4 font-medium tabular-nums">
              {format}
            </span>
            <RadioGroupItem value={format} data-testid={`number-format-${format}`} />
          </label>
        ))}
      </RadioGroup>
    </SettingsSection>
  );
}
