import type { TerminalRenderer } from "@sigo/terminal-renderer/client";

import { preferredGrid, type ViewerConnection } from "./terminal-session-types.ts";

/** 视口只登记本次订阅的渲染器；重连会生成另一份凭据。 */
interface PaneSource {
  viewer: ViewerConnection;
  renderer: TerminalRenderer;
  live: boolean;
  imageVersion(): number | undefined;
  contentFits(cols: number, rows: number): boolean;
  revision: number;
}
const panes = new WeakMap<HTMLElement, PaneSource>();
export function registerScenePane(
  viewport: HTMLElement,
  viewer: ViewerConnection,
  renderer: TerminalRenderer,
  imageVersion: () => number | undefined,
  contentFits: PaneSource["contentFits"],
) {
  let live = false;
  const source = {
    viewer,
    renderer,
    imageVersion,
    contentFits,
    revision: 0,
    get live() {
      return live;
    },
    set live(complete: boolean) {
      if (!complete) this.revision++;
      live = complete;
    },
  };
  panes.set(viewport, source);
  viewer.signal.addEventListener(
    "abort",
    () => {
      if (panes.get(viewport) === source) panes.delete(viewport);
    },
    { once: true },
  );
  return source;
}

export function sceneViewports(panel: HTMLElement) {
  return [...panel.querySelectorAll<HTMLElement>(".terminal-viewport")].filter(
    (viewport) => !viewport.closest(".layout-leaf[hidden]"),
  );
}

export function liveSceneViewports(viewports: readonly HTMLElement[]) {
  return viewports.filter(
    (viewport) => !viewport.closest("[data-slot=pane-card][data-status=exited]"),
  );
}

/** 先等前台渲染回执，再开放后台的 Host / GPU 工作。 */
export async function foregroundSceneReady(panel: HTMLElement, signal: AbortSignal) {
  const viewports = liveSceneViewports(sceneViewports(panel));
  const frames = await Promise.all(
    viewports.map(async (viewport) => panes.get(viewport)?.renderer.whenRendered(signal)),
  );
  return frames.every((frame) => !!frame?.seq);
}

export async function confirmScenePane(
  viewport: HTMLElement,
  authority: HTMLElement | undefined,
  signal: AbortSignal,
  controlled: boolean,
) {
  const source = panes.get(viewport);
  const view = source?.viewer.terminal;
  const canvas = viewport.querySelector("canvas");
  const appearance = source?.renderer.appearance;
  const imageVersion = view?.imageVersion;
  if (
    !source?.live ||
    !view ||
    !canvas ||
    !appearance ||
    imageVersion === undefined ||
    appearance.dpr !== window.devicePixelRatio
  )
    return;
  const { viewer, revision } = source;
  const owner = authority && panes.get(authority)?.viewer;
  const receipt = owner?.receipt;
  function matchesGrid() {
    if (!authority || !owner?.terminal || !view) return false;
    const grid = preferredGrid(authority, owner.terminal);
    return view.cols === grid.cols && view.rows === grid.rows;
  }
  function valid() {
    if (
      !source ||
      !view ||
      !appearance ||
      imageVersion !== view.imageVersion ||
      imageVersion !== source.imageVersion() ||
      appearance.cols !== view.cols ||
      appearance.rows !== view.rows ||
      signal.aborted ||
      viewer.signal.aborted ||
      !source.live ||
      source.revision !== revision ||
      panes.get(viewport) !== source ||
      source.renderer.appearance !== appearance ||
      viewer.look !== viewport.dataset.sceneLook ||
      appearance.fontFamily !== viewport.dataset.sceneFontFamily ||
      appearance.fontSize !== Number(viewport.dataset.sceneFontSize) ||
      viewport.querySelector("canvas") !== canvas
    )
      return false;
    if (!controlled) return true;
    return !!receipt && !!owner?.host?.confirmed && owner.receipt === receipt && matchesGrid();
  }
  if (!valid()) return;
  let seq: number;
  try {
    ({ seq } = await source.renderer.whenRendered(signal));
  } catch (error) {
    if (!valid()) return;
    throw error;
  }
  if (!seq || !valid()) return;
  const offset = view.getScroll().offset;
  const prewarmed = viewport.closest(".workspace-tree[data-scene-prewarm]") !== null;
  const cacheValid = () =>
    panes.get(viewport) === source &&
    !viewer.signal.aborted &&
    !viewer.reconnectOnShow &&
    viewer.terminal === view &&
    view.getScroll().offset === offset &&
    !view.getSelection() &&
    ((prewarmed && !source.renderer.appearance && !viewport.contains(canvas)) ||
      (viewport.querySelector("canvas") === canvas && !!canvas.width && !!canvas.height)) &&
    view.cols === appearance.cols &&
    view.rows === appearance.rows &&
    source.imageVersion() === imageVersion &&
    view.imageVersion === imageVersion &&
    viewer.look === viewport.dataset.sceneLook &&
    appearance.fontFamily === viewport.dataset.sceneFontFamily &&
    appearance.fontSize === Number(viewport.dataset.sceneFontSize);
  function fitsAtCellSize() {
    if (
      !view ||
      !source ||
      viewport !== authority ||
      view.getScroll().offset ||
      view.getSelection()
    )
      return false;
    const grid = preferredGrid(viewport, view);
    return source.contentFits(grid.cols, grid.rows);
  }
  return {
    source,
    seq,
    viewport,
    imageSet: view.imageSet,
    valid,
    matchesGrid,
    cacheValid,
    fitsAtCellSize,
  };
}
