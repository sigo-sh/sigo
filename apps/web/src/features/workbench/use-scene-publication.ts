import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";

import { prepareScene, publishCanvas } from "./scene-canvas.ts";
import { bindSceneInput } from "./scene-input.ts";
import type { SceneRequest, SpaceSwitch } from "./space-switch.ts";

function nextPaint() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function release(canvas: HTMLCanvasElement | undefined) {
  if (!canvas) return;
  canvas.remove();
  canvas.width = 0;
  canvas.height = 0;
}

export function focusScene(panel: Element) {
  if (
    document.querySelector(
      ':modal, [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
    )
  )
    return;
  const input =
    panel.querySelector<HTMLElement>('[data-focused="true"] .terminal-viewport textarea') ??
    panel.querySelector<HTMLElement>(".terminal-viewport textarea");
  input?.focus({ preventScroll: true });
}

/** 画完一组才放行。失败时保留最后发布的完整目标，直到下一次完整发布或工作台卸载。 */
export function useScenePublication(
  scene: SpaceSwitch | undefined,
  request: SceneRequest | undefined,
  tabId: string | undefined,
  expected: number,
  focused: string | undefined,
  layoutVersion: unknown,
) {
  const surface = useRef<HTMLCanvasElement | undefined>(undefined);
  useEffect(() => {
    const clear = () => {
      release(surface.current);
      surface.current = undefined;
    };
    const unsubscribe = scene?.subscribe(() => {
      if (scene.snapshot().phase === "idle") clear();
    });
    return () => {
      unsubscribe?.();
      clear();
    };
  }, [scene]);
  // 一个请求的每个阶段各有固定期限。布局重读和窗口变化可以重做取样，不能延长该阶段的期限。
  useEffect(() => {
    if (!scene || !request || !scene.isCurrent(request)) return;
    let timer: ReturnType<typeof setTimeout>;
    let wasPreparing: boolean | undefined;
    const arm = () => {
      if (!scene.isCurrent(request)) return;
      const preparing = scene.snapshot().phase === "preparing";
      if (wasPreparing === preparing) return;
      wasPreparing = preparing;
      clearTimeout(timer);
      timer = setTimeout(
        () =>
          scene.fail(
            request,
            preparing
              ? "目标 Space 的画面准备超时，请重试。"
              : "目标终端接管或尺寸确认超时，暂时无法输入，请重试。",
          ),
        10_000,
      );
    };
    arm();
    const unsubscribe = scene.subscribe(arm);
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [scene, request]);
  useEffect(() => {
    if (!request || !scene || !scene.isCurrent(request)) return;
    const handoff = scene;
    const ticket = request;
    let active = true;
    let transition: ViewTransition | undefined;
    let buffer: HTMLCanvasElement | undefined;
    const current = () => active && handoff.isCurrent(ticket);
    const stop = () => {
      active = false;
      transition?.skipTransition();
      release(buffer);
      buffer = undefined;
    };
    ticket.signal.addEventListener("abort", stop, { once: true });
    async function run() {
      while (current()) {
        await nextPaint();
        if (!current() || !tabId) continue;
        const panel = document.querySelector<HTMLElement>(
          `.workspace-tree[data-scene-space="${CSS.escape(ticket.target)}"][data-scene-tab="${CSS.escape(tabId)}"]`,
        );
        const shell = panel?.closest(".workbench-shell");
        if (!panel || !shell) continue;
        const published = handoff.snapshot().phase === "published";
        const prepared = await prepareScene(panel, expected, published, ticket.signal);
        if (!prepared) continue;
        buffer = prepared.buffer;
        if (!current()) {
          release(buffer);
          return;
        }
        const show = () => {
          const next = publishCanvas(prepared, shell, ticket.from);
          release(surface.current);
          surface.current = next;
          buffer = undefined;
        };
        if (!published) {
          // CSS 始终保留捕获的旧根，直到 skip。ready 或调度迟到期间，真实 DOM、焦点和输入仍属于旧场景。
          transition = document.startViewTransition({ types: ["space-handoff"], update: () => {} });
          await transition.ready;
          if (!current()) return;
          await nextPaint();
          if (!current()) return;
          await nextPaint();
          if (!current() || handoff.snapshot().phase !== "preparing") return;
          for (const receipt of prepared.receipts)
            if (receipt) bindSceneInput(receipt.source.viewer, ticket, handoff);
          let accepted = false;
          flushSync(() => {
            accepted = handoff.publish(ticket);
          });
          if (!accepted || !current()) return;
          try {
            show();
          } catch {
            flushSync(() =>
              handoff.failBeforeReveal(ticket, "无法显示目标 Space 的完整画面，请重试。"),
            );
            return;
          }
          transition.skipTransition();
          if (focused) focusScene(panel);
          await transition.finished;
          transition = undefined;
          if (!current() || handoff.snapshot().phase !== "presenting") return;
          flushSync(() => handoff.allowControl(ticket));
        } else {
          show();
          await nextPaint();
          if (!current()) return;
          await nextPaint();
          if (!current()) return;
          const panes = prepared.receipts.flatMap((receipt) =>
            receipt ? [receipt.source.viewer] : [],
          );
          if (
            panes.some(
              (viewer) =>
                !viewer.visible || !viewer.receipt || !viewer.host?.confirmed || !viewer.sceneInput,
            )
          ) {
            handoff.fail(ticket, "目标终端的输入权已变化，请重试。");
            return;
          }
          for (const viewer of panes) viewer.sceneInput?.commit();
          if (!current()) return;
          release(surface.current);
          surface.current = undefined;
          handoff.finish(ticket);
          return;
        }
      }
    }
    void run().catch(() => {
      if (current()) handoff.fail(ticket, "无法显示目标 Space 的完整画面，请重试。");
    });
    return () => {
      stop();
      ticket.signal.removeEventListener("abort", stop);
    };
  }, [scene, request, tabId, expected, focused, layoutVersion]);
}
