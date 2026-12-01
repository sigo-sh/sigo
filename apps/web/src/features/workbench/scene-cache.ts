import { watchDevicePixelRatio } from "@sigo/terminal-renderer/client";

import { releaseSceneCanvas, prepareScene } from "./scene-canvas.ts";
import { fitsSceneAllocation, forgetSceneBuffer } from "./scene-resources.ts";
import type { SceneRequest } from "./space-switch.ts";

type Prepared = NonNullable<Awaited<ReturnType<typeof prepareScene>>>;

interface Saved {
  scene: Pick<Prepared, "buffer" | "authorities" | "cacheValid">;
  identity: string;
  from: string;
  fromTabId: string | undefined;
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
    style.getPropertyValue("--fill-selected"),
    [...shell.querySelectorAll("[data-space-id]")].map((row) => [
      row.getAttribute("data-space-id"),
      row.textContent,
      bounds(row),
    ]),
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
  scene: Saved["scene"],
  request: Pick<SceneRequest, "scope" | "from" | "fromTabId">,
) {
  // 有已归零的 backing 时，整标签账本沿用上次开销，不能在这种标签里再挂一张未核算的表面。
  if (
    (panel.hidden && !panel.hasAttribute("data-scene-prewarm")) ||
    panel.querySelector('canvas[width="0"], canvas[height="0"]') ||
    !scene.cacheValid()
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
  const stopDpr = watchDevicePixelRatio(discard);
  saved.set(panel, {
    scene: { buffer, authorities: scene.authorities, cacheValid: scene.cacheValid },
    identity: key,
    from: request.from,
    fromTabId: request.fromTabId,
    scope: request.scope,
    prewarmed: panel.hasAttribute("data-scene-prewarm"),
    stop: () => {
      changed.abort();
      stopDpr();
    },
  });
  panel.dataset.sceneReady = "true";
  return true;
}

/** 首次离开同 Space 的标签时，利用仍可见的真实控制回执，为反向切换保留原尺寸表面。 */
export async function rememberOutgoingScene(
  request: SceneRequest,
  expected: number,
  signal: AbortSignal,
) {
  if (request.from !== request.target || !request.fromTabId || !expected) return;
  const panel = document.querySelector<HTMLElement>(
    `.workspace-tree[data-scene-space="${CSS.escape(request.from)}"][data-scene-tab="${CSS.escape(request.fromTabId)}"]:not([hidden])`,
  );
  if (!panel?.dataset.sceneKey || saved.has(panel)) return;
  let prepared: Prepared | undefined;
  try {
    prepared = await prepareScene(panel, expected, true, signal);
    if (!prepared || signal.aborted || panel.hidden || !prepared.valid() || !prepared.matchesGrid())
      return;
    if (
      retainScene(panel, prepared, {
        scope: request.scope,
        from: request.target,
        fromTabId: request.tabId,
      })
    )
      prepared = undefined;
  } catch {
    // 来源表面仅用于下次返回；本次目标仍须独立完成校尺和逐帧确认。
  } finally {
    releaseSceneCanvas(prepared?.buffer);
  }
}

export function takeCachedScene(panel: HTMLElement, request: SceneRequest) {
  const entry = saved.get(panel);
  if (!entry) return;
  const shell = panel.closest(".workbench-shell");
  const width = Math.round(innerWidth * devicePixelRatio);
  const height = Math.round(innerHeight * devicePixelRatio);
  // 同 Space 的表面不绘制侧栏和标签选中底，来源标签变化无需重建；跨 Space 仍绑定来源。
  const sameSpace = request.from === request.target && entry.from === request.target;
  if (
    !shell ||
    !fitsSceneAllocation(shell, 0, width * height) ||
    entry.scene.buffer.width !== width ||
    entry.scene.buffer.height !== height ||
    !panel.hidden ||
    !panel.isConnected ||
    panel.dataset.sceneSpace !== request.target ||
    panel.dataset.sceneTab !== request.tabId ||
    request.scope !== entry.scope ||
    (!sameSpace && (request.from !== entry.from || request.fromTabId !== entry.fromTabId)) ||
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
