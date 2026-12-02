import type { ComputerSpace, LayoutView } from "@sigo/layout/client";
import { nodeTerminals, paneTerminals, type LayoutDocument } from "@sigo/layout/contract";
import { tabLabel, type TerminalDirectory } from "@sigo/terminals/contract";

import { folderName } from "../inbox/inbox-view.ts";
import type { TerminalPlace } from "../terminal-link.ts";

// 手机 Spaces 的纯视图投影（SIGO-201）：把共享布局的 Space/Tab/Pane 和终端目录对齐，
// 让列表只展示真实 Space、详情能认出标签和窗格；不写布局，也不改变桌面的焦点。

export type Core = TerminalDirectory["cores"][number];
export type Terminal = Core["terminals"][number];
export type LayoutCore = { coreId: string; machine?: unknown };

/**
 * 区分本机 core 与 `hc machine` 目标：机器断开是单台机器的可预期状态，不应让整台电脑的 Space
 * 列表一直显示「布局暂时读不到」并让重试必然再失败（reviewer N2）。
 */
export function layoutFailureState(
  cores: readonly LayoutCore[],
  failedCoreIds: ReadonlySet<string>,
): { failed: boolean; failedCoreIds: ReadonlySet<string> } {
  const hasLocal = cores.some(({ machine }) => machine === undefined);
  return {
    failed: cores.some(
      ({ coreId, machine }) => failedCoreIds.has(coreId) && (!hasLocal || machine === undefined),
    ),
    failedCoreIds,
  };
}

/** 一个标签里的窗格：终端地址和该地址在这台电脑目录里的展示。布局可能比目录新。 */
export interface SpacePaneView {
  address: string;
  /** 终端名；目录里没有这个地址时退回地址。 */
  label: string;
  live: boolean;
  /** 终端页副标题上下文：cwd 目录名 + 电脑名；目录里没有这个地址时为空。 */
  place: TerminalPlace | undefined;
}

export interface SpaceTabView {
  id: string;
  name: string;
  panes: SpacePaneView[];
}

/** 目录里仍运行、但没有任何 Space 窗格引用的终端；旧版手机从终端列表还能打开它们。 */
export interface UnplacedTerminal {
  coreId: string;
  /** 机器目标优先显示机器名，本机 core 用 core 展示名。 */
  coreName: string;
  terminal: Terminal;
}

/**
 * 在线但还没有 Space 的机器行：布局读失败的 core 不算「还没有 Space」，否则同一台机器会同时
 * 出现「布局暂时读不到」和「在线 · 还没有 Space」（SIGO-195 review A8）。
 */
export function emptyMachineCores(
  directory: TerminalDirectory,
  layouts: readonly (LayoutView | undefined)[],
  spaces: readonly ComputerSpace[],
  failedCoreIds: ReadonlySet<string>,
): Core[] {
  const layoutByCore = new Map(
    directory.cores.map(({ coreId }, index) => [coreId, layouts[index]]),
  );
  return directory.cores.filter(
    (core) =>
      core.machine?.state === "connected" &&
      !failedCoreIds.has(core.coreId) &&
      Boolean(layoutByCore.get(core.coreId)) &&
      !spaces.some((space) => space.coreId === core.coreId),
  );
}

/** 一张 Space 卡片：关联工作树 Space 缩进在主检出 Space 的卡片里。 */
export interface SpaceCard {
  space: ComputerSpace;
  worktrees: ComputerSpace[];
}

export function terminalLabel(terminal: Pick<Terminal, "name" | "title" | "address">): string {
  return terminal.name?.trim() || terminal.title || terminal.address;
}

function terminalAt(
  directory: TerminalDirectory,
  coreId: string,
  address: string,
): Terminal | undefined {
  return directory.cores
    .find(({ coreId: id }) => id === coreId)
    ?.terminals.find(({ address: item }) => item === address);
}

