import type { LayoutDocument } from "@sigo/layout/contract";
import { useEffect, useLayoutEffect, type RefObject } from "react";
import { flushSync } from "react-dom";

import { bindSceneInput } from "./scene-input.ts";
import { nextPaint, prepareScene } from "./scene-readiness.ts";
import { SceneBudgetExceeded, sceneBudgetMessage, sceneYieldEvent } from "./scene-resources.ts";
import { sceneTiming } from "./scene-timing.ts";
import type { SceneRequest, SpaceSwitch } from "./space-switch.ts";
import type { WindowSceneIntent } from "./window-scene.ts";

export function focusScene(panel: Element, focus?: WindowSceneIntent["focus"]) {
  const active = document.activeElement;
  if (
    active?.closest('[role="menu"], [role="listbox"]') ||
    (active?.matches('input, textarea, [contenteditable="true"]') &&
      !active.closest(".terminal-viewport"))
  )
    return;
  if (
    document.querySelector(
      ':modal, [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
    )
  )
    return;
  const viewport =
    panel.querySelector<HTMLElement>('[data-focused="true"] .terminal-viewport') ??
    panel.querySelector<HTMLElement>(".terminal-viewport");
  const input =
    focus !== "output" && viewport?.querySelector<HTMLElement>("textarea:not(:disabled, [inert])");
  (input || viewport)?.focus({ preventScroll: true });
}

function navigatePublished(scene: SpaceSwitch, request: SceneRequest) {
  const { ticket } = request.window;
  const target = request.window.scene.snapshot().displayed;
  if (target)
    void ticket.intent
      .navigate(target)
      .catch(() => scene.fail(request, "没能记录工作台地址，请重试。"));
}

function mark(
  request: SceneRequest,
  phase: "published" | "live" | "interactive",
  at = performance.timeOrigin + performance.now(),
) {
  if (import.meta.env.VITE_SIGO_TEST_HOOKS === "1")
    document.dispatchEvent(
      new CustomEvent("sigo:test:scene-timing", {
        detail: {
          phase,
          generation: request.generation,
          target: request.target,
          tabId: request.tabId,
          at,
        },
      }),
    );
}

/** 在窗口的同一槽内准备目标，最后一次提交同时切换 Tab、Space 和实时画布。 */
export function useScenePublication(
  panes: RefObject<HTMLElement | null>,
  scene: SpaceSwitch | undefined,
  request: SceneRequest | undefined,
  tabId: string | undefined,
  expected: number,
  focused: string | undefined,
  layoutVersion: unknown,
) {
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
            panes.current?.querySelector(
              `.workspace-tree[data-scene-space="${CSS.escape(request.target)}"][data-scene-tab="${CSS.escape(request.tabId ?? "")}"] [data-scene-images-missing]`,
            )
              ? "终端 Host 未能恢复此前显示的图片，请让程序重绘后重试。"
              : preparing
                ? "目标 Space 的画面准备超时，请重试。"
                : "目标终端接管或尺寸确认超时，暂时无法输入，请重试。",
          ),
        10_000,
      );
    };
    arm();
    const unsubscribe = scene.subscribe(arm);
    const yieldToVisible = (event: Event) => {
      const panel =
        event.target instanceof Element && event.target.closest<HTMLElement>(".workspace-tree");
      if (
        scene.snapshot().phase === "preparing" &&
        panel &&
        panel.dataset.sceneSpace === request.from &&
        panel.dataset.sceneTab === request.fromTabId
      )
        scene.fail(request, sceneBudgetMessage);
    };
    document.addEventListener(sceneYieldEvent, yieldToVisible);
    return () => {
      document.removeEventListener(sceneYieldEvent, yieldToVisible);
      unsubscribe();
      clearTimeout(timer);
    };
  }, [panes, scene, request]);
  useEffect(() => {
    if (!request || !scene || !scene.isCurrent(request)) return;
    const handoff = scene;
    const ticket = request;
    const sampling = new AbortController();
    const signal = AbortSignal.any([ticket.signal, sampling.signal]);
    const current = () => !signal.aborted && handoff.isCurrent(ticket);
    async function run() {
      let sizing = false;
      while (current()) {
        await nextPaint();
        if (!current() || tabId === undefined) continue;
        const panel = panes.current?.querySelector<HTMLElement>(
          `.workspace-tree[data-scene-space="${CSS.escape(ticket.target)}"][data-scene-tab="${CSS.escape(tabId)}"]`,
        );
        if (!panel) continue;
        const published = handoff.snapshot().phase === "published";
        const ready = await prepareScene(panel, expected, published || sizing, signal);
        if (!ready?.valid() || !current()) continue;
        if (ready.kind === "resize") {
          sceneTiming(panel, "scene-resize-request");
          for (const viewer of ready.authorities) {
            bindSceneInput(viewer, ticket, handoff);
            viewer.sizeForScene?.(ticket.signal);
          }
          sizing = true;
          continue;
        }
        if (!published) {
          if (!(await ready.backingReady(sizing)) || !current()) continue;
          if (!sizing)
            for (const viewer of ready.authorities) bindSceneInput(viewer, ticket, handoff);
          let accepted = false;
          flushSync(() => {
            accepted = handoff.publish(ticket);
          });
          if (!accepted || !current()) return;
          mark(ticket, "published");
          mark(ticket, "live");
          navigatePublished(handoff, ticket);
          if (focused) focusScene(panel, ticket.window.ticket.intent.focus);
          continue;
        }
        for (const viewer of ready.authorities) viewer.sceneInput?.commit();
        if (!current()) return;
        mark(ticket, "interactive");
        handoff.finish(ticket);
        return;
      }
    }
    void run().catch((error: unknown) => {
      if (current())
        handoff.fail(
          ticket,
          error instanceof SceneBudgetExceeded
            ? sceneBudgetMessage
            : "无法显示目标 Space 的完整画面，请重试。",
        );
    });
    return () => sampling.abort();
  }, [panes, scene, request, tabId, expected, focused, layoutVersion]);
}

/**
 * 本地呈现（ADR-0028，SIGO-290）：完整交接送进本工作台的请求（首次打开、就地呈现做不到的目标）不再准备、不等
 * 绘制回执与接管确认——本机终端常挂、画面已在本地，布局读到就当场发布并结束。
 */
export function usePresentedRequest(
  scene: SpaceSwitch | undefined,
  state: ReturnType<SpaceSwitch["snapshot"]> | undefined,
  spaces: LayoutDocument["spaces"],
  layoutKnown: boolean,
) {
  const request = state?.phase === "preparing" ? state.request : undefined;
  useLayoutEffect(() => {
    if (!scene || !request || !layoutKnown || !scene.isCurrent(request)) return;
    if (!request.window.scene.revalidate(request.window.ticket)) return;
    const target = spaces.find(({ id }) => id === request.target);
    if (!target || (request.tabId && !target.tabs.some(({ id }) => id === request.tabId))) {
      scene.fail(request, "目标 Space 或标签已删除，请重试。");
      return;
    }
    if (!scene.publish(request)) return;
    mark(request, "published");
    mark(request, "live");
    navigatePublished(scene, request);
    mark(request, "interactive");
    scene.finish(request);
  }, [scene, request, spaces, layoutKnown]);
}
