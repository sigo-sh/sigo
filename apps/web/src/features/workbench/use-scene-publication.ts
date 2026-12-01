import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";

import { rememberOutgoingScene, retainScene, takeCachedScene } from "./scene-cache.ts";
import { prepareScene, publishCanvas, releaseSceneCanvas as release } from "./scene-canvas.ts";
import { bindSceneInput } from "./scene-input.ts";
import { SceneBudgetExceeded, sceneBudgetMessage, sceneYieldEvent } from "./scene-resources.ts";
import { sceneTiming } from "./scene-timing.ts";
import type { SceneRequest, SpaceSwitch } from "./space-switch.ts";

function nextPaint() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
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
  phase: "published" | "live" | "interactive" | "scene-stage-requested",
  cached = false,
  at = performance.timeOrigin + performance.now(),
) {
  if (import.meta.env.VITE_SIGO_TEST_HOOKS === "1")
    document.dispatchEvent(
      new CustomEvent("sigo:test:scene-timing", {
        detail: {
          phase,
          cached,
          generation: request.generation,
          target: request.target,
          tabId: request.tabId,
          at,
        },
      }),
    );
}

/** 画完一组才放行。失败时保留最后发布的完整目标，直到下一次完整发布或工作台卸载。 */
export function useScenePublication(
  panes: RefObject<HTMLElement | null>,
  scene: SpaceSwitch | undefined,
  request: SceneRequest | undefined,
  tabId: string | undefined,
  expected: number,
  displayedExpected: number,
  focused: string | undefined,
  layoutVersion: unknown,
  canUseDisplayedLayout: () => boolean,
) {
  const trigger = useRef<Element | null>(null);
  const sourceCount = useEffectEvent(() => displayedExpected);
  const surface = useRef<HTMLCanvasElement | undefined>(undefined);
  const staged = useRef<
    { request: SceneRequest; panel: HTMLElement; prewarmed: boolean } | undefined
  >(undefined);
  const presentCached = useEffectEvent(
    (scene: SpaceSwitch, request: SceneRequest, panel: HTMLElement) => {
      const shell = panel.closest(".workbench-shell");
      const cached = shell && takeCachedScene(panel, request);
      if (!cached || !shell) return false;
      for (const viewer of cached.authorities) bindSceneInput(viewer, request, scene);
      const shown = scene.publish(request, cached.prewarmed, () => {
        publishCanvas(cached.buffer, shell, request.window.ticket.target);
        release(surface.current);
        surface.current = cached.buffer;
        staged.current = { request, panel, prewarmed: cached.prewarmed };
        trigger.current = document.activeElement;
      });
      if (!shown) release(cached.buffer);
      return shown;
    },
  );
  // 同一输入任务内可能连续打开多个目标；等最终意图确定才消费表面，避免中间标签留下地址和画面。
  const showReady = useEffectEvent(() => {
    if (!scene) return;
    const { request, tryCache } = scene.snapshot();
    const target = request?.window.ticket.target;
    if (
      !tryCache ||
      !request ||
      target?.kind !== "workspace" ||
      target.paneId ||
      !request.tabId ||
      !canUseDisplayedLayout()
    )
      return;
    const panel = panes.current?.querySelector<HTMLElement>(
      `.workspace-tree[hidden][data-scene-ready][data-scene-space="${CSS.escape(request.target)}"][data-scene-tab="${CSS.escape(request.tabId)}"]`,
    );
    if (!panel) return;
    try {
      presentCached(scene, request, panel);
    } catch {
      scene.fail(request, "无法显示目标 Space 的完整画面，请重试。");
    }
  });
  useLayoutEffect(
    () =>
      scene?.subscribe(() => {
        const { request, tryCache } = scene.snapshot();
        if (request && tryCache)
          queueMicrotask(() => {
            if (scene.isCurrent(request) && request.window.scene.revalidate(request.window.ticket))
              showReady();
          });
      }),
    [scene],
  );
  useLayoutEffect(() => {
    const shown = staged.current;
    if (!shown || shown.request !== request || !scene || !scene.isCurrent(shown.request)) return;
    staged.current = undefined;
    navigatePublished(scene, shown.request);
    if (focused) focusScene(shown.panel);
    mark(shown.request, "published", true);
    if (!shown.prewarmed) scene.allowControl(shown.request);
  });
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
    let active = true;
    const sampling = new AbortController();
    let transition: ViewTransition | undefined;
    let buffer: HTMLCanvasElement | undefined;
    const current = () => active && handoff.isCurrent(ticket);
    const stop = () => {
      active = false;
      sampling.abort();
      transition?.skipTransition();
      release(buffer);
      buffer = undefined;
    };
    ticket.signal.addEventListener("abort", stop, { once: true });
    const panelForTarget = () =>
      tabId === undefined
        ? null
        : panes.current?.querySelector<HTMLElement>(
            `.workspace-tree[data-scene-space="${CSS.escape(ticket.target)}"][data-scene-tab="${CSS.escape(tabId)}"]`,
          );
    async function run() {
      if (handoff.snapshot().tryCache) {
        // 离开 React 提交栈，仍在本轮绘制前完成目标 DOM 和已准备的整窗表面交接。
        await Promise.resolve();
        if (!current()) return;
        const panel = panelForTarget();
        let shown = false;
        if (panel)
          flushSync(() => {
            shown = presentCached(handoff, ticket, panel);
          });
        if (!shown && current()) {
          // 保存旧标签与准备目标并行，旧标签的 Worker 或内存不足都不能阻塞这次导航。
          if (panes.current)
            void rememberOutgoingScene(panes.current, ticket, sourceCount(), sampling.signal);
          mark(ticket, "scene-stage-requested");
          handoff.prepare(ticket);
        }
      }
      while (current()) {
        const state = handoff.snapshot();
        if (state.phase === "presenting" && state.presentingPrewarm) {
          // 冻结面先交给合成器。若布局提交使 effect 重建，新一轮仍会接续恢复订阅。
          await nextPaint();
          await nextPaint();
          if (!current()) return;
          flushSync(() => handoff.allowControl(ticket));
          const panel = panelForTarget();
          const active = document.activeElement;
          if (
            panel &&
            focused &&
            (active === document.body ||
              active === trigger.current ||
              active?.matches('[role="tab"][aria-selected="true"]'))
          )
            focusScene(panel);
          continue;
        }
        await nextPaint();
        if (!current() || tabId === undefined) continue;
        const panel = panelForTarget();
        const shell = panel?.closest(".workbench-shell");
        if (!panel || !shell) continue;
        const phase = handoff.snapshot().phase;
        const published = phase === "published";
        const prepared = await prepareScene(
          panel,
          expected,
          published,
          sampling.signal,
          !published,
        );
        if (!prepared) continue;
        buffer = prepared.buffer;
        if (!current()) {
          release(buffer);
          return;
        }
        const show = () => {
          // 只有揭开首帧时补侧栏选中底，实时画面的缓冲供后续缓存。
          const next = publishCanvas(
            prepared.buffer,
            shell,
            published ? undefined : ticket.window.ticket.target,
          );
          release(surface.current);
          surface.current = next;
          buffer = undefined;
        };
        if (!published) {
          // CSS 始终保留捕获的旧根，直到 skip。ready 或调度迟到期间，真实 DOM、焦点和输入仍属于旧场景。
          if (!transition) {
            transition = document.startViewTransition({
              types: ["space-handoff"],
              update: () => {},
            });
            await transition.ready;
            if (!current()) return;
          }
          if (!prepared.valid()) {
            release(buffer);
            buffer = undefined;
            continue;
          }
          for (const viewer of prepared.authorities) bindSceneInput(viewer, ticket, handoff);
          let accepted = false;
          const commitStarted = performance.now();
          flushSync(() => {
            accepted = handoff.publish(ticket, false, show);
          });
          sceneTiming(panel, "scene-react-commit", commitStarted);
          if (!accepted || !current()) return;
          transition.skipTransition();
          navigatePublished(handoff, ticket);
          mark(ticket, "published");
          if (focused) focusScene(panel);
          await transition.finished;
          transition = undefined;
          if (!current()) return;
          flushSync(() => handoff.allowControl(ticket));
        } else {
          // 接管会同步触发两端的尺寸、DPR、历史滚动与图层变化。确认完新尺寸后，
          // 先让保留的完整旧表面继续覆盖，再复核组装好的目标，避免短暂过渡图层被展示。
          await nextPaint();
          if (!current()) return;
          await nextPaint();
          if (!current()) return;
          if (!prepared.valid()) {
            release(buffer);
            buffer = undefined;
            continue;
          }
          show();
          const liveAt = performance.timeOrigin + performance.now();
          await nextPaint();
          if (!current()) return;
          await nextPaint();
          if (!current()) return;
          if (!prepared.valid()) continue;
          const panes = prepared.authorities;
          if (
            panes.some(
              (viewer) =>
                !viewer.visible || !viewer.receipt || !viewer.host?.confirmed || !viewer.sceneInput,
            )
          ) {
            handoff.fail(ticket, "目标终端的输入权已变化，请重试。");
            return;
          }
          mark(ticket, "live", false, liveAt);
          for (const viewer of panes) viewer.sceneInput?.commit();
          if (!current()) return;
          if (!handoff.cacheEnabled || !retainScene(panel, prepared, ticket.scope))
            release(surface.current);
          surface.current = undefined;
          mark(ticket, "interactive");
          handoff.finish(ticket);
          return;
        }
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
    return () => {
      stop();
      ticket.signal.removeEventListener("abort", stop);
    };
  }, [panes, scene, request, tabId, expected, focused, layoutVersion]);
}
