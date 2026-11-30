import { drawSceneChrome } from "./scene-chrome.ts";
import { confirmScenePane } from "./scene-panes.ts";

/** 已准备的终端层独立存放，DOM 继续承载窗格标题、命中和语义。 */
export async function prepareScene(
  panel: HTMLElement,
  expected: number,
  controlled: boolean,
  signal: AbortSignal,
) {
  const viewports = Array.from(panel.querySelectorAll<HTMLElement>(".terminal-viewport")).filter(
    (el) => el.offsetWidth,
  );
  if (viewports.length !== expected) return;
  const receipts = await Promise.all(
    viewports.map((viewport) => confirmScenePane(viewport, controlled)),
  );
  if (receipts.some((receipt) => !receipt)) return;
  const dpr = window.devicePixelRatio;
  if (signal.aborted) return;
  const buffer = document.createElement("canvas");
  buffer.width = Math.round(innerWidth * dpr);
  buffer.height = Math.round(innerHeight * dpr);
  const context = buffer.getContext("2d");
  if (!context) throw new Error("无法建立整窗画布");
  context.scale(dpr, dpr);
  for (const receipt of receipts) {
    if (!receipt || !receipt.canvas.isConnected || receipt.source.viewer.signal.aborted) return;
    const clip = receipt.viewport.getBoundingClientRect();
    context.save();
    context.beginPath();
    context.rect(clip.x, clip.y, clip.width, clip.height);
    context.clip();
    context.fillStyle = getComputedStyle(receipt.viewport).backgroundColor;
    context.fillRect(clip.x, clip.y, clip.width, clip.height);
    for (const layer of receipt.viewport.querySelectorAll("canvas")) {
      const rect = layer.getBoundingClientRect();
      if (rect.width && rect.height)
        context.drawImage(layer, rect.x, rect.y, rect.width, rect.height);
    }
    context.restore();
  }
  return { buffer, receipts, dpr };
}

/** 一次拷贝发布冻结场景。调用方在同一任务提交目标 DOM。 */
export function publishCanvas(
  scene: NonNullable<Awaited<ReturnType<typeof prepareScene>>>,
  shell: Element,
  from: string,
) {
  const { buffer } = scene;
  drawSceneChrome(buffer.getContext("2d")!, shell, from);
  const surface = document.createElement("canvas");
  surface.className = "workbench-scene-canvas";
  surface.setAttribute("aria-hidden", "true");
  surface.width = buffer.width;
  surface.height = buffer.height;
  surface.getContext("2d")!.drawImage(buffer, 0, 0);
  shell.append(surface);
  buffer.width = 0;
  buffer.height = 0;
  return surface;
}
