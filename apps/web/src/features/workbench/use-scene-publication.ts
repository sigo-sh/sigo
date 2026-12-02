import type { LayoutDocument } from "@sigo/layout/contract";
import { useLayoutEffect } from "react";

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

/**
 * 完整交接送进本工作台的请求（ADR-0028，SIGO-290）（首次打开、就地呈现做不到的目标）不再准备、不等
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
