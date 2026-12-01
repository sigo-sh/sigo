import type { LayoutNode } from "@sigo/layout/contract";
import { INBOX_GROUPS, type InboxEntry, type InboxGroup } from "@sigo/terminals/contract";

// 标签的状态点：取标签里所有窗格终端在 Inbox 里最严重的分组（等你处理 > 已完成 > 进行中 > 空闲）。
// 分组由 Inbox 投影给出（inboxGroupOf），这里只比较，不自行映射 agent 状态。

/** 布局树里各窗格显示的终端地址（深度优先，可能重复）。 */
export function paneTerminals(node: LayoutNode): string[] {
  if (node.type === "row" || node.type === "column")
    return (node.children ?? []).flatMap(paneTerminals);
  const terminal = node.type === "block" ? node.content?.terminal : undefined;
  return terminal ? [terminal] : [];
}

/** 标签里没有任何已上报终端时为空闲。 */
export function tabStatus(
  root: LayoutNode,
  core: { environmentId: string; coreId: string },
  entries: readonly InboxEntry[],
): InboxGroup {
  const addresses = new Set(paneTerminals(root));
  let rank = INBOX_GROUPS.length - 1;
  for (const { reference, group } of entries) {
    if (
      reference.environmentId !== core.environmentId ||
      reference.coreId !== core.coreId ||
      !addresses.has(reference.address)
    )
      continue;
    rank = Math.min(rank, INBOX_GROUPS.indexOf(group));
  }
  return INBOX_GROUPS[rank] ?? "idle";
}
