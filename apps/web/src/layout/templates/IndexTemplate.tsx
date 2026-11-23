import type { ReactNode } from "react";

import { PageHeader } from "@sigla/uikit";

import type { PageHeaderSlots, TemplateMainProps } from "./templateProps";

interface IndexTemplateProps extends PageHeaderSlots, TemplateMainProps {
  /** FilterBar / tab 之下的列表主体（DataTable），铺满 `--page-x` 内宽 */
  readonly children: ReactNode;
}

/** Index 模板（ADR-0223 决策 7）：Markets、Leaderboard。`PageHeader` + `FilterBar` + `DataTable`。 */
export function IndexTemplate({ title, actions, toolbar, children, ...props }: IndexTemplateProps) {
  return (
    <main {...props} data-template="index" className="flex min-w-0 flex-1 flex-col">
      <PageHeader title={title} actions={actions} toolbar={toolbar} />
      <div className="px-page-x pb-section-gap flex min-w-0 flex-1 flex-col gap-4 pt-4">
        {children}
      </div>
    </main>
  );
}
