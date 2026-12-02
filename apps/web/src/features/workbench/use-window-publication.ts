import { useEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

import { bindSceneInput } from "./scene-input.ts";
import { nextPaint, prepareScene } from "./scene-readiness.ts";
import { scenePrewarmSpent } from "./scene-resources.ts";
import { sceneTiming } from "./scene-timing.ts";
import { focusScene } from "./use-scene-publication.ts";
import type { WindowSceneHandoff, WindowSceneRequest, WindowSceneTarget } from "./window-scene.ts";

/** 在独立槽里准备目标，提交时直接显示它的实时画布。 */
export function useWindowPublication(
  root: RefObject<HTMLDivElement | null>,
  scene: WindowSceneHandoff,
  request: WindowSceneRequest | undefined,
  participant: boolean,
  speculative?: WindowSceneTarget,
  quiet = true,
  /** 本地呈现（ADR-0028，SIGO-290）：本机终端画面已在本地，目标结构出来就发布，不等绘制回执与接管确认。 */
  immediate = false,
) {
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
        await nextPaint();
        if (signal.aborted) return;
        const panel = slot.querySelector<HTMLElement>(
          ".workspace-tree:not([hidden])[data-scene-space]",
        );
        if (!panel) continue;
        const ready = await prepareScene(panel, Number(panel.dataset.sceneExpected), false, signal);
        if (!ready?.valid()) continue;
        sceneTiming(panel, ready.kind === "ready" ? "prewarm-ready" : "prewarm-needs-resize");
        break;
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
    if (!slot) return;
    const recovering = scene.snapshot().phase === "published";
    const publication = slot.dataset.sceneRole === "target" ? "candidate" : "current";
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, request.signal]);
    let timer: ReturnType<typeof setTimeout>;
    const arm = (message: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => scene.fail(request, message), 10_000);
    };
    arm("目标画面准备超时，请重试。");
    async function focusPublished(panel: HTMLElement) {
      const opener = document.activeElement;
      focusScene(panel, ticket.intent.focus);
      await nextPaint();
      if (
        !signal.aborted &&
        (document.activeElement === document.body || document.activeElement === opener)
      )
        focusScene(panel, ticket.intent.focus);
    }
    async function run(slot: HTMLElement) {
      let published = recovering;
      let sizing = false;
      let first = true;
      while (!signal.aborted) {
        if (first) await Promise.resolve();
        else await nextPaint();
        first = false;
        if (signal.aborted) return;
        if (!scene.revalidate(ticket)) return;
        // 没有 Space 的工作台没有要等的终端画面：直接提交空状态并收口。
        if (target.kind === "empty") {
          let accepted = false;
          flushSync(() => {
            accepted = scene.publish(ticket, publication);
          });
          if (!accepted || signal.aborted) return;
          const displayed = scene.snapshot().displayed;
          if (displayed) await ticket.intent.navigate(displayed);
          if (signal.aborted) return;
          scene.finish();
          return;
        }
        const pane = target.kind === "workspace" ? target : undefined;
        const panel = pane
          ? slot.querySelector<HTMLElement>(
              `.workspace-tree:not([hidden])[data-scene-space="${CSS.escape(pane.spaceId)}"]${pane.tabId ? `[data-scene-tab="${CSS.escape(pane.tabId)}"]` : ""}`,
            )
          : slot.querySelector<HTMLElement>(".workbench-panes");
        if (!panel) continue;
        if (immediate) {
          let accepted = false;
          flushSync(() => {
            accepted = scene.publish(ticket, publication, panel.dataset.sceneTab);
          });
          if (!accepted || signal.aborted) return;
          sceneTiming(panel, "published");
          sceneTiming(panel, "live");
          const displayed = scene.snapshot().displayed;
          if (displayed) await ticket.intent.navigate(displayed);
          if (signal.aborted) return;
          sceneTiming(panel, "interactive");
          scene.finish();
          await focusPublished(panel);
          return;
        }
        const expected = pane ? Number(panel.dataset.sceneExpected ?? 0) : 1;
        const ready = await prepareScene(
          panel,
          expected,
          (published && !recovering) || sizing,
          signal,
        );
        if (!ready?.valid() || !scene.revalidate(ticket)) continue;
        if (ready.kind === "resize") {
          for (const viewer of ready.authorities) {
            bindSceneInput(viewer, ticket, scene);
            viewer.sizeForScene?.(ticket.signal);
          }
          sizing = true;
          continue;
        }
        if (recovering && !sizing) {
          for (const viewer of ready.authorities) {
            bindSceneInput(viewer, ticket, scene);
            viewer.sizeForScene?.(ticket.signal);
          }
          sizing = true;
          continue;
        }
        if (published) {
          const displayed = scene.snapshot().displayed;
          if (displayed) await ticket.intent.navigate(displayed);
          if (signal.aborted) return;
          for (const viewer of ready.authorities) viewer.sceneInput?.commit();
          sceneTiming(panel, "interactive");
          scene.finish();
          return;
        }
        if (!(await ready.backingReady(sizing)) || !scene.revalidate(ticket)) continue;
        if (!sizing) for (const viewer of ready.authorities) bindSceneInput(viewer, ticket, scene);
        let accepted = false;
        flushSync(() => {
          accepted = scene.publish(ticket, publication, panel.dataset.sceneTab);
        });
        if (!accepted || signal.aborted) return;
        sceneTiming(panel, "published");
        sceneTiming(panel, "live");
        published = true;
        arm("目标接管或尺寸确认超时，请重试。");
        await focusPublished(panel);
      }
    }
    void run(slot).catch(() => {
      if (!signal.aborted) scene.fail(request, "无法显示目标的完整画面，请重试。");
    });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [root, scene, request, participant, immediate]);
  return !!key && settled === key;
}
