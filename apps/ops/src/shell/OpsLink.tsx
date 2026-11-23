/** 站内链接（SIGLA-2344）：普通点击走 History 路由，带修饰键 / 中键照浏览器默认（新标签打开直链）。 */
import type { ComponentProps, MouseEvent } from "react";

import { navigateOps } from "../platform/opsRouter";

export function OpsLink({
  href,
  onClick,
  children,
  ...props
}: ComponentProps<"a"> & { readonly href: string }) {
  const handle = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    navigateOps(href);
  };
  return (
    <a href={href} onClick={handle} {...props}>
      {children}
    </a>
  );
}
