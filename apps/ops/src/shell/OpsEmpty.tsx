/**
 * 空态（SIGLA-2344 约定；review B3 改走 uikit `Empty`）：图标 + 标题 + 一行说明。所有运营台页共用。
 */
import type { ReactNode } from "react";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@sigla/uikit/ui/empty";

export function OpsEmpty({
  icon,
  title,
  body,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly body: string;
}) {
  return (
    <Empty className="px-page-x py-24">
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle className="text-body">{title}</EmptyTitle>
        <EmptyDescription className="text-label">{body}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
