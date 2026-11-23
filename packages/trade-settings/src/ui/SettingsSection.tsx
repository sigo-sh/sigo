/**
 * 设置分组容器——灰色小标题 + 组内内容，供抽屉各 field 复用，统一层级。
 *
 * 组间距由父容器 `gap-5` 负责（见 TradeSettingsDrawer）。列表型分组（开关 / 单选行）把行包进
 * `SettingsList`：描边圆角框，行间细分割线（jojo 稿 Trade settings 抽屉）。
 */
import type { JSX, ReactNode } from "react";

interface SettingsSectionProps {
  readonly title: ReactNode;
  readonly children: ReactNode;
}

export function SettingsSection({ title, children }: SettingsSectionProps): JSX.Element {
  return (
    <section className="flex flex-col gap-2">
      <span className="text-muted-foreground text-xs leading-4 font-medium">{title}</span>
      {children}
    </section>
  );
}

/** 列表型分组的外框：1px 描边 + 8px 圆角，行与行之间一条细线。 */
export function SettingsList({ children }: { readonly children: ReactNode }): JSX.Element {
  return (
    <div className="border-border divide-border flex flex-col divide-y overflow-hidden rounded-lg border">
      {children}
    </div>
  );
}

/** 列表行几何：最小高 44、左右 12、上下 10；左文案右控件。 */
export const SETTINGS_ROW_CLASS = "flex min-h-11 items-center justify-between gap-4 px-3 py-2.5";

/** 行内文案：标题 12 / 16 前景色，可选说明 12 / 16 灰色。 */
export function SettingsRowText({
  id,
  label,
  description,
}: {
  readonly id?: string;
  readonly label: ReactNode;
  readonly description?: ReactNode;
}): JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span id={id} className="text-foreground text-xs leading-4">
        {label}
      </span>
      {description && (
        <span className="text-muted-foreground text-xs leading-4 text-pretty">{description}</span>
      )}
    </div>
  );
}
