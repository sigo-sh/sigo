import { useEffect, useEffectEvent, type RefObject } from "react";

import { prepareScene } from "./scene-readiness.ts";
import { scenePrewarmSpent } from "./scene-resources.ts";
import { sceneTiming } from "./scene-timing.ts";

interface Prewarm {
  expected: number;
  settle(ready: boolean): void;
}

/** 按预算预热隐藏标签的实时渲染器，暂停后继续保留可用的画布。 */
export function useScenePrewarm(
  ref: RefObject<HTMLDivElement | null>,
  options: Prewarm | undefined,
) {
  const settle = useEffectEvent((ready: boolean) => options?.settle(ready));
  const expected = options?.expected;
  useEffect(() => {
    const panel = ref.current;
    if (!panel || expected === undefined) return;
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
        void prepareScene(panel, expected, false, signal)
          .then((scene) => {
            if (!scene) {
              if (!signal.aborted) sample();
              return;
            }
            if (signal.aborted) return;
            clearTimeout(timer);
            sceneTiming(panel, scene.kind === "ready" ? "prewarm-ready" : "prewarm-needs-resize");
            settle(true);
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
  }, [ref, expected]);
}
