import type { LayoutDocument, LayoutNode } from "@sigo/layout/contract";
import { useState, useSyncExternalStore } from "react";

type Space = LayoutDocument["spaces"][number];
type Tab = Space["tabs"][number];
type TabKey = { spaceId: string; tabId: string; canvasBytes?: number };
const BUFFER_BYTES_PER_PANE = 4 * 1024 * 1024;

export const retainedTabLimits = {
  local: { panes: 12, bytes: 128 * 1024 * 1024, duration: 30_000 },
  relay: { panes: 8, bytes: 96 * 1024 * 1024, duration: 10_000 },
} as const;

function sameTab(a: TabKey | undefined, b: TabKey | undefined) {
  return a?.spaceId === b?.spaceId && a?.tabId === b?.tabId;
}

function paneCount(node: LayoutNode): number {
  if (node.type === "row" || node.type === "column")
    return (node.children ?? []).reduce((total, child) => total + paneCount(child), 0);
  return 1;
}

function subscribeVisibility(change: () => void) {
  document.addEventListener("visibilitychange", change);
  return () => document.removeEventListener("visibilitychange", change);
}

const readVisibility = () => !document.hidden;
const serverVisibility = () => true;

export function useRetainedTabs(
  spaces: readonly Space[],
  space: Space | undefined,
  tab: Tab | undefined,
  maxHiddenPanes: number,
  maxHiddenBytes: number,
) {
  const selected = space && tab ? { spaceId: space.id, tabId: tab.id } : undefined;
  const [history, setHistory] = useState<{ current: TabKey | undefined; recent: TabKey[] }>({
    current: selected,
    recent: [],
  });
  const changed = !sameTab(history.current, selected);
  const candidates =
    changed && history.current ? [history.current, ...history.recent] : history.recent;

  const pageVisible = useSyncExternalStore(subscribeVisibility, readVisibility, serverVisibility);

  function forget(spaceId: string, tabId: string) {
    setHistory((previous) => ({
      ...previous,
      recent: previous.recent.filter((entry) => !sameTab(entry, { spaceId, tabId })),
    }));
  }

  function recordCanvasBytes(spaceId: string, tabId: string, canvasBytes: number) {
    setHistory((previous) => {
      const entry = previous.recent.find((candidate) => sameTab(candidate, { spaceId, tabId }));
      if (!entry || entry.canvasBytes === canvasBytes) return previous;
      return {
        ...previous,
        recent: previous.recent.map((candidate) =>
          candidate === entry ? { ...entry, canvasBytes } : candidate,
        ),
      };
    });
  }

  const panels: { space: Space; tab: Tab; visible: boolean }[] = [];
  const recent: TabKey[] = [];
  if (space && tab) panels.push({ space, tab, visible: true });
  let remaining = maxHiddenPanes;
  let remainingBytes = maxHiddenBytes;
  if (pageVisible && remaining > 0)
    for (const entry of candidates) {
      if (sameTab(entry, selected)) continue;
      const owner = spaces.find(({ id }) => id === entry.spaceId);
      const hiddenTab = owner?.tabs.find(({ id }) => id === entry.tabId);
      if (!owner || !hiddenTab) continue;
      const panes = paneCount(hiddenTab.root);
      remaining -= panes;
      remainingBytes -= panes * BUFFER_BYTES_PER_PANE + (entry.canvasBytes ?? 0);
      if (remaining < 0 || remainingBytes < 0) break;
      recent.push(entry);
      panels.push({ space: owner, tab: hiddenTab, visible: false });
    }
  if (changed || history.recent.length !== recent.length) {
    const current = candidates.find((entry) => sameTab(entry, selected)) ?? selected;
    setHistory({ current, recent });
  }
  return { panels, forget, recordCanvasBytes, pageVisible };
}
