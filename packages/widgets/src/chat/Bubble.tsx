// 文字气泡：自己的靠主色、对方的灰底；发送中半透明（承私信稿 SIGLA-2149）。
import type { ReactNode } from "react";

import { cn } from "@sigla/uikit";

export function Bubble({
  mine,
  dimmed = false,
  italic = false,
  children,
}: {
  readonly mine: boolean;
  /** 发送中：半透明。 */
  readonly dimmed?: boolean;
  /** 占位文案（审核中等）用斜体。 */
  readonly italic?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div
      data-testid="chat-bubble"
      className={cn(
        "text-body rounded-surface max-w-[80%] px-3 py-2 break-words",
        mine ? "bg-primary text-primary-foreground" : "bg-fill-2 text-foreground",
        dimmed && "opacity-60",
        italic && "italic",
      )}
    >
      {children}
    </div>
  );
}
