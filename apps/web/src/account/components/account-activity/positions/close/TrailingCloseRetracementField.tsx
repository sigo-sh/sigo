/**
 * `TrailingCloseRetracementField` —— 持仓行 Trailing 弹窗的回撤输入（数值 + `%` / `USDC` 单位下拉 + 快捷值）。
 *
 * 形态对齐官方 `Set Trailing Stop` 弹窗（`.scratch/hl-trailing-stop/FINDINGS.md` §5「Positions 行内」）：
 * 单位下拉两档，`%` 档才出现 5% / 10% 快捷值，切到 `USDC` 档快捷值消失。
 * 视觉走姐妹弹窗的井内形态：行内标签 + 快捷值 = Limit Close 井里的 `Mid` 文字钮（accent），单位下拉 =
 * 文字 + chevron；井外不再挂描边按钮（稿：控件一律填充、无外框，12px / 400）。
 *
 * 与下单面的 `TrailingRetracementInput` **形态同源但状态源不同**：那个绑 order ticket store，
 * 本弹窗的回撤是弹窗局部草稿（同 Limit Close 的价格输入），且兄弟面禁互引（package-by-feature），
 * 故各自渲染。共享的是**领域常量与解析器**（`TRAILING_RETRACEMENT_INPUT_RULES` /
 * `resolveTrailingRetracement` 都在 `@sigla/perps/shell`），不是 JSX。
 */
import type { JSX } from "react";
import { useLingui } from "@lingui/react/macro";
import { ChevronDown } from "lucide-react";

import type { TrailingRetracementUnit } from "@sigla/perps";
import { TRAILING_RETRACEMENT_INPUT_RULES } from "@sigla/perps/shell";
import { FIELD_SUFFIX_TRIGGER_CLASS } from "@sigla/uikit/lib/field-shell";
import { cn } from "@sigla/uikit/lib/utils";
import { DropdownMenu, DropdownMenuItem, DropdownMenuTrigger } from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent, FlatNumberField } from "@sigla/uikit/ui/flat";
import { SuffixDivider } from "@sigla/uikit/ui/number-field";

export function TrailingCloseRetracementField({
  value,
  unit,
  error,
  onValueChange,
  onUnitChange,
}: {
  readonly value: string;
  readonly unit: TrailingRetracementUnit;
  readonly error: string | undefined;
  readonly onValueChange: (value: string) => void;
  readonly onUnitChange: (unit: TrailingRetracementUnit) => void;
}): JSX.Element {
  const { t } = useLingui();
  const { percentPresets } = TRAILING_RETRACEMENT_INPUT_RULES;
  const isPercent = unit === "percent";

  return (
    <FlatNumberField
      label={t`Retracement`}
      layout="inline"
      size="md"
      testid="trailing-close-retracement-input"
      value={value}
      error={error}
      onChange={onValueChange}
      suffix={
        <>
          {/* 官方只在 `%` 档给快捷值，切到 USDC 档就消失（价差没有通用档位）。 */}
          {isPercent &&
            percentPresets.map((preset) => (
              // eslint-disable-next-line no-restricted-syntax -- 井内快捷值是内容宽文字。Button 最小档固定 h-6.5，会撑开输入井；不新造尺寸
              <button
                key={preset}
                type="button"
                data-testid={`trailing-close-retracement-preset-${preset}`}
                className="text-primary text-label"
                onClick={() => onValueChange(preset)}
              >
                {preset}
                {"%"}
              </button>
            ))}
          {isPercent && <SuffixDivider />}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              data-testid="trailing-close-retracement-unit"
              className={cn(FIELD_SUFFIX_TRIGGER_CLASS, "cursor-pointer")}
            >
              {isPercent ? "%" : "USDC"}
              <ChevronDown className="size-3" aria-hidden="true" />
            </DropdownMenuTrigger>
            <FlatDropdownMenuContent align="end">
              <DropdownMenuItem
                data-testid="trailing-close-retracement-unit-percent"
                onSelect={() => onUnitChange("percent")}
              >
                {"%"}
              </DropdownMenuItem>
              <DropdownMenuItem
                data-testid="trailing-close-retracement-unit-absolute"
                onSelect={() => onUnitChange("absolute")}
              >
                {"USDC"}
              </DropdownMenuItem>
            </FlatDropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  );
}
