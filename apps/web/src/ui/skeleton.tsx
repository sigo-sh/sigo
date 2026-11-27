import * as React from "react";

import { cn } from "./lib/utils.ts";

/** 骨架块：只表达「加载中」的占位形状，不承载文案；读屏用户由宿主提供状态文本。 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("animate-pulse rounded-control bg-fill-strong", className)}
      {...props}
    />
  );
}

export { Skeleton };
