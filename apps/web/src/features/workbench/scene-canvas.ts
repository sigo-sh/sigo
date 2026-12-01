import { drawSpaceSelection } from "./scene-chrome.ts";
import { sceneGeometry } from "./scene-geometry.ts";
import { confirmScenePane, liveSceneViewports, sceneViewports } from "./scene-panes.ts";
import {
  fitsSceneAllocation,
  forgetSceneBuffer,
  reserveSceneBuffer,
  SceneBudgetExceeded,
  sceneReclaimEvent,
} from "./scene-resources.ts";
import { sceneTiming } from "./scene-timing.ts";
import type { WindowSceneTarget } from "./window-scene.ts";

export function releaseSceneCanvas(canvas: HTMLCanvasElement | undefined) {
  if (!canvas) return;
  forgetSceneBuffer(canvas);
  canvas.remove();
  canvas.width = 0;
  canvas.height = 0;
}

/** 为目标布局取得一组实时订阅回执，再冻结等比例的各视口；明确退出的终端可保留最终画面。 */
export async function prepareScene(
  panel: HTMLElement,
  expected: number,
  controlled: boolean,
  signal: AbortSignal,
  preview = false,
) {
  if (panel.querySelector("[data-scene-over-budget], [data-scene-images-over-budget]"))
    throw new SceneBudgetExceeded();
  const viewports = sceneViewports(panel);
  if (viewports.length !== expected || signal.aborted) return;
  const started = performance.now();
  const geometry = sceneGeometry(panel);
  const layoutDone = performance.now();
  const live = liveSceneViewports(viewports);
  if (live.some((el) => !el.offsetWidth)) return;
  const owners = new Map(
    live
      .filter((el) => !el.hasAttribute("data-scene-mirror"))
      .map((el) => [el.dataset.sceneAddress, el]),
  );
  if (controlled && live.some((viewport) => !owners.has(viewport.dataset.sceneAddress))) return;
  const receipts = await Promise.all(
    live.map((viewport) =>
      confirmScenePane(viewport, owners.get(viewport.dataset.sceneAddress), signal, controlled),
    ),
  );
  const observed = performance.now();
  const imageSets = new Map<string | undefined, string>();
  for (const receipt of receipts) {
    if (!receipt) return;
    const address = receipt.viewport.dataset.sceneAddress;
    if (imageSets.has(address) && imageSets.get(address) !== receipt.imageSet) return;
    imageSets.set(address, receipt.imageSet);
  }
  const valid = () =>
    !signal.aborted && geometry.valid() && receipts.every((receipt) => receipt?.valid());
  if (!valid()) return;
  const shell = panel.closest(".workbench-shell");
  if (!shell) return;
  // 新缓冲和 VT 的旧/新根；仍显示的旧表面已在 DOM 图层账里。
  if (!fitsSceneAllocation(shell, 0, geometry.width * geometry.height)) {
    if (panel.hasAttribute("data-scene-prewarm") || panel.closest("[data-scene-speculative]"))
      throw new SceneBudgetExceeded();
    if (shell.querySelector(".workspace-tree[hidden]")) {
      panel.dispatchEvent(new Event(sceneReclaimEvent, { bubbles: true }));
      return;
    }
    throw new SceneBudgetExceeded();
  }
  const buffer = document.createElement("canvas");
  let copied = false;
  try {
    buffer.width = geometry.width;
    buffer.height = geometry.height;
    reserveSceneBuffer(buffer, shell);
    const context = buffer.getContext("2d");
    if (!context) throw new Error("无法建立整窗画布");
    context.scale(geometry.dpr, geometry.dpr);
    for (const viewport of viewports) {
      const clip = viewport.getBoundingClientRect();
      const layers = viewport.querySelectorAll("canvas");
      const first = layers[0];
      if (!first) continue;
      const receipt = receipts.find((entry) => entry?.viewport === viewport);
      const origin = first.getBoundingClientRect();
      // 原网格只有空白部分溢出时，按真实像素显示文字与图片，保留新网格的行高。
      // 内容占满旧网格时继续完整适配，直到前台接管后的整屏回执。
      const scale =
        preview &&
        !controlled &&
        origin.width &&
        !receipt?.matchesGrid() &&
        receipt?.fitsAtCellSize()
          ? parseFloat(getComputedStyle(first).width) / origin.width
          : 1;
      context.save();
      context.beginPath();
      context.rect(clip.x, clip.y, clip.width, clip.height);
      context.clip();
      context.clearRect(clip.x, clip.y, clip.width, clip.height);
      for (const layer of layers) {
        const actual = layer.getBoundingClientRect();
        const rect =
          scale === 1
            ? actual
            : new DOMRect(
                origin.x + (actual.x - origin.x) * scale,
                origin.y + (actual.y - origin.y) * scale,
                actual.width * scale,
                actual.height * scale,
              );
        if (!layer.width || !layer.height || !rect.width || !rect.height) continue;
        // 实时画布先在布局坐标上对齐，再由浏览器按 DPR 合成。冻结面沿用相同顺序。
        context.drawImage(layer, Math.round(rect.x), Math.round(rect.y), rect.width, rect.height);
        if (layer === layers[0] && live.includes(viewport)) {
          // Worker 在 GPU 完成时发回执，跨线程 canvas 的新 backing 仍可能尚未送到此窗口。
          // 渲染器即使画空终端也用不透明底色；从本次实际复制的可见交集取样，透明则整组重做。
          const left = Math.max(0, clip.left, rect.left);
          const right = Math.min(innerWidth, clip.right, rect.right);
          const top = Math.max(0, clip.top, rect.top);
          const bottom = Math.min(innerHeight, clip.bottom, rect.bottom);
          if (right > left && bottom > top) {
            const x = Math.floor(((left + right) * geometry.dpr) / 2);
            const y = Math.floor(((top + bottom) * geometry.dpr) / 2);
            const alpha = context.getImageData(x, y, 1, 1).data[3] ?? 0;
            if (import.meta.env.VITE_SIGO_TEST_HOOKS === "1") {
              viewport.dispatchEvent(
                new CustomEvent("sigo:test:scene-copy", {
                  bubbles: true,
                  detail: {
                    alpha,
                    x,
                    y,
                    seq: receipt?.seq,
                    appearance: receipt?.source.renderer.appearance,
                    controlled,
                  },
                }),
              );
            }
            if (!alpha) {
              sceneTiming(panel, "scene-copy-empty");
              return;
            }
          }
        }
      }
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = getComputedStyle(viewport).backgroundColor;
      context.fillRect(clip.x, clip.y, clip.width, clip.height);
      context.restore();
    }

    sceneTiming(panel, "scene-layout", started, layoutDone);
    sceneTiming(panel, "scene-renderer-ready", layoutDone, observed);
    sceneTiming(panel, "scene-prepared", started);
    sceneTiming(panel, "scene-copy", observed);
    copied = true;
    const authorities = receipts.flatMap((receipt) =>
      receipt && !receipt.viewport.hasAttribute("data-scene-mirror") ? [receipt.source.viewer] : [],
    );
    // 热切只复用已通过实时回执的终端组。同终端的不同窗格各有绘制回执，只有尺寸权威需要接管。
    const cacheValid = () =>
      authorities.length > 0 &&
      receipts.length === expected &&
      receipts.every((receipt) => receipt?.cacheValid());
    return {
      buffer,
      authorities,
      valid,
      cacheValid,
      matchesGrid: () => receipts.every((receipt) => receipt?.matchesGrid()),
    };
  } finally {
    if (!copied) releaseSceneCanvas(buffer);
  }
}

/** 原缓冲直接成为冻结展示层，尺寸交接时最多同时持有旧表面和新缓冲各一张。 */
export function publishCanvas(
  buffer: HTMLCanvasElement,
  shell: Element,
  target?: WindowSceneTarget,
) {
  try {
    if (target?.kind === "workspace") drawSpaceSelection(buffer.getContext("2d")!, shell, target);
    buffer.hidden = false;
    buffer.className = "workbench-scene-canvas";
    buffer.setAttribute("aria-hidden", "true");
    const previous = shell.querySelector<HTMLCanvasElement>(":scope > .workbench-scene-canvas");
    shell.append(buffer);
    if (previous && previous !== buffer) releaseSceneCanvas(previous);
    forgetSceneBuffer(buffer);
    return buffer;
  } catch (error) {
    releaseSceneCanvas(buffer);
    throw error;
  }
}
