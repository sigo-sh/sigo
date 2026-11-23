import type { ReactNode } from "react";

import { PageHeader } from "@sigla/uikit";

import type { PageHeaderSlots, TemplateMainProps } from "./templateProps";

interface SettingsTemplateProps extends PageHeaderSlots, TemplateMainProps {
  /** 一组 `SettingsSection`，小节之间由模板隔 `--section-gap` */
  readonly children: ReactNode;
}

/**
 * Settings 模板（ADR-0223 决策 7）：Bot 设置、Devices、Settings、Referrals、Fees。
 * `PageHeader` 横贯面板；`SettingsSection` 内容列最大宽 720 居中。
 */
export function SettingsTemplate({
  title,
  leading,
  subtitle,
  actions,
  toolbar,
  children,
  ...props
}: SettingsTemplateProps) {
  return (
    <main {...props} data-template="settings" className="flex min-w-0 flex-1 flex-col">
      <PageHeader
        title={title}
        {...(leading === undefined ? {} : { leading })}
        {...(subtitle === undefined ? {} : { subtitle })}
        actions={actions}
        toolbar={toolbar}
      />
      <div
        data-slot="settings-column"
        className="px-page-x py-section-gap gap-section-gap mx-auto flex w-full max-w-[720px] min-w-0 flex-col"
      >
        {children}
      </div>
    </main>
  );
}
