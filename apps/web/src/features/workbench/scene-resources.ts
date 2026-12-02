export const PANE_STATE_BYTES = 4 * 1024 * 1024;

/** 本机实验的窗口总预算。为仍在前台的视图和正在准备的目标同时留位。 */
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
}: {
  limit: { bytes: number; panes: number };
  visible: PanelResources;
  preparing: PanelResources;
}) {
  const visibleBytes = visible.panes * PANE_STATE_BYTES + visible.pixels * 4;
  const preparingBytes = preparing.panes * PANE_STATE_BYTES + preparing.pixels * 4;
  const remainingBytes = limit.bytes - visibleBytes - preparingBytes;
  const remainingPanes = limit.panes - visible.panes - preparing.panes;
  return {
    visibleBytes,
    preparingBytes,
    remainingBytes: Math.max(0, remainingBytes),
    remainingPanes: Math.max(0, remainingPanes),
    fits: remainingBytes >= 0 && remainingPanes >= 0,
  };
}

export class SceneBudgetExceeded extends Error {
  override readonly name = "SceneBudgetExceeded";
}

export const sceneBudgetMessage = "当前窗口的终端画面超过交接预算，请缩小窗口或减少窗格后重试。";

export const sceneBackingSelector = "canvas, [data-grid-cover-pixels]";

export function canvasPixels(layer: HTMLElement) {
  if (!(layer instanceof HTMLCanvasElement)) return Number(layer.dataset.gridCoverPixels ?? 0);
  return (
    Number(layer.dataset.backingWidth ?? layer.width) *
    Number(layer.dataset.backingHeight ?? layer.height)
  );
}

/** 按窗格实际驻留的 backing 核算像素。进程级内存由桌面测试独立读取。 */
export function scenePixelUsage(shell: Element) {
  let visiblePixels = 0,
    preparingPixels = 0,
    retainedPixels = 0;
  for (const layer of shell.querySelectorAll<HTMLElement>(
    `${sceneBackingSelector}, [data-grid-peak-pixels]`,
  )) {
    const count =
      layer.dataset.gridPeakPixels === undefined
        ? canvasPixels(layer)
        : Math.max(
            0,
            Number(layer.dataset.gridPeakPixels) -
              [...layer.querySelectorAll<HTMLElement>(sceneBackingSelector)].reduce(
                (sum, canvas) => sum + canvasPixels(canvas),
                0,
              ),
          );
    if (layer.closest('.workspace-tree[data-preparing], [data-scene-role="target"]'))
      preparingPixels += count;
    else if (layer.closest(".workspace-tree[hidden]")) retainedPixels += count;
    else visiblePixels += count;
  }
  return { visiblePixels, preparingPixels, retainedPixels };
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

export function fitsSceneAllocation(shell: Element, extraPixels: number, extraPanes = 0) {
  const usage = scenePixelUsage(shell);
  return planSceneResources({
    limit: sceneWindowLimit,
    visible: {
      panes: shell.querySelectorAll(".terminal-viewport").length,
      pixels: usage.visiblePixels + usage.retainedPixels + usage.preparingPixels,
    },
    preparing: { panes: extraPanes, pixels: extraPixels },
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
  peakPixels = width * height,
) {
  const panel = viewport.closest<HTMLElement>(
    ".workspace-tree, .window-scene-slot, [data-scene-role]",
  );
  if (!panel) return true;
  const shell = panel.closest(".workbench-shell");
  if (!shell) return false;
  // 旧 backing 尚在时也须计入实际使用量。
  const allowed = !width || fitsSceneAllocation(shell, peakPixels);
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
      viewport.removeAttribute(
        layer === "terminal" ? "data-scene-over-budget" : "data-scene-images-over-budget",
      );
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
