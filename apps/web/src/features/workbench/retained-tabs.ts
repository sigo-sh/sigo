import type { LayoutDocument, LayoutNode } from "@sigo/layout/contract";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";

import {
  PANE_STATE_BYTES,
  planSceneResources,
  sceneReclaimEvent,
  sceneWindowLimit,
} from "./scene-resources.ts";

type Space = LayoutDocument["spaces"][number];
type Tab = Space["tabs"][number];
export type TabKey = { spaceId: string; tabId: string };
export interface SceneRetention {
  target: TabKey | undefined;
  switching: boolean;
  generation?: number | undefined;
  windowPixels: number;
  limit?: typeof sceneWindowLimit;
}

/**
 * 后台保留预算（ADR-0015）。`recent` 只保留最近看过的标签，按 `duration` 回收；
 * `prewarm` 是 SIGO-174 的原型：进入 core 后把其余标签分批挂到后台，不按时间回收，只按预算和后台输出量回收。
 */
export const retainedTabLimits = {
  local: {
    panes: 12,
    bytes: 128 * 1024 * 1024,
    duration: 30_000,
    prewarm: { panes: 48, bytes: 256 * 1024 * 1024 },
  },
  relay: { panes: 8, bytes: 96 * 1024 * 1024, duration: 10_000, prewarm: undefined },
} as const;

export type RetainedTabLimits = (typeof retainedTabLimits)[keyof typeof retainedTabLimits];

/**
 * 预热原型的开关（SIGO-174）：本浏览器 localStorage 里写 `prewarm` 才启用，默认仍是只复用最近标签的热切换。
 * 原型在 hc 默认 200×120 的终端上首次切入 p95 未达到 50 ms 门槛（瓶颈记在票的证据里），达标前不替换默认策略。
 */
const RETENTION_KEY = "sigo:debug:tab-retention";

function readRetention(): "recent" | "prewarm" {
  try {
    return localStorage.getItem(RETENTION_KEY) === "prewarm" ? "prewarm" : "recent";
  } catch {
    return "recent";
  }
}

function costKey({ spaceId, tabId }: TabKey) {
  return JSON.stringify([spaceId, tabId]);
}

function sameTab(a: TabKey | undefined, b: TabKey | undefined) {
  return a?.spaceId === b?.spaceId && a?.tabId === b?.tabId;
}

function paneCount(node: LayoutNode): number {
  if (node.type === "row" || node.type === "column")
    return (node.children ?? []).reduce((total, child) => total + paneCount(child), 0);
  return 1;
}

/** 预热顺序：当前 Space 的标签在前，其余 Space 按布局顺序。 */
export function prewarmOrder(spaces: readonly Space[], spaceId: string | undefined): TabKey[] {
  const ordered = [
    ...spaces.filter(({ id }) => id === spaceId),
    ...spaces.filter(({ id }) => id !== spaceId),
  ];
  return ordered.flatMap((space) =>
    space.tabs.map((tab) => ({ spaceId: space.id, tabId: tab.id })),
  );
}

export interface RetainedPlan {
  /** `retainCanvas`：隐藏时是否保留画布像素；超出字节预算的后台标签只留仿真状态和查看流。 */
  panels: { space: Space; tab: Tab; visible: boolean; warm: boolean; retainCanvas: boolean }[];
  /** 仍在预算内的最近标签（下一轮的历史）。 */
  recent: TabKey[];
  scene?: ReturnType<typeof planSceneResources> & { retainedPanes: number; retainedBytes: number };
}

/**
 * 决定挂载哪些标签：选中的标签总是可见；后台先放最近看过的，再放预热标签，整标签计入窗格数与字节预算。
 * 被后台输出量回收过的标签不再预热，等用户真正看过再说。
 */
