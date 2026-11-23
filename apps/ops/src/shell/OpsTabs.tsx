/**
 * 页内状态页签（照稿：Open / Resolved / Dismissed 等；review B3）：走 uikit `Tabs`（radix），
 * 自带 tablist / tab 语义、方向键切换与焦点管理；选中 = fill 底（`third` 变体）。只切筛选，不挂 tabpanel。
 */
import type { ReactNode } from "react";

import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

export function OpsTabs<T extends string>({
  label,
  value,
  onValueChange,
  children,
}: {
  readonly label: string;
  readonly value: T;
  readonly onValueChange: (value: T) => void;
  readonly children: ReactNode;
}) {
  return (
    <Tabs value={value} onValueChange={(next) => onValueChange(next as T)}>
      <TabsList variant="third" aria-label={label} className="gap-1">
        {children}
      </TabsList>
    </Tabs>
  );
}

export function OpsTab({
  value,
  children,
}: {
  readonly value: string;
  readonly children: ReactNode;
}) {
  return (
    <TabsTrigger value={value} className="gap-1.5">
      {children}
    </TabsTrigger>
  );
}
