import { useId, type JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { cn } from "@sigla/uikit/lib/utils";
import { Badge } from "@sigla/uikit/ui/badge";
import { RadioGroupItem } from "@sigla/uikit/ui/radio-group";

interface RadioOptionRowProps {
  readonly value: string;
  readonly label: string;
  readonly description: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  /** 当前生效的选项（稿：标题后「Current」徽标）。 */
  readonly current?: boolean;
  /** 推荐选项（稿：标题后「Recommended」徽标，涨色）。 */
  readonly recommended?: boolean;
  readonly "data-testid"?: string;
}

/** 标题后的小徽标：11 / 16、400，几何比 Badge sm 档再收一档（稿 `padding:1px 6px; radius 4`）。 */
const TAG_CLASS = "rounded-control px-1.5 py-px text-caption leading-4 font-normal";

/**
 * 弹窗里的单选卡片（Margin Mode / Account Type 共用）：uikit RadioGroupItem + 标题（+ 徽标）+ 描述。
 * 整张卡是 label，点哪都命中；radio 可及名只取标题（徽标不进名），描述挂 aria-describedby。
 * 稿（jojo Trade.dc.html:735）：每项独立描边卡片，选中 = 前景色 70% 描边 + accent 70% 底，
 * 未选 hover 只提亮描边；标题不再随选中换色。
 */
export function RadioOptionRow({
  value,
  label,
  description,
  selected,
  disabled,
  current = false,
  recommended = false,
  "data-testid": testId,
}: RadioOptionRowProps): JSX.Element {
  const id = useId();
  const titleId = `${id}-title`;
  const descId = `${id}-desc`;
  return (
    <label
      htmlFor={id}
      className={cn(
        "rounded-container flex min-w-0 items-start gap-3 border p-3.5 transition-colors",
        selected ? "border-foreground/70 bg-fill/70" : "border-border",
        disabled
          ? "cursor-not-allowed"
          : cn("cursor-pointer", !selected && "hover:border-foreground/40"),
      )}
    >
      <RadioGroupItem
        id={id}
        value={value}
        aria-labelledby={titleId}
        aria-describedby={descId}
        data-testid={testId}
        className="mt-0.5"
      />
      <span className={cn("flex min-w-0 flex-1 flex-col gap-1.5", disabled && "opacity-60")}>
        <span className="flex flex-wrap items-center gap-2">
          <span id={titleId} className="text-foreground text-body-lg leading-5 font-medium">
            {label}
          </span>
          {recommended && (
            <Badge className={cn(TAG_CLASS, "bg-long/15 text-long")}>
              <Trans>Recommended</Trans>
            </Badge>
          )}
          {current && (
            <Badge className={cn(TAG_CLASS, "bg-fill-2 text-muted-foreground")}>
              <Trans context="version-badge">Current</Trans>
            </Badge>
          )}
        </span>
        <span id={descId} className="text-muted-foreground text-label leading-4.5 text-pretty">
          {description}
        </span>
      </span>
    </label>
  );
}
