export const PANE_STATE_BYTES = 4 * 1024 * 1024;

/** 本机实验的窗口总预算。四窗格切换仍须给现有视图、目标视图和整窗覆盖层同时留位。 */
export const sceneWindowLimit = { bytes: 512 * 1024 * 1024, panes: 48 };

interface PanelResources {
  panes: number;
  pixels: number;
}

/** 像素按 RGBA8 估算，查看流和仿真状态按每窗格预留；浏览器的私有分配只能实测进程占用。 */
export function planSceneResources({
  limit,
  visible,
  preparing,
  windowPixels,
  switching,
  bufferPixels = 0,
  surfacePixels = 0,
}: {
  limit: { bytes: number; panes: number };
  visible: PanelResources;
  preparing: PanelResources;
  windowPixels: number;
  switching: boolean;
  bufferPixels?: number;
  surfacePixels?: number;
}) {
  const visibleBytes = visible.panes * PANE_STATE_BYTES + visible.pixels * 4;
  const preparingBytes = preparing.panes * PANE_STATE_BYTES + preparing.pixels * 4;
  const rootPixels = switching ? windowPixels : 0;
  // 当前冻结层和待发布缓冲各至少容纳整窗；VT 另捕获旧、新根。
  const surfaceBytes = Math.max(surfacePixels, rootPixels) * 4;
  const bufferBytes = Math.max(bufferPixels, rootPixels) * 4;
  const transitionBytes = rootPixels * 8;
  const remainingBytes =
    limit.bytes - visibleBytes - preparingBytes - bufferBytes - surfaceBytes - transitionBytes;
  const remainingPanes = limit.panes - visible.panes - preparing.panes;
  return {
    visibleBytes,
    preparingBytes,
    bufferBytes,
    surfaceBytes,
    transitionBytes,
    remainingBytes: Math.max(0, remainingBytes),
    remainingPanes: Math.max(0, remainingPanes),
    fits: remainingBytes >= 0 && remainingPanes >= 0,
  };
}

export class SceneBudgetExceeded extends Error {
  override readonly name = "SceneBudgetExceeded";
}

export const sceneBudgetMessage = "当前窗口的终端画面超过交接预算，请缩小窗口或减少窗格后重试。";

export function canvasPixels(layer: HTMLCanvasElement) {
  return (
    Number(layer.dataset.backingWidth ?? layer.width) *
    Number(layer.dataset.backingHeight ?? layer.height)
  );
}

const pendingBuffers = new Map<HTMLCanvasElement, Element>();

export function reserveSceneBuffer(canvas: HTMLCanvasElement, shell: Element) {
  pendingBuffers.set(canvas, shell);
}

export function forgetSceneBuffer(canvas: HTMLCanvasElement) {
  pendingBuffers.delete(canvas);
}

/** 窗格图层实测像素，另列尚未挂载的冻结缓冲。进程级内存由桌面测试独立读取。 */
export function scenePixelUsage(shell: Element) {
  let visiblePixels = 0,
    preparingPixels = 0,
    retainedPixels = 0,
    surfacePixels = 0,
    bufferPixels = 0;
  for (const layer of shell.querySelectorAll("canvas")) {
    const count = canvasPixels(layer);
    if (layer.matches(".workbench-scene-canvas")) surfacePixels += count;
    else if (layer.closest('.workspace-tree[data-preparing], [data-scene-role="target"]'))
      preparingPixels += count;
    else if (layer.closest(".workspace-tree[hidden]")) retainedPixels += count;
    else visiblePixels += count;
  }
  for (const [canvas, owner] of pendingBuffers)
    if (owner === shell) bufferPixels += canvasPixels(canvas);
  return { visiblePixels, preparingPixels, retainedPixels, surfacePixels, bufferPixels };
}

/** 预热按实际到达页面的解压字节限额。传输压缩和心跳开销另由中继链路的实测计数给出。 */
const relayWork = new WeakMap<Element, { at: number; credit: number; bytes: number }>();
const relayBurst = 2 * 1024 * 1024;
const relayRate = 256 * 1024;

