import { watchDevicePixelRatio } from "@sigo/terminal-renderer/client";

import { releaseSceneCanvas, prepareScene } from "./scene-canvas.ts";
import { fitsSceneAllocation, forgetSceneBuffer } from "./scene-resources.ts";
import type { SceneRequest } from "./space-switch.ts";

type Prepared = NonNullable<Awaited<ReturnType<typeof prepareScene>>>;

interface Saved {
  scene: Pick<Prepared, "buffer" | "authorities" | "cacheValid">;
  identity: string;
  scope: string;
  prewarmed: boolean;
  stop(): void;
}

// backing 挂在对应标签下，沿用其整标签预算、失效和卸载。弱表只给这张画布附上凭据。
const saved = new WeakMap<HTMLElement, Saved>();

function bounds(node: Element) {
  const { x, y, width, height } = node.getBoundingClientRect();
  return [x, y, width, height];
}

function identity(panel: HTMLElement) {
  const shell = panel.closest(".workbench-shell");
  const region = panel.parentElement;
  if (!shell || !region || !panel.dataset.sceneKey || document.fonts.status !== "loaded") return;
  const style = getComputedStyle(shell);
  return JSON.stringify([
    panel.dataset.sceneKey,
    innerWidth,
    innerHeight,
    devicePixelRatio,
    bounds(region),
    bounds(shell),
    document.documentElement.className,
    document.documentElement.dataset.theme,
    document.documentElement.dataset.density,
    style.fontFamily,
    style.fontSize,
    style.color,
    style.backgroundColor,
    [...region.children].filter((child) => !child.classList.contains("workspace-tree")).map(bounds),
    [...panel.querySelectorAll("[data-slot=pane-card]")].map((card) => [
      card.getAttribute("data-status"),
      card.querySelector("[data-slot=pane-title]")?.textContent,
      card.querySelector("[data-slot=pane-subtitle]")?.textContent,
      card.querySelector('[role="alert"]')?.textContent,
      card.querySelector(".terminal-viewport")?.getAttribute("data-lost"),
    ]),
  ]);
}

export function discardCachedScene(panel: HTMLElement) {
  const entry = saved.get(panel);
  if (!entry) return;
  saved.delete(panel);
  delete panel.dataset.sceneReady;
  entry.stop();
  releaseSceneCanvas(entry.scene.buffer);
}

/** 只保留通过整组画面回执的缓冲。每个标签只持有一份。 */
export function retainScene(
  panel: HTMLElement,
  scene: Saved["scene"] & Pick<Prepared, "matchesGrid">,
  scope: string,
) {
  // 有已归零的 backing 时，整标签账本沿用上次开销，不能在这种标签里再挂一张未核算的表面。
  const candidate = !!panel.closest('[data-scene-role="target"]');
  if (
    (panel.hidden && !panel.hasAttribute("data-scene-prewarm")) ||
    panel.querySelector('canvas[width="0"], canvas[height="0"]') ||
    !scene.cacheValid() ||
    (!candidate && !panel.hasAttribute("data-scene-prewarm") && !scene.matchesGrid())
  )
    return false;
  const key = identity(panel);
  if (!key) return false;
  discardCachedScene(panel);
  const buffer = scene.buffer;
  buffer.className = "";
  buffer.hidden = true;
  panel.append(buffer);
  forgetSceneBuffer(buffer);
  const discard = () => discardCachedScene(panel);
  const changed = new AbortController();
  document.fonts.addEventListener("loading", discard, { signal: changed.signal });
  window.addEventListener("resize", discard, { signal: changed.signal });
  for (const viewer of scene.authorities)
    viewer.signal.addEventListener("abort", discard, { once: true, signal: changed.signal });
  const display = new MutationObserver(discard);
  display.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-density", "data-theme"],
  });
  const stopDpr = watchDevicePixelRatio(discard);
  saved.set(panel, {
    scene: { buffer, authorities: scene.authorities, cacheValid: scene.cacheValid },
    identity: key,
    scope,
    prewarmed: panel.hasAttribute("data-scene-prewarm"),
    stop: () => {
      changed.abort();
      stopDpr();
      display.disconnect();
    },
  });
  panel.dataset.sceneReady = "true";
  return true;
}

/** 离开尚未保留画面的标签时，利用仍可见的真实控制回执，为反向切换保留原尺寸表面。 */
export async function rememberOutgoingScene(
  root: HTMLElement,
  request: SceneRequest,
  expected: number,
  signal: AbortSignal,
) {
  if (!request.fromTabId || !expected) return;
  const panel = root.querySelector<HTMLElement>(
    `.workspace-tree[data-scene-space="${CSS.escape(request.from)}"][data-scene-tab="${CSS.escape(request.fromTabId)}"]:not([hidden])`,
  );
  if (panel) await retainDisplayedScene(panel, expected, request.scope, signal);
}

export async function retainDisplayedScene(
  panel: HTMLElement,
  expected: number,
  scope: string,
  signal: AbortSignal,
) {
  if (!panel.dataset.sceneKey || saved.has(panel) || panel.hidden) return;
  let prepared: Prepared | undefined;
  try {
    prepared = await prepareScene(panel, expected, true, signal);
    if (!prepared || signal.aborted || panel.hidden || !prepared.valid()) return;
    if (retainScene(panel, prepared, scope)) prepared = undefined;
  } catch {
    // 来源表面仅用于下次返回；本次目标仍须独立完成校尺和逐帧确认。
  } finally {
    releaseSceneCanvas(prepared?.buffer);
  }
}

export function takeCachedScene(
  panel: HTMLElement,
  request: Pick<SceneRequest, "target" | "tabId" | "scope">,
) {
  return consume(panel, request.target, request.tabId, request.scope, !!panel.hidden);
}

/** 候选槽在自己的网格里可见，整槽由外层隐藏。只有晋级之前能取出其首帧。 */
export function takeSlotScene(panel: HTMLElement) {
  return consume(
    panel,
    panel.dataset.sceneSpace,
    panel.dataset.sceneTab,
    panel.dataset.sceneKey,
    !!panel.closest('[data-scene-role="target"]'),
  );
}

function consume(
  panel: HTMLElement,
  space: string | undefined,
  tab: string | undefined,
  scope: string | undefined,
  staged: boolean,
) {
  const entry = saved.get(panel);
  if (!entry) return;
  const shell = panel.closest(".workbench-shell");
  const width = Math.round(innerWidth * devicePixelRatio);
  const height = Math.round(innerHeight * devicePixelRatio);
  if (
    !shell ||
    !fitsSceneAllocation(shell, 0, width * height) ||
    entry.scene.buffer.width !== width ||
    entry.scene.buffer.height !== height ||
    !staged ||
    !panel.isConnected ||
    panel.dataset.sceneSpace !== space ||
    panel.dataset.sceneTab !== tab ||
    scope !== entry.scope ||
    entry.identity !== identity(panel) ||
    !entry.scene.cacheValid() ||
    entry.scene.buffer.parentElement !== panel
  ) {
    discardCachedScene(panel);
    return;
  }
  saved.delete(panel);
  delete panel.dataset.sceneReady;
  entry.stop();
  return { ...entry.scene, prewarmed: entry.prewarmed };
}
