import { compareInboxEntries, INBOX_GROUPS, type InboxEntry, type InboxGroup } from "./inbox.ts";
import { sameTerminalReference, type TerminalReference } from "./reference.ts";

/** 一行 Inbox：有窗格的 Agent，以及按树顺序展示的子 Agent。 */
export interface InboxRow {
  entry: InboxEntry;
  helpers: InboxEntry[];
}

export interface InboxSection {
  group: InboxGroup;
  rows: InboxRow[];
}

function key({ environmentId, coreId, address }: TerminalReference): string {
  return JSON.stringify([environmentId, coreId, address]);
}

function urgency({ entry, helpers }: InboxRow): InboxGroup {
  if (helpers.some((child) => child.group === "attention")) return "attention";
  if (entry.group === "idle" && helpers.some((child) => child.group === "active")) return "active";
  return entry.group;
}

/** 有窗格的 Agent 作为树根；子 Agent 能提高紧急程度，自己的完成消息留在子条目上。 */
export function arrangeInbox(entries: readonly InboxEntry[]): InboxSection[] {
  const sorted = [...entries].sort(compareInboxEntries);
  const byAddress = new Map(sorted.map((entry) => [key(entry.reference), entry]));
  const children = new Map<InboxEntry, InboxEntry[]>();
  const roots = [];
  for (const entry of sorted) {
    const parent = entry.parent && byAddress.get(key(entry.parent));
    if (parent) {
      const siblings = children.get(parent);
      if (siblings) siblings.push(entry);
      else children.set(parent, [entry]);
    } else if (!entry.detached) roots.push(entry);
  }

  const shown = new Set<InboxEntry>();
  function descend(entry: InboxEntry, helpers: InboxEntry[]): void {
    for (const child of children.get(entry) ?? []) {
      if (shown.has(child)) continue;
      shown.add(child);
      helpers.push(child.detached && child.group === "done" ? { ...child, group: "idle" } : child);
      descend(child, helpers);
    }
  }

  const sections = new Map<InboxGroup, InboxRow[]>(INBOX_GROUPS.map((group) => [group, []]));
  function add(entry: InboxEntry) {
    shown.add(entry);
    const row: InboxRow = { entry, helpers: [] };
    descend(entry, row.helpers);
    sections.get(urgency(row))?.push(row);
  }
  for (const entry of roots) add(entry);
  // 如果父链没有可显示的根（例如父终端已停放），仍显示实际占有窗格的子 Agent。
  for (const entry of sorted) if (!entry.detached && !shown.has(entry)) add(entry);

  return [...sections].map(([group, rows]) => ({
    group,
    rows: [...rows].sort((a, b) =>
      compareInboxEntries({ ...a.entry, group }, { ...b.entry, group }),
    ),
  }));
}

/** 等你处理的条目按显示顺序排开，⌘J 依次走过。 */
export function attentionOrder(sections: readonly InboxSection[]): InboxEntry[] {
  return sections.flatMap(({ rows }) =>
    rows.flatMap(({ entry, helpers }) =>
      [entry, ...helpers].filter((item) => item.group === "attention"),
    ),
  );
}

/** 当前终端之后的下一个等你处理条目；当前不在列表里时从第一个开始，到末尾后回到开头。 */
export function nextAttention(
  sections: readonly InboxSection[],
  current: TerminalReference | undefined,
): InboxEntry | undefined {
  const order = attentionOrder(sections);
  const index = current
    ? order.findIndex((entry) => sameTerminalReference(entry.reference, current))
    : -1;
  const next = order[(index + 1) % order.length];
  return next && current && sameTerminalReference(next.reference, current) ? undefined : next;
}
