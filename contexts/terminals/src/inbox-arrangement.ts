import { compareInboxEntries, INBOX_GROUPS, type InboxEntry, type InboxGroup } from "./inbox.ts";
import { sameTerminalReference, type TerminalReference } from "./reference.ts";

/** 一行 Inbox：顶层条目和挂在它下面的 helper（按 core 的 `parent` 归属）。 */
export interface InboxRow {
  entry: InboxEntry;
  helpers: InboxEntry[];
}

/** 一个分组：顶层条目按分组归类，helper 跟着父条目走，不单独占行。 */
export interface InboxSection {
  group: InboxGroup;
  rows: InboxRow[];
}

/**
 * 侧栏与 Inbox 页共用的排列：顶层条目按分组顺序；父终端也在 Inbox 里时，helper 挂到最上层祖先下，
 * 父终端不在（未上报或已结束）时 helper 自己成为顶层条目。组内顺序沿用 `compareInboxEntries`。
 */
export function arrangeInbox(entries: readonly InboxEntry[]): InboxSection[] {
  const sorted = [...entries].sort(compareInboxEntries);
  const find = (reference: TerminalReference) =>
    sorted.find((entry) => sameTerminalReference(entry.reference, reference));
  function root(entry: InboxEntry): InboxEntry {
    const seen = new Set<InboxEntry>([entry]);
    let current = entry;
    for (let parent = current.parent && find(current.parent); parent;) {
      // core 不该给出环；万一出现，环上的条目都各自成为顶层，不互相吞掉。
      if (seen.has(parent)) return entry;
      seen.add(parent);
      current = parent;
      parent = current.parent && find(current.parent);
    }
    return current;
  }
  const rows = new Map<InboxEntry, InboxRow>();
  for (const entry of sorted) {
    const top = root(entry);
    if (top === entry) rows.set(entry, { entry, helpers: rows.get(entry)?.helpers ?? [] });
    else {
      const row = rows.get(top) ?? { entry: top, helpers: [] };
      row.helpers.push(entry);
      rows.set(top, row);
    }
  }
  return INBOX_GROUPS.map((group) => ({
    group,
    rows: sorted.flatMap((entry) => {
      const row = rows.get(entry);
      return row && entry.group === group ? [row] : [];
    }),
  }));
}

/** 等你处理的条目按显示顺序排开（含挂在其他分组父条目下的 helper），⌘J 依次走过。 */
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
