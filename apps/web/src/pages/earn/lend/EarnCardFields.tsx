import type { ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import { ChevronDownIcon } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";

export interface EarnCardField {
  readonly key: string;
  readonly label: ReactNode;
  readonly value: ReactNode;
  /** 折叠态仍保留（官方窄屏卡片折叠后只留 Asset + 这些字段）。 */
  readonly primary?: boolean;
}

/** 窄屏卡片正文：按行角色给定的字段集，可折叠到仅剩 `primary` 字段 + 底部动作（官方 390px 卡片）。 */
export function EarnCardFields({
  fields,
  actions,
  collapsed,
  onToggleCollapsed,
}: {
  readonly fields: ReadonlyArray<EarnCardField>;
  readonly actions: ReactNode;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
}) {
  const { t } = useLingui();
  const visibleFields = collapsed ? fields.filter((field) => field.primary) : fields;

  return (
    <div className="flex flex-col gap-1 px-3">
      <dl className="flex flex-col gap-1">
        {visibleFields.map((field) => (
          <div key={field.key} className="flex items-center justify-between gap-3">
            <dt className="text-muted-foreground text-label">{field.label}</dt>
            <dd className="text-label font-mono tabular-nums">{field.value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex items-center justify-end gap-2 pt-1">
        {actions}
        <Button
          type="button"
          variant="ghost"
          size="small"
          iconOnly
          aria-expanded={!collapsed}
          aria-label={collapsed ? t`Expand` : t`Collapse`}
          onClick={onToggleCollapsed}
        >
          <ChevronDownIcon
            aria-hidden="true"
            className={
              collapsed
                ? "transition-transform duration-200"
                : "rotate-180 transition-transform duration-200"
            }
          />
        </Button>
      </div>
    </div>
  );
}