/** 终端页副标题上下文：前台 cwd 的目录名 + 电脑名；cwd 旧版 core 可能不带。 */
export function terminalPlaceOf(
  terminal: { cwd?: string | null | undefined },
  computer: string,
): TerminalPlace {
  const folder = folderName(terminal.cwd ?? null);
  return { ...(folder ? { folder } : {}), ...(computer ? { computer } : {}) };
}

function paneView(directory: TerminalDirectory, coreId: string, address: string): SpacePaneView {
  const terminal = terminalAt(directory, coreId, address);
  return {
    address,
    label: terminal ? terminalLabel(terminal) : address,
    live: terminal?.state === "live",
    place: terminal ? terminalPlaceOf(terminal, directory.name) : undefined,
  };
}

/** 布局里一个 Space 的标签和窗格；布局读不到或 Space 已被另一端关闭时为空。 */
export function spaceTabs(
  layout: LayoutView | undefined,
  spaceId: string,
  directory: TerminalDirectory,
  coreId: string,
): SpaceTabView[] {
  const space = layout?.value?.spaces.find(({ id }) => id === spaceId);
  if (!space) return [];
  // 标签名与 herdr-app 一致：起过名用名字，否则跟随主窗格的 agent 标题或程序名。
  const terminals = directory.cores.find(({ coreId: id }) => id === coreId)?.terminals ?? [];
  return space.tabs.map((tab) => ({
    id: tab.id,
    name: tabLabel({ name: tab.name, panes: nodeTerminals(tab.root) }, terminals),
    panes: nodeTerminals(tab.root).map((address) => paneView(directory, coreId, address)),
  }));
}

/** 布局文档里的原始 Space（详情页判断是否已被另一端关闭用）。 */
export function layoutSpace(
  layout: LayoutView | undefined,
  spaceId: string,
): LayoutDocument["spaces"][number] | undefined {
  return layout?.value?.spaces.find(({ id }) => id === spaceId);
}

/** 在归组后的行里找打开着的 Space；另一端关掉后返回 undefined（reviewer N1）。 */
export function findOpenedSpace(
  rows: readonly ComputerSpace[],
  opened: { coreId: string; spaceId: string } | undefined,
): ComputerSpace | undefined {
  return opened
    ? rows.find(({ coreId, spaceId }) => coreId === opened.coreId && spaceId === opened.spaceId)
    : undefined;
}

/**
 * 目录里仍运行、但不在任何 Space 窗格里的终端：`hc run` 起的临时终端不再从手机上消失（reviewer N3）。
 * 布局还没读到的 core 先不猜，免得把已有 Space 的终端误报成未放入。
 */
export function unplacedTerminals(
  directory: TerminalDirectory,
  layouts: readonly (LayoutView | undefined)[],
): UnplacedTerminal[] {
  return directory.cores.flatMap((core, index) => {
    const layout = layouts[index];
    if (!layout?.value) return [];
    const placed = new Set(layout.value.spaces.flatMap((space) => paneTerminals(space)));
    return core.terminals
      .filter(({ address, state }) => state === "live" && !placed.has(address))
      .map((terminal) => ({
        coreId: core.coreId,
        coreName: core.machine?.name || core.name,
        terminal,
      }));
  });
}

/** 把归组后的扁平行变成卡片：关联工作树行挂到前一张卡片下；没有主检出 Space 时它自己是一张卡。 */
export function spaceCards(spaces: readonly ComputerSpace[]): SpaceCard[] {
  const cards: SpaceCard[] = [];
  for (const space of spaces) {
    const card = cards.at(-1);
    if (space.nested && card) card.worktrees.push(space);
    else cards.push({ space, worktrees: [] });
  }
  return cards;
}

/** 一个 Space 的标签数、窗格数；列表的辅助说明用。 */
export function spaceCounts(
  layout: LayoutView | undefined,
  spaceId: string,
): { tabs: number; panes: number } {
  const space = layout?.value?.spaces.find(({ id }) => id === spaceId);
  if (!space) return { tabs: 0, panes: 0 };
  return {
    tabs: space.tabs.length,
    panes: space.tabs.reduce((total, tab) => total + nodeTerminals(tab.root).length, 0),
  };
}