export function planRetainedTabs({
  spaces,
  selected,
  candidates,
  warm,
  discarded,
  canvasBytes,
  maxPanes,
  maxBytes,
  scene,
}: {
  spaces: readonly Space[];
  selected: TabKey | undefined;
  candidates: readonly TabKey[];
  warm: readonly TabKey[];
  discarded: readonly TabKey[];
  /** 各标签实测的画布字节（还没量到的按 0）。 */
  canvasBytes: (key: TabKey) => number;
  maxPanes: number;
  maxBytes: number;
  scene?: SceneRetention | undefined;
}): RetainedPlan {
  const panels: RetainedPlan["panels"] = [];
  const recent: TabKey[] = [];
  const owner = (key: TabKey) => {
    const space = spaces.find(({ id }) => id === key.spaceId);
    const tab = space?.tabs.find(({ id }) => id === key.tabId);
    return space && tab ? { space, tab } : undefined;
  };
  const current = selected && owner(selected);
  if (current) panels.push({ ...current, visible: true, warm: false, retainCanvas: true });
  const targetKey = scene?.target;
  const target = targetKey && !sameTab(selected, targetKey) ? owner(targetKey) : undefined;
  const cost = (panel: typeof current) => {
    if (!panel || !scene) return { panes: 0, pixels: 0 };
    const panes = paneCount(panel.tab.root);
    const bytes = canvasBytes({ spaceId: panel.space.id, tabId: panel.tab.id });
    // 首次打开时按整窗像素预留；挂上后以各渲染图层实测总像素为下限。
    const pixels = Math.max(scene.windowPixels, Math.ceil(bytes / 4));
    return { panes, pixels };
  };
  const reserve =
    scene &&
    planSceneResources({
      limit: scene.limit ?? sceneWindowLimit,
      visible: cost(current),
      preparing: cost(target),
      windowPixels: scene.windowPixels,
      switching: scene.switching,
    });
  if (target && reserve?.fits)
    panels.push({ ...target, visible: false, warm: false, retainCanvas: true });
  const backgroundPanes = Math.min(maxPanes, reserve?.remainingPanes ?? maxPanes);
  const backgroundBytes = Math.min(maxBytes, reserve?.remainingBytes ?? maxBytes);
  let remaining = backgroundPanes;
  let remainingBytes = backgroundBytes;
  const seen: TabKey[] = selected ? [selected] : [];
  if (targetKey) seen.push(targetKey);
  const hidden = [
    ...candidates.map((entry) => ({ entry, warm: false })),
    ...warm
      .filter((entry) => !discarded.some((gone) => sameTab(gone, entry)))
      .map((entry) => ({ entry, warm: true })),
  ];
  // 第一轮按窗格数和状态预留挑出要挂的后台标签；第二轮再把剩下的字节按同一顺序分给画布像素，
  // 免得前面标签的大画布把后面标签的状态挤掉。
  const mounted: { found: { space: Space; tab: Tab }; entry: TabKey; warm: boolean }[] = [];
  if (remaining > 0)
    for (const { entry, warm: isWarm } of hidden) {
      if (seen.some((key) => sameTab(key, entry))) continue;
      seen.push(entry);
      const found = owner(entry);
      if (!found) continue;
      const panes = paneCount(found.tab.root);
      const state = panes * PANE_STATE_BYTES;
      if (panes > remaining || state > remainingBytes) {
        // 最近标签按使用顺序回收：放不下的这个及更早的都不留。预热标签只是跳过，后面更小的还能放。
        if (isWarm) continue;
        break;
      }
      remaining -= panes;
      remainingBytes -= state;
      if (!isWarm) recent.push(entry);
      mounted.push({ found, entry, warm: isWarm });
    }
  for (const { found, entry, warm: isWarm } of mounted) {
    // 画布装不下的标签只留仿真状态，切回时重新分配画布。
    const canvas = canvasBytes(entry);
    const retainCanvas = canvas <= remainingBytes;
    if (retainCanvas) remainingBytes -= canvas;
    panels.push({ ...found, visible: false, warm: isWarm, retainCanvas });
  }
  return {
    panels,
    // 准备中的热标签已经单独扣账，取消后保留原顺序和仍在的查看流。
    recent:
      target && reserve?.fits
        ? candidates.filter((entry) => sameTab(entry, targetKey) || recent.includes(entry))
        : recent,
    ...(reserve && {
      scene: {
        ...reserve,
        retainedPanes: backgroundPanes - remaining,
        retainedBytes: backgroundBytes - remainingBytes,
      },
    }),
  };
}

function subscribeVisibility(change: () => void) {
  document.addEventListener("visibilitychange", change);
  return () => document.removeEventListener("visibilitychange", change);
}

