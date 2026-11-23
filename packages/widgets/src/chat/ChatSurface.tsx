// 会话界面外壳（ADR-0365 §4）：头部 + 顶部横幅（安全条等，不随列表滚）+ 滚动区（列表 + 贴底的尾部输入区）。
// 列表本身由壳注入（web 用 virtua `ThreadList`，需要的滚动容器经 `scrollRef` 交给它）。
// 页面模板已有标题栏时（私信页的 `ConversationTemplate`）不传 `header`。
import type { ReactNode, RefObject } from "react";

import { cn } from "@sigla/uikit";

export function ChatSurface({
  scrollRef,
  column,
  header,
  banner,
  overlay,
  footer,
  scrollRestorationId,
  footerPadding = "px-6",
  testId,
  children,
}: {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  /** 列宽容器（宽屏 720 居中）：尾部输入区按它对齐。 */
  readonly column: string;
  /** 会话头（不滚动）。 */
  readonly header?: ReactNode;
  /** 列表上方的常驻横幅（不滚动）。 */
  readonly banner?: ReactNode;
  /** 贴底区的浮层（回到最新等），与尾部同一 sticky 层，绝对定位由调用方给。 */
  readonly overlay?: ReactNode;
  /** 贴底的尾部（请求横幅 / 输入框 / 只读提示）。 */
  readonly footer?: ReactNode;
  /** 路由滚动恢复的隔离 id（见 BotThread 注释；私信 / 群聊不传）。 */
  readonly scrollRestorationId?: string;
  /** 贴底区的左右内边距（窄栏 bot 用 px-3）；缺省 px-6。 */
  readonly footerPadding?: string;
  readonly testId?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header}
      {banner}
      <div
        ref={scrollRef}
        data-thin-scroll
        data-testid={testId}
        {...(scrollRestorationId === undefined
          ? {}
          : { "data-scroll-restoration-id": scrollRestorationId })}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {children}
        <div className="pointer-events-none sticky bottom-0 z-10 bg-[linear-gradient(to_bottom,transparent,var(--card)_1.5rem)] pt-6">
          {overlay}
          <div
            className={cn(column, "pointer-events-auto flex flex-col gap-2 pb-4", footerPadding)}
          >
            {footer}
          </div>
        </div>
      </div>
    </div>
  );
}
