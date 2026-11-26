import type { InboxEntry, TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";

import type { ComputerSpace } from "./computer-spaces.ts";
import { agentLabel } from "./pane-status.ts";
import { terminalSpaceKey } from "./terminal-spaces.ts";

// ⌘K 命令面板的数据（Main 画板 F3，DeskPalette）：把当前可见电脑上的终端、Space 和动作摊成可搜索的行。
// 终端 = Inbox 条目（上报过状态）加普通 live 终端，同一地址只留 Inbox 那条；普通 live 终端没有 cwd，
// 副标题只写电脑名。结果都标出所在电脑，终端再带 Space 名或 cwd 目录名。

type Core = TerminalDirectory["cores"][number];
type InboxGroup = InboxEntry["group"];

export interface PaletteTerminal {
  kind: "terminal";
  id: string;
  reference: TerminalReference;
  title: string;
  /** 「电脑 · Space 名 / 目录名」。 */
  meta: string;
  /** Inbox 分组；普通 live 终端没有状态。 */
  status: InboxGroup | null;
  /** 首字母方块用的名字：在 Space 里用 Space 名，否则用终端标题。 */
  tile: string;
  searchText: string;
}

export interface PaletteSpace {
  kind: "space";
  id: string;
  environmentId: string;
  coreId: string;
  spaceId: string;
  name: string;
  /** 「电脑」或「电脑 · core 名」（只有同名 Space 才带 core）。 */
  meta: string;
  searchText: string;
}

export type PaletteActionId = "new-terminal" | "new-space" | "settings" | "add-phone";

export interface PaletteAction {
  kind: "action";
  id: PaletteActionId;
  label: string;
  /** 右侧键位提示；没有就不显示。 */
  hint: string | undefined;
  searchText: string;
}

export type PaletteRow = PaletteTerminal | PaletteSpace | PaletteAction;

const GROUP_RANK: Record<InboxGroup, number> = { attention: 0, active: 1, done: 2, idle: 3 };

function folderName(cwd: string | null) {
  return cwd?.split("/").findLast(Boolean) ?? "";
}

function joinMeta(parts: readonly (string | undefined)[]) {
  return parts.filter((part): part is string => Boolean(part)).join(" · ");
}

function searchText(parts: readonly (string | undefined)[]) {
  return parts
    .filter((part): part is string => Boolean(part))
    .join(" ")
    .toLowerCase();
}

/** 终端行：Inbox 条目在前（按等你处理 > 出错 > 进行中 > 已完成 > 空闲），普通 live 终端补在后面。 */
export function terminalPaletteRows({
  environmentId,
  computer,
  cores,
  entries,
  spaceNames,
}: {
  environmentId: string;
  computer: string;
  cores: readonly Core[];
  entries: readonly InboxEntry[];
  spaceNames: ReadonlyMap<string, string>;
}): PaletteTerminal[] {
  const rows: PaletteTerminal[] = [];
  const seen = new Set<string>();
  const reported = entries
    .filter(({ reference }) => reference.environmentId === environmentId)
    .sort((left, right) => {
      const rank = GROUP_RANK[left.group] - GROUP_RANK[right.group];
      return rank || left.title.localeCompare(right.title);
    });
  for (const entry of reported) {
    const { reference } = entry;
    const key = terminalSpaceKey(reference.coreId, reference.address);
    seen.add(key);
    const space = spaceNames.get(key);
    const meta = joinMeta([computer, space ?? folderName(entry.cwd)]);
    rows.push({
      kind: "terminal",
      id: `terminal:${reference.coreId}:${reference.address}`,
      reference,
      title: entry.title,
      meta,
      status: entry.group,
      tile: space ?? entry.title,
      searchText: searchText([
        entry.title,
        meta,
        entry.message ?? undefined,
        agentLabel(entry.agent) ?? undefined,
        entry.agent ?? undefined,
        reference.address,
      ]),
    });
  }
  for (const { coreId, terminals } of cores) {
    for (const terminal of terminals) {
      const key = terminalSpaceKey(coreId, terminal.address);
      if (terminal.state !== "live" || seen.has(key)) continue;
      seen.add(key);
      const title = terminal.name || terminal.title || terminal.address;
      const space = spaceNames.get(key);
      const meta = joinMeta([computer, space]);
      rows.push({
        kind: "terminal",
        id: `terminal:${coreId}:${terminal.address}`,
        reference: { environmentId, coreId, address: terminal.address },
        title,
        meta,
        status: null,
        tile: space ?? title,
        searchText: searchText([title, meta, terminal.address]),
      });
    }
  }
  return rows;
}

/** Space 行；副标题标出所在电脑，同名 Space 才附 core 名（与侧栏一致）。 */
export function spacePaletteRows(
  spaces: readonly ComputerSpace[],
  computer: string,
  environmentId: string,
): PaletteSpace[] {
  return spaces.map((space) => ({
    kind: "space",
    id: `space:${space.coreId}:${space.spaceId}`,
    environmentId,
    coreId: space.coreId,
    spaceId: space.spaceId,
    name: space.name,
    meta: joinMeta([computer, space.core]),
    searchText: searchText([space.name, computer, space.core]),
  }));
}

/**
 * 动作行：新建终端（打开 DeskNewTerminal，ADR-0008）、新建 Space、设置、添加手机。
 * 新建终端要有 Space 可放；Web 上 ⌘T 留给浏览器，`newTerminalHint` 为空。
 */
export function actionPaletteRows({
  canCreateTerminal,
  newTerminalHint,
  canCreateSpace,
  addPhone,
  settingsHint,
}: {
  canCreateTerminal: boolean;
  newTerminalHint: string | undefined;
  canCreateSpace: boolean;
  addPhone: boolean;
  settingsHint: string | undefined;
}): PaletteAction[] {
  const rows: PaletteAction[] = [];
  if (canCreateTerminal)
    rows.push({
      kind: "action",
      id: "new-terminal",
      label: "新建终端",
      hint: newTerminalHint,
      searchText: searchText(["新建终端", "new terminal"]),
    });
  if (canCreateSpace)
    rows.push({
      kind: "action",
      id: "new-space",
      label: "新建 Space",
      hint: undefined,
      searchText: searchText(["新建 Space", "new space"]),
    });
  rows.push({
    kind: "action",
    id: "settings",
    label: "设置",
    hint: settingsHint,
    searchText: searchText(["设置", "settings"]),
  });
  if (addPhone)
    rows.push({
      kind: "action",
      id: "add-phone",
      label: "添加手机",
      hint: undefined,
      searchText: searchText(["添加手机", "add phone"]),
    });
  return rows;
}

/** 查询串按空白拆词，每个词都要出现在行文字里；中文直接按子串匹配。空查询返回全部。 */
export function filterPaletteRows<T extends { searchText: string }>(
  rows: readonly T[],
  query: string,
): T[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...rows];
  return rows.filter((row) => tokens.every((token) => row.searchText.includes(token)));
}
