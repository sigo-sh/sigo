import { useEffect, useEffectEvent, type RefObject } from "react";

import { retainScene } from "./scene-cache.ts";
import { prepareScene, releaseSceneCanvas } from "./scene-canvas.ts";
import { scenePrewarmSpent } from "./scene-resources.ts";
import { sceneTiming } from "./scene-timing.ts";

interface Prewarm {
  scope: string;
  expected: number;
  settle(ready: boolean): void;
}

/** 一次只准备一个隐藏标签。确认整组画面后暂停订阅，只保留能直接展示的像素。 */
export function useScenePrewarm(
  ref: RefObject<HTMLDivElement | null>,
  cacheKey: string | undefined,
  options: Prewarm | undefined,
) {
  const settle = useEffectEvent((ready: boolean) => options?.settle(ready));
  const scope = options?.scope;
  const expected = options?.expected;
  useEffect(() => {
    const panel = ref.current;
    if (!panel || scope === undefined || !cacheKey) return;
    if (!expected || !panel.dataset.sceneSpace) {
      settle(false);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    panel.addEventListener(
      scenePrewarmSpent,
      () => {
        controller.abort();
        settle(false);
      },
      { signal },
    );
    let frame: number;
    const timer = setTimeout(() => {
      sceneTiming(panel, "prewarm-timeout");
      controller.abort();
      cancelAnimationFrame(frame);
      settle(false);
    }, 4_000);
    const sample = () => {
      frame = requestAnimationFrame(() => {
        void prepareScene(panel, expected, false, signal, true)
          .then((scene) => {
            if (!scene) {
              if (!signal.aborted) sample();
              return;
            }
            let retained = false;
            let ready = false;
            try {
              if (
                !signal.aborted &&
                panel.hidden &&
                matchesForeground(panel) &&
                panel.dataset.sceneKey === cacheKey &&
                scene.valid()
              ) {
                // 先留完整观察画面，前台接管后的新网格经实时回执再揭开。
                retained = retainScene(panel, scene, scope);
                ready = retained;
              }
              if (!signal.aborted) sceneTiming(panel, ready ? "prewarm-ready" : "prewarm-rejected");
            } finally {
              if (!retained) releaseSceneCanvas(scene.buffer);
            }
            if (!signal.aborted) {
              clearTimeout(timer);
              settle(ready);
            }
          })
          .catch(() => {
            // 预热失败时保留常规导航入口，由实际打开动作重新准备。
            if (!signal.aborted) {
              sceneTiming(panel, "prewarm-failed");
              clearTimeout(timer);
              settle(false);
            }
          });
      });
    };
    sample();
    return () => {
      controller.abort();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [ref, cacheKey, expected, scope]);
}

// 例如窗格区顶端出现横幅后，绝对定位的后台树可能占了不同矩形，不能沿用该像素坐标。
function matchesForeground(panel: HTMLElement) {
  const foreground = panel.parentElement?.querySelector(".workspace-tree:not([hidden])");
  if (!foreground) return false;
  const a = foreground.getBoundingClientRect();
  const b = panel.getBoundingClientRect();
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}
