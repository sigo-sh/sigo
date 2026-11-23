import type { ReactNode } from "react";

import { SettingsGroup, SettingsSection as SettingsSectionPattern } from "@sigla/uikit";

/**
 * 设置页的一个分区：标题（+ 右侧附注）+ 卡片体（uikit SettingsSection + SettingsGroup，ADR-0223）。`lead` 是卡片体上方另起的
 * 一块（如 Usage 区的每日额度卡）。
 */
export function SettingsSection({
  title,
  description,
  aside,
  testId,
  lead,
  children,
}: {
  readonly title: string;
  readonly description?: string;
  readonly aside?: ReactNode;
  readonly testId?: string;
  readonly lead?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <SettingsSectionPattern
      title={title}
      {...(description === undefined ? {} : { description })}
      actions={
        aside !== undefined ? (
          <span className="text-label text-muted-foreground">{aside}</span>
        ) : undefined
      }
      data-testid={testId}
    >
      {lead}
      <SettingsGroup className="gap-4 divide-y-0 p-4">{children}</SettingsGroup>
    </SettingsSectionPattern>
  );
}
