import type { ComputerSpace, LayoutView } from "@sigo/layout/client";
import { nodeTerminals, type LayoutDocument } from "@sigo/layout/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";

// 手机 Spaces 的纯视图投影（SIGO-201）：把共享布局的 Space/Tab/Pane 和终端目录对齐，
// 让列表只展示真实 Space、详情能认出标签和窗格；不写布局，也不改变桌面的焦点。

export type Core = TerminalDirectory["cores"][number];
export type Terminal = Core["terminals"][number];

/** 一个标签里的窗格：终端地址和该地址在这台电脑目录里的展示。布局可能比目录新。 */
export interface SpacePaneView {
  address: string;
  /** 终端名；目录里没有这个地址时退回地址。 */
  label: string;
  live: boolean;
}

export interface SpaceTabView {
  id: string;
  name: string;
  panes: SpacePaneView[];
}

/** 一张 Space 卡片：关联工作树 Space 缩进在主检出 Space 的卡片里。 */
export interface SpaceCard {
  space: ComputerSpace;
  worktrees: ComputerSpace[];
}

export function tabDisplayName(tab: { name?: string | null | undefined }, index: number): string {
  return tab.name?.trim() || `标签 ${index + 1}`;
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

function paneView(directory: TerminalDirectory, coreId: string, address: string): SpacePaneView {
  const terminal = terminalAt(directory, coreId, address);
  return {
    address,
    label: terminal ? terminalLabel(terminal) : address,
    live: terminal?.state === "live",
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
  return space.tabs.map((tab, index) => ({
    id: tab.id,
    name: tabDisplayName(tab, index),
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
