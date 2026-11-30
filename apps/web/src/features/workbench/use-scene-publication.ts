import { useEffect } from "react";
import { flushSync } from "react-dom";

import { prepareScene, publishCanvas } from "./scene-canvas.ts";
import { waitForSceneControl } from "./scene-panes.ts";
import type { SceneRequest, SpaceSwitch } from "./space-switch.ts";

function nextPaint() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

/** 画完一组才放行。请求被替换、布局版本变了或卸载都会取消本次取样。 */
export function useScenePublication(
  scene: SpaceSwitch | undefined,
  request: SceneRequest | undefined,
  tabId: string | undefined,
  expected: number,
  focused: string | undefined,
  layoutVersion: unknown,
) {
  useEffect(() => {
    if (!request || !scene || !tabId || request.signal.aborted) return;
    let active = true;
    let surface: HTMLCanvasElement | undefined;
    const release = () => {
      surface?.remove();
      if (surface) {
        surface.width = 0;
        surface.height = 0;
      }
    };
    const stop = () => {
      active = false;
      release();
    };
    request.signal.addEventListener("abort", stop, { once: true });
    const deadline = setTimeout(
      () => scene.fail(request, "工作台画面或终端接管超时，请重试。"),
      10_000,
    );
    async function run() {
      while (true) {
        await nextPaint();
        if (!active || !request || !scene || !tabId) return;
        const panel = document.querySelector<HTMLElement>(
          `.workspace-tree[data-scene-space="${CSS.escape(request.target)}"][data-scene-tab="${CSS.escape(tabId)}"]`,
        );
        const shell = panel?.closest(".workbench-shell");
        if (!panel || !shell) continue;
        const published = scene.snapshot().phase === "published";
        const prepared = await prepareScene(panel, expected, published, request.signal);
        if (!active || !prepared) continue;
        if (!published) {
          for (const receipt of prepared.receipts)
            if (receipt) waitForSceneControl(receipt.source.viewer, request);
          // Chromium 捕获完整旧根场景后，才在同一任务更换 DOM 和像素；不在抑制绘制的回调里等待 rAF。
          const transition = document.startViewTransition({
            types: ["space-handoff"],
            update: () => {
              if (!active || request.signal.aborted) return;
              flushSync(() => scene.publish(request));
              surface = publishCanvas(prepared, shell, request.from);
            },
          });
          await transition.ready;
          await nextPaint();
          await nextPaint();
          transition.skipTransition();
          await transition.finished;
          if (!active) return;
          flushSync(() => scene.allowControl(request));
          if (focused)
            panel
              .querySelector<HTMLElement>(".terminal-viewport textarea")
              ?.focus({ preventScroll: true });
        } else {
          const resized = publishCanvas(prepared, shell, request.from);
          release();
          surface = resized;
          await nextPaint();
          await nextPaint();
          if (active) {
            for (const receipt of prepared.receipts) {
              if (!receipt) continue;
              const viewer = receipt.source.viewer;
              const input = viewer.sceneInput;
              delete viewer.sceneInput;
              if (viewer.visible && viewer.receipt && viewer.host?.confirmed) input?.commit();
              else input?.cancel();
            }
            scene.finish(request);
          }
          return;
        }
      }
    }
    void run().catch((error: unknown) => {
      if (active) console.error("整窗绘制失败", error);
      if (active) scene.fail(request, "无法绘制目标 Space，请重试。");
    });
    return () => {
      stop();
      clearTimeout(deadline);
      request.signal.removeEventListener("abort", stop);
    };
  }, [scene, request, tabId, expected, focused, layoutVersion]);
}
