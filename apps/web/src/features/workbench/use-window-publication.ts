import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

import { retainScene, takeSlotScene } from "./scene-cache.ts";
import { prepareScene, publishCanvas, releaseSceneCanvas } from "./scene-canvas.ts";
import { bindSceneInput } from "./scene-input.ts";
import { scenePrewarmSpent } from "./scene-resources.ts";
import { sceneTiming } from "./scene-timing.ts";
import { focusScene } from "./use-scene-publication.ts";
import type { WindowSceneHandoff, WindowSceneRequest, WindowSceneTarget } from "./window-scene.ts";

const paint = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** 同一组真实窗格从后台观察转为前台接管，接管的布局和尺寸回执全部到达才揭开冻结面。 */
export function useWindowPublication(
  root: RefObject<HTMLDivElement | null>,
  scene: WindowSceneHandoff,
  request: WindowSceneRequest | undefined,
  participant: boolean,
  speculative?: WindowSceneTarget,
  quiet = true,
) {
  const surface = useRef<HTMLCanvasElement | undefined>(undefined);
  // 请求只拥有采样和输入。已展示的完整画面属于槽，直到下一次完整发布或该槽失去授权。
  useLayoutEffect(() => {
    return () => {
      releaseSceneCanvas(surface.current);
      surface.current = undefined;
    };
  }, [participant]);
  const key = speculative && JSON.stringify(speculative);
  const [settled, setSettled] = useState<string>();
  const [previous, setPrevious] = useState(key);
  if (previous !== key) {
    setPrevious(key);
    setSettled(undefined);
  }
  useEffect(() => {
    const slot = root.current;
    if (!key || !slot || !participant || !quiet || key === settled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const stop = () => {
      controller.abort();
      setSettled(key);
    };
    slot.addEventListener(scenePrewarmSpent, stop, { signal });
    const timer = setTimeout(stop, 2500);
    async function prepare(slot: HTMLElement) {
      while (!signal.aborted) {
        await paint();
        if (signal.aborted) return;
        const panel = slot.querySelector<HTMLElement>(
          ".workspace-tree:not([hidden])[data-scene-key]",
        );
        const scope = panel?.dataset.sceneKey;
        if (!panel || !scope) continue;
        const frame = await prepareScene(
          panel,
          Number(panel.dataset.sceneExpected),
          false,
          signal,
          true,
        );
        if (!frame) continue;
        if (!signal.aborted && frame.valid() && retainScene(panel, frame, scope)) {
          sceneTiming(panel, "prewarm-ready");
          break;
        }
        releaseSceneCanvas(frame.buffer);
      }
    }
    void prepare(slot)
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer);
        if (!signal.aborted) setSettled(key);
      });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [root, key, participant, quiet, settled]);
  useEffect(() => {
    if (!participant || !request?.target || request.signal.aborted) return;
    const ticket = request;
    const target = request.target;
    const slot = root.current;
    const shell = slot?.closest(".workbench-shell");
    if (!slot || !shell) return;
    const recovering = scene.snapshot().phase === "published";
    const publication = slot.dataset.sceneRole === "target" ? "candidate" : "current";
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, request.signal]);
    const clear = () => {
      releaseSceneCanvas(surface.current);
      surface.current = undefined;
    };
    let timer: ReturnType<typeof setTimeout>;
    const arm = (message: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => scene.fail(request, message), 10_000);
    };
    arm("目标画面准备超时，请重试。");
    async function focusPublished(panel: HTMLElement) {
      const opener = document.activeElement;
      focusScene(panel);
      await paint();
      if (
        !signal.aborted &&
        (document.activeElement === document.body || document.activeElement === opener)
      )
        focusScene(panel);
    }
    async function run(slot: HTMLElement, shell: Element) {
      let published = false;
      let first = true;
      while (!signal.aborted) {
        if (first) await Promise.resolve();
        else await paint();
        first = false;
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
        const cached = !published && takeSlotScene(panel);
        if (cached) {
          for (const viewer of cached.authorities) bindSceneInput(viewer, ticket, scene);
          surface.current = publishCanvas(cached.buffer, shell, target);
          if (!recovering)
            flushSync(() => scene.publish(ticket, publication, panel.dataset.sceneTab));
          if (signal.aborted) return;
          sceneTiming(panel, "prewarm-hit");
          published = true;
          arm("目标接管或尺寸确认超时，请重试。");
          await focusPublished(panel);
          continue;
        }
        const prepared = await prepareScene(panel, expected, published, signal, !published);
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
          const displayed = scene.snapshot().displayed;
          if (displayed) await ticket.intent.navigate(displayed);
          if (signal.aborted) return;
          clear();
          for (const viewer of prepared.authorities) viewer.sceneInput?.commit();
          scene.finish();
          return;
        }
        for (const viewer of prepared.authorities) bindSceneInput(viewer, ticket, scene);
        surface.current = publishCanvas(prepared.buffer, shell, target);
        if (!recovering)
          flushSync(() => scene.publish(ticket, publication, panel.dataset.sceneTab));
        if (signal.aborted) return;
        published = true;
        arm("目标接管或尺寸确认超时，请重试。");
        await focusPublished(panel);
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
  return !!key && settled === key;
}
