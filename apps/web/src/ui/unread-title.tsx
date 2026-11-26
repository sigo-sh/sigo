import type * as React from "react";

import { cn } from "./lib/utils.ts";

interface UnreadTitleProps extends React.ComponentProps<"span"> {
  unread: boolean;
}

/**
 * 条目标题：未读加粗、主色；已读常规字重、次要色。未读时在标题后补一段读屏文字「未读」，
 * 放在标题元素之外，标题文本本身保持原样。
 */
function UnreadTitle({ unread, className, ...props }: UnreadTitleProps) {
  return (
    <>
      <span
        data-slot="unread-title"
        data-unread={unread}
        className={cn(
          "truncate",
          unread ? "font-semibold text-foreground" : "font-normal text-muted-foreground",
          className,
        )}
        {...props}
      />
      {unread && <span className="sr-only">未读</span>}
    </>
  );
}

export { UnreadTitle };
export type { UnreadTitleProps };
