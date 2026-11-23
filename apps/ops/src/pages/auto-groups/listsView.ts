/**
 * 平台词表 / 白名单页的展示派生（SIGLA-2346）：版本历史「改了什么」= 相邻两版的增删，域名「Added」= 它连续出现的
 * 最早一个版本。只做格式化，判定都在服务端。
 */
import type { OpsConfigVersionWire } from "../../platform/opsApi";
import { shortDate, stampUtc } from "../../platform/opsTime";
import type { VersionHistoryItem } from "./VersionHistory";

export function authorOf(id: string, operators: Record<string, string>): string {
  return id === "system" ? "Built in" : (operators[id] ?? id);
}

export function quote(items: readonly string[]): string {
  return items.map((item) => `“${item}”`).join(", ");
}

/** 两版之间的增删（版本历史「改了什么」）。 */
function diffLine(before: readonly string[] | undefined, after: readonly string[], noun: string) {
  if (before === undefined)
    return `${String(after.length)} ${noun}${after.length === 1 ? "" : "s"}`;
  const added = after.filter((item) => !before.includes(item));
  const removed = before.filter((item) => !after.includes(item));
  return (
    [
      added.length > 0 ? `Added ${quote(added)}` : null,
      removed.length > 0 ? `Removed ${quote(removed)}` : null,
    ]
      .filter((part) => part !== null)
      .join("; ") || "No changes"
  );
}

export function historyItems<T>(
  rows: ReadonlyArray<OpsConfigVersionWire & T> | undefined,
  operators: Record<string, string>,
  itemsOf: (row: T) => readonly string[],
  noun: string,
): VersionHistoryItem[] | null {
  if (rows === undefined) return null;
  return rows.map((row, index) => {
    const previous = rows[index + 1];
    return {
      key: row.version,
      version: `v${String(row.version)}`,
      live: index === 0,
      at: stampUtc(row.createdAt),
      by: authorOf(row.createdBy, operators),
      change: diffLine(previous === undefined ? undefined : itemsOf(previous), itemsOf(row), noun),
      reason: row.reason ?? (row.createdBy === "system" ? "Seeded with group chat v1." : null),
    };
  });
}

/** 域名的「Added」：它连续出现的最早一个版本是谁、何时加的。 */
export function domainAddedOf(
  host: string,
  rows: ReadonlyArray<OpsConfigVersionWire & { hosts: string[] }> | undefined,
  operators: Record<string, string>,
): string {
  if (rows === undefined) return "—";
  let first: (OpsConfigVersionWire & { hosts: string[] }) | null = null;
  for (const row of rows) {
    if (!row.hosts.includes(host)) break;
    first = row;
  }
  if (first === null) return "—";
  return first.createdBy === "system"
    ? `Built in · v${String(first.version)}`
    : `${authorOf(first.createdBy, operators)} · ${shortDate(first.createdAt)}`;
}
