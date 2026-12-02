import { useEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

import { nextPaint } from "./after-paint.ts";
import { sceneTiming } from "./scene-timing.ts";
import { focusScene } from "./use-scene-publication.ts";
import type { WindowSceneHandoff, WindowSceneRequest, WindowSceneTarget } from "./window-scene.ts";

/** 悬停预挂载的候选最多挂这么久，之后暂停它的观察（数据通道与画面已就位）。 */
const SPECULATION_MS = 2500;

/**
 * 在独立槽里挂上目标：终端常挂、画面在本地（ADR-0028，SIGO-290），目标结构出来就发布，不等绘制回执与接管确认。
 * 悬停的候选（`speculative`）先挂一会儿再暂停观察。
 */
export function useWindowPublication(
  root: RefObject<HTMLDivElement | null>,
  scene: WindowSceneHandoff,
  request: WindowSceneRequest | undefined,
  participant: boolean,
  speculative?: WindowSceneTarget,
  quiet = true,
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
    const timer = setTimeout(() => setSettled(key), SPECULATION_MS);
    return () => clearTimeout(timer);
  }, [root, key, participant, quiet, settled]);
  useEffect(() => {
    if (!participant || !request?.target || request.signal.aborted) return;
    const ticket = request;
    const target = request.target;
    const slot = root.current;
    if (!slot) return;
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
      let first = true;
      while (!signal.aborted) {
        if (first) await Promise.resolve();
        else await nextPaint();
        first = false;
        if (signal.aborted) return;
        if (!scene.revalidate(ticket)) return;
        // 没有 Space 的工作台没有终端画面：直接提交空状态并收口。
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
    }
    void run(slot).catch(() => {
      if (!signal.aborted) scene.fail(request, "无法显示目标的完整画面，请重试。");
    });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [root, scene, request, participant]);
  return !!key && settled === key;
}