export function admitPrewarmBytes(shell: Element, bytes: number, now = performance.now()) {
  const work = relayWork.get(shell) ?? { at: now, credit: relayBurst, bytes: 0 };
  work.credit = Math.min(relayBurst, work.credit + (Math.max(0, now - work.at) * relayRate) / 1000);
  work.at = now;
  work.bytes += bytes;
  const fits = work.credit >= bytes;
  work.credit = Math.max(0, work.credit - bytes);
  relayWork.set(shell, work);
  return fits;
}

export function windowSceneResources(shell: Element) {
  const pixels = scenePixelUsage(shell);
  const panes = shell.querySelectorAll(".terminal-viewport").length;
  const backingBytes = 4 * Object.values(pixels).reduce((total, count) => total + count, 0);
  return {
    panes,
    backingBytes,
    reservedPaneBytes: panes * PANE_STATE_BYTES,
    prewarmDecodedBytes: relayWork.get(shell)?.bytes ?? 0,
  };
}

export function fitsSceneAllocation(
  shell: Element,
  extraPixels: number,
  windowPixels = 0,
  extraPanes = 0,
) {
  const usage = scenePixelUsage(shell);
  return planSceneResources({
    limit: sceneWindowLimit,
    visible: {
      panes: shell.querySelectorAll(".terminal-viewport").length,
      pixels: usage.visiblePixels + usage.retainedPixels + usage.preparingPixels,
    },
    preparing: { panes: extraPanes, pixels: extraPixels },
    switching: windowPixels > 0,
    windowPixels,
    bufferPixels: usage.bufferPixels,
    surfacePixels: usage.surfacePixels,
  }).fits;
}

export const scenePrewarmSpent = "sigo:scene-prewarm-spent";
export const sceneReclaimEvent = "sigo:scene-reclaim";
export const sceneYieldEvent = "sigo:scene-yield";
const pressure = new WeakMap<
  HTMLElement,
  { event: string; waiting: boolean; retries: Map<string, () => void> }
>();

export function allowScenePaneCanvas(
  viewport: HTMLElement,
  width: number,
  height: number,
  retry: () => void,
  layer: "terminal" | "images" = "terminal",
) {
  const panel = viewport.closest<HTMLElement>(
    ".workspace-tree, .window-scene-slot, [data-scene-role]",
  );
  if (!panel) return true;
  const shell = panel.closest(".workbench-shell");
  if (!shell) return false;
  // 现有图层留在账上直到替换完成，提前为新图层、当前/待发布表面和 VT 预留。
  const rootPixels =
    Math.round(innerWidth * devicePixelRatio) * Math.round(innerHeight * devicePixelRatio);
  const switching = shell.querySelector(
    '.workspace-tree[data-preparing], .workspace-tree[data-scene-sizing], [data-scene-role="target"], .workbench-scene-canvas',
  );
  const allowed = !width || fitsSceneAllocation(shell, width * height, switching ? rootPixels : 0);
  const previous = pressure.get(viewport);
  if (!allowed && previous?.waiting) {
    previous.retries.set(layer, retry);
    return false;
  }
  if (
    !allowed &&
    !panel.hasAttribute("data-scene-prewarm") &&
    !panel.closest("[data-scene-speculative]")
  ) {
    let event: string | undefined;
    if (previous?.event !== sceneReclaimEvent && shell.querySelector(".workspace-tree[hidden]"))
      event = sceneReclaimEvent;
    else if (
      !panel.hidden &&
      !panel.hasAttribute("data-preparing") &&
      shell.querySelector(".workspace-tree[data-preparing]")
    )
      event = sceneYieldEvent;
    if (event && event !== previous?.event) {
      const attempt = { event, waiting: true, retries: new Map([[layer, retry]]) };
      pressure.set(viewport, attempt);
      viewport.dispatchEvent(new Event(event, { bubbles: true }));
      // React 提交回收后直接重试这次前台分配；旧 backing 保持挂载，无须等待下一次 ResizeObserver。
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          attempt.waiting = false;
          if (viewport.isConnected && !panel.hidden)
            for (const run of attempt.retries.values()) run();
          if (pressure.get(viewport) === attempt) pressure.delete(viewport);
        }),
      );
      return false;
    }
  }
  viewport.toggleAttribute(
    layer === "terminal" ? "data-scene-over-budget" : "data-scene-images-over-budget",
    !allowed,
  );
  return allowed;
}