const readVisibility = () => !document.hidden;
const serverVisibility = () => true;

/** 空闲时推进一步；WebKit 没有 requestIdleCallback 时退回下一轮宏任务。 */
function whenIdle(step: () => void) {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(step, { timeout: 100 });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(step, 16);
  return () => clearTimeout(handle);
}

export function useRetainedTabs(
  spaces: readonly Space[],
  space: Space | undefined,
  tab: Tab | undefined,
  limits: RetainedTabLimits,
  suspended: boolean,
  scene?: SceneRetention,
) {
  const selected = space && tab ? { spaceId: space.id, tabId: tab.id } : undefined;
  const [retention] = useState(readRetention);
  const prewarm = retention === "prewarm" ? limits.prewarm : undefined;
  const [history, setHistory] = useState<{ current: TabKey | undefined; recent: TabKey[] }>({
    current: selected,
    recent: [],
  });
  // 预热按标签逐个推进：首帧只挂选中的标签，空闲时每次多挂一个，避免进入 core 时一次建满所有查看流。
  const [warmed, setWarmed] = useState(0);
  const [discarded, setDiscarded] = useState<TabKey[]>([]);
  const [costs, setCosts] = useState<ReadonlyMap<string, number>>(() => new Map());
  const changed = !sameTab(history.current, selected);
  const candidates =
    changed && history.current ? [history.current, ...history.recent] : history.recent;

  const pageVisible = useSyncExternalStore(subscribeVisibility, readVisibility, serverVisibility);
  const active = pageVisible && !suspended;
  // 页面进入后台或 core 断开时后台全部卸掉；回来后重新分批预热。
  if (!active && warmed > 0) setWarmed(0);
  if (changed && selected && discarded.some((entry) => sameTab(entry, selected)))
    setDiscarded(discarded.filter((entry) => !sameTab(entry, selected)));

  const generation = scene && (scene.generation ?? 0);
  const [reclaimed, setReclaimed] = useState<number>();
  if (reclaimed !== undefined && reclaimed !== generation) setReclaimed(undefined);
  useLayoutEffect(() => {
    if (generation === undefined) return;
    const reclaim = () => setReclaimed(generation);
    document.addEventListener(sceneReclaimEvent, reclaim);
    return () => document.removeEventListener(sceneReclaimEvent, reclaim);
  }, [generation]);
  const reclaiming = generation !== undefined && reclaimed === generation;
  const order = prewarm ? prewarmOrder(spaces, space?.id) : [];
  const plan = planRetainedTabs({
    spaces,
    selected,
    candidates,
    warm: order.slice(0, warmed),
    discarded,
    canvasBytes: (key) => costs.get(costKey(key)) ?? 0,
    maxPanes: active && !reclaiming ? (prewarm?.panes ?? limits.panes) : 0,
    maxBytes: prewarm?.bytes ?? limits.bytes,
    scene,
  });
  const warming = active && warmed < order.length;
  useEffect(() => {
    if (!warming) return;
    return whenIdle(() => setWarmed((count) => count + 1));
  }, [warming, warmed]);

  function forget(spaceId: string, tabId: string) {
    const key = { spaceId, tabId };
    setHistory((previous) => ({
      ...previous,
      recent: previous.recent.filter((entry) => !sameTab(entry, key)),
    }));
    if (prewarm)
      setDiscarded((previous) =>
        previous.some((entry) => sameTab(entry, key)) ? previous : [...previous, key],
      );
  }

  function recordCanvasBytes(spaceId: string, tabId: string, canvasBytes: number) {
    const key = costKey({ spaceId, tabId });
    setCosts((previous) =>
      previous.get(key) === canvasBytes ? previous : new Map(previous).set(key, canvasBytes),
    );
  }

  if (changed || history.recent.length !== plan.recent.length) {
    const current = candidates.find((entry) => sameTab(entry, selected)) ?? selected;
    setHistory({ current, recent: plan.recent });
  }
  return {
    panels: plan.panels,
    resources: plan.scene,
    forget,
    recordCanvasBytes,
    pageVisible,
    /** 预热模式下后台标签不按时间回收。 */
    duration: prewarm ? undefined : limits.duration,
    warming: prewarm ? warming : false,
  };
}
