import type { InboxEntry, TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";

import type { ComputerSpace } from "./computer-spaces.ts";
import { agentLabel } from "./pane-status.ts";
import { spaceTargetCore, type SpaceTargetFocus } from "./space-target.ts";
import { terminalSpaceKey } from "./terminal-spaces.ts";

// ⌘K 命令面板的数据（MainCards 画板 F3，DeskPalette）：把当前可见电脑上的终端、Space 和动作摊成可搜索的行。
// 终端 = Inbox 条目（上报过状态）加普通 live 终端，同一地址只留 Inbox 那条；普通 live 终端没有 cwd，
// 副标题只写电脑名。结果都标出所在电脑，终端再带 Space 名或 cwd 目录名。

type Directory = TerminalDirectory;
type Core = Directory["cores"][number];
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
  // 同一台机器经多条入口发现时，行副标题要带上机器名，同名 Space 才分得清（SIGO-195 review A1）。
  const machines = new Map(
    cores.flatMap((core) => (core.machine ? [[core.coreId, core.machine.name] as const] : [])),
  );
  const machineOf = (coreId: string) => machines.get(coreId);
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
    const machine = machineOf(reference.coreId);
    const meta = joinMeta([computer, machine, space ?? folderName(entry.cwd)]);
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
        machine,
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
      const machine = machineOf(coreId);
      const meta = joinMeta([computer, machine, space]);
      rows.push({
        kind: "terminal",
        id: `terminal:${coreId}:${terminal.address}`,
        reference: { environmentId, coreId, address: terminal.address },
        title,
        meta,
        status: null,
        tile: space ?? title,
        searchText: searchText([title, meta, machine, terminal.address]),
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
    meta: joinMeta([computer, space.machine?.name, space.core]),
    searchText: searchText([space.name, computer, space.machine?.name, space.core]),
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

/**
 * ⌘K「新建 Space」落在哪台电脑：侧栏筛选到一台时就是那台，「全部电脑」时是本机（Web 上就是打开的这台）。
 * 那台电脑还没读到目录或没有 core 时不能新建。组内和侧栏组头共用 `resolveSpaceCore`：
 * 焦点终端 core → 选中 Space core → 第一个 core（SIGO-195 review A2、SIGO-197 review）。
 */
export function newSpaceTarget(
  visible: readonly { local: boolean; directory: Directory | undefined }[],
  filtered: boolean,
  focus?: SpaceTargetFocus,
  selected?: SpaceTargetFocus,
): { directory: Directory; coreId: string } | undefined {
  const computer = filtered ? visible[0] : visible.find(({ local }) => local);
  const directory = computer?.directory;
  const coreId = spaceTargetCore({ directory, focus, selected });
  if (!directory || !coreId) return undefined;
  return { directory, coreId };
}

/**
 * 行标题里要用强调色标出的命中片段（DeskPalette 画板）：查询词里最长的、出现在标题里的那个，取第一处。
 * 没有命中（只匹配到副标题或地址）时 `hit` 为空。
 */
export function highlightMatch(
  text: string,
  query: string,
): { pre: string; hit: string; post: string } {
  const lower = text.toLowerCase();
  // 个别字符转小写后长度会变，下标对不上原文，这时不标。
  if (lower.length !== text.length) return { pre: text, hit: "", post: "" };
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  let best: { index: number; length: number } | undefined;
  for (const token of tokens) {
    const index = lower.indexOf(token);
    if (index < 0) continue;
    if (!best || token.length > best.length) best = { index, length: token.length };
  }
  if (!best) return { pre: text, hit: "", post: "" };
  return {
    pre: text.slice(0, best.index),
    hit: text.slice(best.index, best.index + best.length),
    post: text.slice(best.index + best.length),
  };
}
