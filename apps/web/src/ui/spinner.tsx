import type * as React from "react";
import { Loader2Icon } from "lucide-react";

import { cn } from "./lib/utils.js";

/**
 * 转圈单门。默认装饰性（读屏忽略），随按钮文案一起出现；
 * 独立加载态传 `label`，才挂 `role="status"` 与可访问名。
 */
function Spinner({
  className,
  label,
  ...props
}: React.ComponentProps<"svg"> & { label?: string }) {
  return (
    <Loader2Icon
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  );
}

export { Spinner };
