import type { ComponentPropsWithoutRef, JSX } from "react";

import { cn } from "@sigla/uikit/lib/utils";

type AccountActivityInsetProps = ComponentPropsWithoutRef<"div">;

/** 账户活动中的非表格内容统一使用与 Tab 相同的 12px 水平 gutter。 */
export function AccountActivityInset({
  className,
  ...props
}: AccountActivityInsetProps): JSX.Element {
  return <div {...props} data-account-activity-align="content" className={cn("px-3", className)} />;
}
