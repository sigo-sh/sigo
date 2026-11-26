import { RadioGroup as RadioGroupPrimitive, Slot } from "radix-ui";
import * as React from "react";

import { cn } from "../lib/utils.ts";
import { RadioGroup } from "../radio-group.tsx";

interface SettingsSectionProps extends Omit<React.ComponentProps<"section">, "title"> {
  /** 小节标题（`title` 600，h2） */
  title: React.ReactNode;
  /** 标题下一句说明 */
  description?: React.ReactNode;
  /** 标题行右侧动作 */
  actions?: React.ReactNode;
}

/**
 * 设置类页面的小节：小节标题 + 一个或多个 SettingsGroup。
 * 小节之间由宿主用 `--section-gap` 隔开，这里不自带外边距。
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
          <h2 id={titleId} className="text-title font-semibold text-foreground">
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
        "flex flex-col divide-y divide-hair rounded-container border border-border bg-card",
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
  /** 行左侧的身份标识。不表达状态。 */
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
      className={cn("flex min-h-row-comfy items-center gap-4 px-panel-p py-2.5", className)}
      {...props}
    >
      {leading !== undefined && <div className="shrink-0">{leading}</div>}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {htmlFor === undefined ? (
          <span className="text-body font-medium text-foreground">{label}</span>
        ) : (
          <label htmlFor={htmlFor} className="cursor-pointer text-body font-medium text-foreground">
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
          className="flex shrink-0 items-center gap-2 text-body text-muted-foreground"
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

interface SettingsChoiceGroupProps extends React.ComponentProps<typeof RadioGroup> {
  /** 读屏用的组名，如「主题」。 */
  "aria-label": string;
}

/**
 * 单选卡组（DeskAppearance 的主题 / 终端配色）：等宽网格。基于 Radix RadioGroup，
 * Tab 进组落在选中卡上，方向键在卡间移动并选中（roving tabindex）。
 */
function SettingsChoiceGroup({ className, ...props }: SettingsChoiceGroupProps) {
  return (
    <RadioGroup
      data-slot="settings-choice-group"
      className={cn("grid auto-cols-fr grid-flow-col gap-3", className)}
      {...props}
    />
  );
}

interface SettingsChoiceCardProps extends React.ComponentProps<typeof RadioGroupPrimitive.Item> {
  /** 卡片上半部的示意图（装饰，读屏只读卡名）。 */
  preview?: React.ReactNode;
}

/**
 * 单选卡：未选描 `hair`，选中描 `accent` 并外扩 3px `accent-dim` 光晕（box-shadow ring）。
 * 焦点环走 `outline`，与选中光晕分属两个属性，选中且聚焦时两者同时可见。
 */
function SettingsChoiceCard({ preview, className, children, ...props }: SettingsChoiceCardProps) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="settings-choice-card"
      className={cn(
        "flex cursor-pointer flex-col gap-2 rounded-container border border-hair bg-card p-2.5 text-left text-body text-foreground outline-none",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring/50",
        "aria-checked:border-accent aria-checked:ring-[3px] aria-checked:ring-accent-dim",
        className,
      )}
      {...props}
    >
      {preview !== undefined && <span aria-hidden="true">{preview}</span>}
      <span className="font-medium">{children}</span>
    </RadioGroupPrimitive.Item>
  );
}

export { SettingsChoiceCard, SettingsChoiceGroup, SettingsGroup, SettingsRow, SettingsSection };
export type {
  SettingsChoiceCardProps,
  SettingsChoiceGroupProps,
  SettingsRowProps,
  SettingsSectionProps,
};
