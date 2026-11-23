import * as React from "react";
import { Slot } from "radix-ui";

import { cn } from "@sigla/uikit/lib/utils";

interface SettingsSectionProps extends Omit<React.ComponentProps<"section">, "title"> {
  /** 小节标题（`title` 600，h2） */
  title: React.ReactNode;
  /** 标题下一句说明 */
  description?: React.ReactNode;
  /** 标题行右侧动作 */
  actions?: React.ReactNode;
}

/**
 * 设置类页面的小节（ADR-0223 决策 6）：小节标题 + 一个或多个 SettingsGroup。
 * 小节之间由 Settings 模板用 `--section-gap` 隔开，这里不自带外边距。
 */
function SettingsSection({
  title,
  description,
  actions,
  className,
  children,
  ...props
}: SettingsSectionProps) {
  const titleId = React.useId();
  return (
    <section
      data-slot="settings-section"
      aria-labelledby={titleId}
      className={cn("flex flex-col gap-2", className)}
      {...props}
    >
      <div className="flex items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 id={titleId} className="text-title text-foreground font-semibold">
            {title}
          </h2>
          {description && <p className="text-label text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** 分组卡：`--card` 底、`container` 圆角、描边；行间 `--hair` 发丝线 */
function SettingsGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="settings-group"
      className={cn(
        "bg-card border-border divide-hair rounded-container flex flex-col divide-y border",
        className,
      )}
      {...props}
    />
  );
}

interface SettingsRowProps extends React.ComponentProps<"div"> {
  /** 左侧标签（`body` 500） */
  label: React.ReactNode;
  /** 标签下的说明（`label` muted） */
  description?: React.ReactNode;
  /** 行左侧的身份标识（连接器标等）。不表达状态。 */
  leading?: React.ReactNode;
  /**
   * 右侧控件的 id。给了则标签渲染为 `<label htmlFor>`、说明挂到控件的 `aria-describedby`
   * （children 是单个控件元素时）；不给则右侧只是展示值。
   */
  htmlFor?: string;
}

/** 设置行：最小高 `--row-comfy`，左标签 + 说明、右控件 */
function SettingsRow({
  label,
  description,
  leading,
  htmlFor,
  className,
  children,
  ...props
}: SettingsRowProps) {
  const descriptionId = React.useId();
  // 说明只能挂到单个控件元素上；children 是多节点 / 条件片段时原样渲染，不硬塞 Slot（否则 Radix Slot 抛错）
  const describes =
    htmlFor !== undefined &&
    description !== undefined &&
    React.isValidElement(children) &&
    children.type !== React.Fragment;
  return (
    <div
      data-slot="settings-row"
      className={cn("min-h-row-comfy px-panel-p flex items-center gap-4 py-2.5", className)}
      {...props}
    >
      {leading !== undefined && <div className="shrink-0">{leading}</div>}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {htmlFor === undefined ? (
          <span className="text-body text-foreground font-medium">{label}</span>
        ) : (
          <label htmlFor={htmlFor} className="text-body text-foreground cursor-pointer font-medium">
            {label}
          </label>
        )}
        {description && (
          <span id={descriptionId} className="text-label text-muted-foreground">
            {description}
          </span>
        )}
      </div>
      {children !== undefined && (
        <div
          data-slot="settings-row-control"
          className="text-body text-muted-foreground flex shrink-0 items-center gap-2"
        >
          {describes ? (
            <Slot.Root aria-describedby={descriptionId}>{children}</Slot.Root>
          ) : (
            children
          )}
        </div>
      )}
    </div>
  );
}

export { SettingsGroup, SettingsRow, SettingsSection };
export type { SettingsRowProps, SettingsSectionProps };
