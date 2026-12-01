import { useEffect, type RefObject } from "react";
import { flushSync } from "react-dom";

import { prepareScene, publishCanvas, releaseSceneCanvas } from "./scene-canvas.ts";
import { bindSceneInput } from "./scene-input.ts";
import { focusScene } from "./use-scene-publication.ts";
import type { WindowSceneHandoff, WindowSceneRequest } from "./window-scene.ts";

const paint = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** 同一组真实窗格从后台观察转为前台接管，接管的布局和尺寸回执全部到达才揭开冻结面。 */
export function useWindowPublication(
  root: RefObject<HTMLDivElement | null>,
  scene: WindowSceneHandoff,
  request: WindowSceneRequest | undefined,
  participant: boolean,
) {
  useEffect(() => {
    if (!participant || !request?.target || request.signal.aborted) return;
    const ticket = request;
    const target = request.target;
    const slot = root.current;
    const shell = slot?.closest(".workbench-shell");
    if (!slot || !shell) return;
    const publication = slot.dataset.sceneRole === "target" ? "candidate" : "current";
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, request.signal]);
    let surface: HTMLCanvasElement | undefined;
    const clear = () => {
      releaseSceneCanvas(surface);
      surface = undefined;
    };
    signal.addEventListener("abort", clear, { once: true });
    let timer: ReturnType<typeof setTimeout>;
    const arm = (message: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => scene.fail(request, message), 10_000);
    };
    arm("目标画面准备超时，请重试。");
    async function run(slot: HTMLElement, shell: Element) {
      let published = false;
      while (!signal.aborted) {
        await paint();
        if (signal.aborted) return;
        if (!scene.revalidate(ticket)) return;
        const pane = target.kind === "workspace" ? target : undefined;
        const panel = pane
          ? slot.querySelector<HTMLElement>(
              `.workspace-tree:not([hidden])[data-scene-space="${CSS.escape(pane.spaceId)}"]${pane.tabId ? `[data-scene-tab="${CSS.escape(pane.tabId)}"]` : ""}`,
            )
          : slot.querySelector<HTMLElement>(".workbench-panes");
        if (!panel) continue;
        const expected = pane ? Number(panel.dataset.sceneExpected ?? 0) : 1;
        const prepared = await prepareScene(panel, expected, published, signal);
        if (!prepared) continue;
        if (!scene.revalidate(ticket) || !prepared.valid()) {
          releaseSceneCanvas(prepared.buffer);
          continue;
        }
        if (published) {
          // 新 backing 已画完且仍符合本端网格；跨过一帧让浏览器提交 Worker 图层再揭开。
          await paint();
          await paint();
          releaseSceneCanvas(prepared.buffer);
          if (signal.aborted || !prepared.valid()) continue;
          clear();
          for (const viewer of prepared.authorities) viewer.sceneInput?.commit();
          scene.cancel();
          return;
        }
        for (const viewer of prepared.authorities) bindSceneInput(viewer, ticket, scene);
        surface = publishCanvas(prepared.buffer, shell);
        flushSync(() => scene.publish(ticket, publication));
        if (signal.aborted) return;
        const opener = document.activeElement;
        focusScene(panel);
        published = true;
        arm("目标接管或尺寸确认超时，请重试。");
        await ticket.intent.navigate(target);
        await paint();
        if (
          !signal.aborted &&
          (document.activeElement === document.body || document.activeElement === opener)
        )
          focusScene(panel);
      }
    }
    void run(slot, shell).catch(() => {
      if (!signal.aborted) scene.fail(request, "无法显示目标的完整画面，请重试。");
    });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [root, scene, request, participant]);
}
