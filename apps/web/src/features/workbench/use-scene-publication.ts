import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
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
) {
  const trigger = useRef<Element | null>(null);
  const sourceCount = useEffectEvent(() => displayedExpected);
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
    const mark = (
      phase: "published" | "live" | "interactive" | "scene-stage-requested",
      cached = false,
      at = performance.timeOrigin + performance.now(),
    ) => {
      if (import.meta.env.VITE_SIGO_TEST_HOOKS === "1")
        document.dispatchEvent(
          new CustomEvent("sigo:test:scene-timing", {
            detail: {
              phase,
              cached,
              generation: ticket.generation,
              target: ticket.target,
              tabId: ticket.tabId,
              at,
            },
          }),
        );
    };
    const navigate = () => {
      const window = ticket.window;
      if (window?.ticket.target)
        void window.ticket.intent
          .navigate(window.ticket.target)
          .catch(() => handoff.fail(ticket, "没能记录工作台地址，请重试。"));
    };
    let sizingStarted: number | undefined;
    async function run() {
      if (handoff.snapshot().tryCache) {
        // 离开 React 提交栈，仍在本轮绘制前完成目标 DOM 和已准备的整窗表面交接。
        await Promise.resolve();
        if (!current()) return;
        const panel = panelForTarget();
        const shell = panel?.closest(".workbench-shell");
        const cached = panel && shell && takeCachedScene(panel, ticket);
        if (cached && panel && shell) {
          buffer = cached.buffer;
          for (const viewer of cached.authorities) bindSceneInput(viewer, ticket, handoff);
          let accepted = false;
          const commitStarted = performance.now();
          flushSync(() => {
            accepted = handoff.publish(ticket, cached.prewarmed);
          });
          sceneTiming(panel, "scene-react-commit", commitStarted);
          if (!accepted || !current()) return;
          try {
            publishCanvas(buffer, shell, ticket.from);
          } catch {
            flushSync(() =>
              handoff.failBeforeReveal(ticket, "无法显示目标 Space 的完整画面，请重试。"),
            );
            return;
          }
          release(surface.current);
          surface.current = buffer;
          buffer = undefined;
          trigger.current = document.activeElement;
          navigate();
          mark("published", true);
          if (focused) focusScene(panel);
          if (!cached.prewarmed) flushSync(() => handoff.allowControl(ticket));
        } else {
          // 保存旧标签与准备目标并行，旧标签的 Worker 或内存不足都不能阻塞这次导航。
          if (panes.current)
            void rememberOutgoingScene(panes.current, ticket, sourceCount(), sampling.signal);
          mark("scene-stage-requested");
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
          published || phase === "sizing",
          sampling.signal,
          !!ticket.window,
        );
        if (!prepared) continue;
        buffer = prepared.buffer;
        if (!current()) {
          release(buffer);
          return;
        }
        const show = () => {
          // 只有揭开首帧时补侧栏选中底，实时画面的缓冲供后续缓存。
          const next = publishCanvas(prepared.buffer, shell, published ? undefined : ticket.from);
          release(surface.current);
          surface.current = next;
          buffer = undefined;
        };
        if (!published) {
          // CSS 始终保留捕获的旧根，直到 skip。ready 或调度迟到期间，真实 DOM、焦点和输入仍属于旧场景。
          transition ??= document.startViewTransition({
            types: ["space-handoff"],
            update: () => {},
          });
          try {
            await transition.ready;
          } catch (error) {
            if (!current() || prepared.valid()) throw error;
            transition.skipTransition();
            await transition.finished;
            transition = undefined;
            release(buffer);
            buffer = undefined;
            continue;
          }
          if (!current()) return;
          await nextPaint();
          if (!current()) return;
          await nextPaint();
          if (!current() || handoff.snapshot().phase !== phase) return;
          if (!prepared.valid()) {
            if (phase !== "sizing") {
              transition.skipTransition();
              await transition.finished;
              transition = undefined;
            }
            release(buffer);
            buffer = undefined;
            continue;
          }
          if (!ticket.window && !prepared.matchesGrid()) {
            // 整组已画好，旧根遮挡下只给目标尺寸权威前台身份。新几何重新取样后才能揭开。
            release(buffer);
            buffer = undefined;
            for (const viewer of prepared.authorities) bindSceneInput(viewer, ticket, handoff);
            sizingStarted = performance.now();
            flushSync(() => handoff.beginSizing(ticket));
            continue;
          }
          if (phase !== "sizing") {
            for (const viewer of prepared.authorities) bindSceneInput(viewer, ticket, handoff);
          }
          let accepted = false;
          const commitStarted = performance.now();
          flushSync(() => {
            accepted = handoff.publish(ticket);
          });
          sceneTiming(panel, "scene-react-commit", commitStarted);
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
          if (sizingStarted !== undefined) sceneTiming(panel, "scene-sizing", sizingStarted);
          navigate();
          mark("published");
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
          mark("live", false, liveAt);
          for (const viewer of panes) viewer.sceneInput?.commit();
          if (!current()) return;
          if (!handoff.cacheEnabled || !retainScene(panel, prepared, ticket.scope))
            release(surface.current);
          surface.current = undefined;
          mark("interactive");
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
