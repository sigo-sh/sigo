import type { ReactNode } from "react";

import { cn, PageHeader } from "@sigla/uikit";

import { VIEWPORT_FILL, type PageHeaderSlots, type TemplateMainProps } from "./templateProps";

interface ConversationTemplateProps extends PageHeaderSlots, TemplateMainProps {
  /**
   * 消息流 + 底部输入栏。流在 `min-h-0 flex-1` 里自己滚，输入栏 sticky 在流底
   * （SIGLA-1846），故整列不随消息长高。
   */
  readonly children: ReactNode;
  /** 宽屏右侧详情栏（窄屏由页面改走 Sheet，不传） */
  readonly aside?: ReactNode;
}

/**
 * Conversation 模板（ADR-0223 决策 7）：Bot 线程。视口定高，消息流在面板内滚，输入栏固定在底部。
 * 页头走 `PageHeader`：`leading` 放头像、`subtitle` 放摘要行（线程的头像 + 标题 + Routine 摘要）。
 */
export function ConversationTemplate({
  title,
  leading,
  subtitle,
  actions,
  toolbar,
  children,
  aside,
  ...props
}: ConversationTemplateProps) {
  return (
    <div
      data-template="conversation"
      className={cn(VIEWPORT_FILL, "flex min-h-0 min-w-0 overflow-hidden")}
    >
      <main {...props} className="flex min-w-0 flex-1 flex-col">
        <PageHeader
          title={title}
          leading={leading}
          subtitle={subtitle}
          actions={actions}
          toolbar={toolbar}
        />
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </main>
      {aside}
    </div>
  );
}
