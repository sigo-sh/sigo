import { sceneGeometry } from "./scene-geometry.ts";
import { confirmScenePane, liveSceneViewports, sceneViewports } from "./scene-panes.ts";
import { SceneBudgetExceeded } from "./scene-resources.ts";

export function nextPaint() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

/** 收齐一组实时画布的绘制回执，发布前复核订阅与布局仍然有效。 */
export async function prepareScene(
  panel: HTMLElement,
  expected: number,
  controlled: boolean,
  signal: AbortSignal,
) {
  if (panel.querySelector("[data-scene-over-budget], [data-scene-images-over-budget]"))
    throw new SceneBudgetExceeded();
  const viewports = sceneViewports(panel);
  if (viewports.length !== expected || signal.aborted) return;
  const geometry = sceneGeometry(panel);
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
  const authorities = receipts.flatMap((receipt) =>
    receipt && !receipt.viewport.hasAttribute("data-scene-mirror") ? [receipt.source.viewer] : [],
  );
  const matchesGrid = () => receipts.every((receipt) => receipt?.matchesGrid());
  if (!matchesGrid()) return { kind: "resize" as const, authorities, valid };
  return {
    kind: "ready" as const,
    authorities,
    valid: () => valid() && matchesGrid(),
    async backingReady(resized: boolean) {
      if (!live.length) return valid();
      // GPU 回执可以先于 OffscreenCanvas backing 进入窗口。跨过一次绘制机会，
      // 再读实际图层的一个像素确认可合成。此像素只用作验证，不参与界面绘制。
      await nextPaint();
      if (resized && valid()) await nextPaint();
      if (!valid() || !matchesGrid()) return false;
      const pixel = document.createElement("canvas");
      pixel.width = pixel.height = 1;
      const context = pixel.getContext("2d", { willReadFrequently: true });
      if (!context) return false;
      return live.every((viewport) => {
        const canvas = viewport.querySelector("canvas");
        // 单画布上的窗格（SIGO-286）：视口里只有透明占位，像素在主区那块画布上，随 layout 同帧上屏；
        // 渲染器的绘制回执已经收齐，不再读占位的像素。
        if (canvas?.hasAttribute("data-surface-pane")) return true;
        if (!canvas?.width || !canvas.height) return false;
        context.clearRect(0, 0, 1, 1);
        context.drawImage(canvas, canvas.width >> 1, canvas.height >> 1, 1, 1, 0, 0, 1, 1);
        return (context.getImageData(0, 0, 1, 1).data[3] ?? 0) > 0;
      });
    },
  };
}
