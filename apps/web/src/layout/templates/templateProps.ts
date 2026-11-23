import type { ComponentProps } from "react";

import type { PageHeaderProps } from "@sigla/uikit";

/** 带 PageHeader 的模板（Index / Dashboard / Settings）透传给 `@sigla/uikit` PageHeader 的页头入参 */
export type PageHeaderSlots = Pick<
  PageHeaderProps,
  "title" | "leading" | "subtitle" | "actions" | "toolbar"
>;

/** 模板根是页面的 `<main>`：页面可挂 testid / aria；className 不开放（布局归模板） */
export type TemplateMainProps = Omit<ComponentProps<"main">, "title" | "className">;

/**
 * 视口定高（Workspace / Conversation）：扣掉 AppShell 面板外 chrome（`--app-header-h`）。
 * 不能叠 flex-1——flex-basis 0% 会压掉 h，父链无定高时整页随内容长高（SIGLA-1846）。
 */
export const VIEWPORT_FILL = "h-[calc(100dvh-var(--app-header-h,0px))]";
