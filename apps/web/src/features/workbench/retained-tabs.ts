import type { LayoutDocument, LayoutNode } from "@sigo/layout/contract";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";

import { retainDisplayedScene } from "./scene-cache.ts";
import { foregroundSceneReady, sceneViewports } from "./scene-panes.ts";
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
  priority?: TabKey | undefined;
  layoutVersion?: number | undefined;
  limit?: typeof sceneWindowLimit;
  prewarm?: {
    root: RefObject<HTMLDivElement | null>;
    ready: boolean;
    remembered: ReadonlyMap<string, string>;
    scope: string;
  };
}

/** 最近访问标签与本机各 Space 的后台首帧共用预算。 */
export const retainedTabLimits = {
  local: {
    panes: 12,
    bytes: 128 * 1024 * 1024,
    duration: 30_000,
    prewarm: { panes: 24, bytes: 256 * 1024 * 1024 },
  },
  relay: {
    panes: 8,
    bytes: 96 * 1024 * 1024,
    duration: 10_000,
    prewarm: { panes: 8, bytes: 96 * 1024 * 1024 },
  },
} as const;

export type RetainedTabLimits = (typeof retainedTabLimits)[keyof typeof retainedTabLimits];

function readRetention() {
  try {
    return localStorage.getItem("sigo:debug:tab-retention");
  } catch {
    return null;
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

export function spaceEntryTab(space: Space, remembered: ReadonlyMap<string, string>) {
  return space.tabs.find(({ id }) => id === remembered.get(space.id)) ?? space.tabs[0];
}

/** 当前 Space 按标签顺序准备，其余 Space 只准备侧栏会打开的入口。 */
export function prewarmOrder(
  spaces: readonly Space[],
  spaceId: string | undefined,
  remembered?: ReadonlyMap<string, string>,
  tabId?: string,
): TabKey[] {
  const current = spaces.find(({ id }) => id === spaceId);
  const currentTabs = current?.tabs.map((tab) => ({ spaceId: current.id, tabId: tab.id })) ?? [];
  const index = currentTabs.findIndex((tab) => tab.tabId === tabId);
  if (index >= 0 && current) {
    const distance = new Map(current.tabs.map((tab, i) => [tab.id, Math.abs(i - index)]));
    currentTabs.sort((a, b) => distance.get(a.tabId)! - distance.get(b.tabId)!);
  }
  const otherTabs = spaces
    .filter(({ id }) => id !== spaceId)
    .flatMap((space) => {
      const entry = remembered && spaceEntryTab(space, remembered);
      const tabs = remembered ? (entry ? [entry] : []) : space.tabs;
      return tabs.map(({ id }) => ({ spaceId: space.id, tabId: id }));
    });
  return [...currentTabs, ...otherTabs];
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
  priority,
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
  priority?: TabKey | undefined;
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
  const pointed = priority && [...warm, ...candidates].some((entry) => sameTab(entry, priority));
  const hidden = [
    ...(priority && pointed
      ? [{ entry: priority, warm: !candidates.some((entry) => sameTab(entry, priority)) }]
      : []),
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
  cacheEnabled = false,
) {
  const selected = space && tab ? { spaceId: space.id, tabId: tab.id } : undefined;
  const [retention] = useState(readRetention);
  // 保留 SIGO-174 的实验组给现有性能对照用例。
  const prototype = retention === "prewarm" && limits === retainedTabLimits.local;
  const prewarm = retention !== "recent" && cacheEnabled ? limits.prewarm : undefined;
  const backgroundLimits = prototype ? { panes: 48, bytes: 256 * 1024 * 1024 } : prewarm;
  const [history, setHistory] = useState<{ current: TabKey | undefined; recent: TabKey[] }>({
    current: selected,
    recent: [],
  });
  // 预热按标签逐个推进：首帧只挂选中的标签，空闲时每次多挂一个，避免进入 core 时一次建满所有查看流。
  const scope = prototype
    ? ""
    : JSON.stringify([
        scene?.prewarm?.scope,
        scene?.layoutVersion,
        scene?.windowPixels,
        cacheEnabled,
      ]);
  const [progress, setProgress] = useState<{
    scope: string;
    admitted: TabKey[];
    pending?: TabKey;
  }>({ scope, admitted: [] });
  const { admitted, pending } = progress;
  const [discarded, setDiscarded] = useState<TabKey[]>([]);
  const [costs, setCosts] = useState<ReadonlyMap<string, number>>(() => new Map());
  const changed = !sameTab(history.current, selected);
  const candidates =
    changed && history.current ? [history.current, ...history.recent] : history.recent;

  const pageVisible = useSyncExternalStore(subscribeVisibility, readVisibility, serverVisibility);
  const active = pageVisible && !suspended;
  // 页面进入后台或 core 断开时后台全部卸掉；回来后重新分批预热。
  if (scope !== progress.scope || (!active && (admitted.length || pending))) {
    setProgress({ scope, admitted: [] });
    if (discarded.length) setDiscarded([]);
  }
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
  const order = prototype
    ? prewarmOrder(spaces, space?.id)
    : prewarm && space && scene?.prewarm
      ? prewarmOrder(spaces, space.id, scene.prewarm.remembered, tab?.id)
      : [];
  const priority = scene?.priority;
  // 中继只在空闲时探看两个邻近入口；明确指向的入口和近期标签沿用整组预算。
  const idle =
    limits === retainedTabLimits.relay
      ? order.filter((key) => !sameTab(key, selected)).slice(0, 2)
      : order;
  const ranked = priority ? [priority, ...idle.filter((key) => !sameTab(key, priority))] : idle;
  const options = {
    spaces,
    selected,
    candidates,
    priority,
    discarded,
    canvasBytes: (key: TabKey) => costs.get(costKey(key)) ?? 0,
    maxPanes: active && !reclaiming ? (backgroundLimits?.panes ?? limits.panes) : 0,
    maxBytes: backgroundLimits?.bytes ?? limits.bytes,
    scene,
  };
  // 只把预算能容纳的标签排入队列。新焦点会替换末尾后台项，回收后再次命中时重新取景。
  const eligible = planRetainedTabs({ ...options, warm: ranked })
    .panels.filter((panel) => panel.warm)
    .map(({ space, tab }) => ({ spaceId: space.id, tabId: tab.id }));
  const kept = admitted.filter((key) => eligible.some((item) => sameTab(key, item)));
  if (kept.length !== admitted.length && progress.scope === scope && active)
    setProgress({
      scope,
      admitted: kept,
      ...(pending && kept.some((key) => sameTab(key, pending)) && { pending }),
    });
  const next = eligible.find((key) => !kept.some((item) => sameTab(item, key)));
  const plan = planRetainedTabs({ ...options, warm: kept });
  const root = scene?.prewarm?.root;
  const sceneScope = scene?.prewarm?.scope;
  const [inputBusy, setInputBusy] = useState(false);
  const foregroundInputAt = useRef(Number.NEGATIVE_INFINITY);
  useEffect(() => {
    const element = root?.current;
    if (!element || !limits.prewarm || retention === "recent" || prototype) return;
    let quiet: ReturnType<typeof setTimeout>;
    const deferPrewarm = (event: Event) => {
      if (!(event.target instanceof Element && event.target.closest(".terminal-viewport"))) return;
      foregroundInputAt.current = performance.now();
      setInputBusy(true);
      clearTimeout(quiet);
      quiet = setTimeout(() => setInputBusy(false), 220);
    };
    element.addEventListener("keydown", deferPrewarm, { capture: true });
    element.addEventListener("pointerdown", deferPrewarm, { capture: true });
    return () => {
      clearTimeout(quiet);
      element.removeEventListener("keydown", deferPrewarm, { capture: true });
      element.removeEventListener("pointerdown", deferPrewarm, { capture: true });
    };
  }, [root, limits, retention, prototype]);
  const canWarm =
    active &&
    !inputBusy &&
    !scene?.switching &&
    (prototype || !!scene?.prewarm?.ready) &&
    !reclaiming;
  const warmPanel =
    canWarm &&
    !prototype &&
    pending &&
    (!next || !sameTab(next, priority)) &&
    plan.panels.find(
      (panel) =>
        panel.warm &&
        panel.retainCanvas &&
        pending?.spaceId === panel.space.id &&
        pending.tabId === panel.tab.id,
    );
  const isWarmingPanel = Boolean(warmPanel);
  const hasNext = Boolean(next);
  const firstAdmission = admitted.length === 0;
  const warming = canWarm && (isWarmingPanel || hasNext);
  const admitNext = useEffectEvent(() => {
    if (next)
      setProgress((previous) => ({
        ...previous,
        admitted: [...previous.admitted, next],
        pending: next,
      }));
  });
  useEffect(() => {
    if (!canWarm || isWarmingPanel || !hasNext) return;
    const controller = new AbortController();
    const { signal } = controller;
    let cancelIdle: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const whenQuiet = (run: () => void) => {
      const wait = foregroundInputAt.current + 200 - performance.now();
      if (signal.aborted) return;
      if (wait > 0) timer = setTimeout(() => whenQuiet(run), wait);
      else run();
    };
    const schedule = () => {
      cancelIdle = whenIdle(() => {
        if (prototype) {
          admitNext();
          return;
        }
        if (!firstAdmission) {
          whenQuiet(admitNext);
          return;
        }
        const foreground = root?.current?.querySelector<HTMLElement>(
          ".workspace-tree:not([hidden]):not([data-preparing])",
        );
        void (foreground ? foregroundSceneReady(foreground, signal) : Promise.resolve(false))
          .catch(() => false)
          .then((ready) => {
            if (signal.aborted) return;
            // 首屏回执之后留出一段可输入的时间，避免第一批后台观察与连续按键争用主线程。
            if (!ready || !foreground || sceneScope === undefined) {
              timer = setTimeout(schedule, 100);
              return;
            }
            timer = setTimeout(() => {
              whenQuiet(() => {
                const sampling = AbortSignal.any([signal, AbortSignal.timeout(150)]);
                void retainDisplayedScene(
                  foreground,
                  sceneViewports(foreground).length,
                  sceneScope,
                  sampling,
                ).then(() => whenQuiet(admitNext));
              });
            }, 250);
          });
      });
    };
    schedule();
    return () => {
      controller.abort();
      cancelIdle?.();
      clearTimeout(timer);
    };
  }, [
    canWarm,
    isWarmingPanel,
    hasNext,
    firstAdmission,
    next?.tabId,
    next?.spaceId,
    root,
    sceneScope,
    prototype,
  ]);

  function settleWarmTab(ready: boolean) {
    if (!ready && pending) forget(pending.spaceId, pending.tabId);
    setProgress((previous) => ({ scope: previous.scope, admitted: previous.admitted }));
  }

  function forget(spaceId: string, tabId: string) {
    const key = { spaceId, tabId };
    setHistory((previous) => ({
      ...previous,
      recent: previous.recent.filter((entry) => !sameTab(entry, key)),
    }));
    if (prewarm || prototype)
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
    duration: prototype ? undefined : limits.duration,
    releaseWarmPanes: !prototype,
    warming,
    warmTab: warmPanel ? pending : undefined,
    settleWarmTab,
  };
}
