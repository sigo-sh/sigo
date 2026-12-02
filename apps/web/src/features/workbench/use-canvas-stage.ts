// 工作台主区的单画布舞台（ADR-0028，SIGO-286）：本机回环页面走本地呈现路径时，主区（`.workspace-stage`）建一块
// 单画布与布局引擎；窗格连接按页面元素找到它（canvasStageFor），在它上面开渲染器。
// 渲染提交线程可配置：本页 localStorage `sigo:render-thread` 为 `main` 时渲染模块在主线程画、提交，其余（默认）在
// 渲染 Worker 里。后端可强制：`sigo:render-backend` 为 `webgl2` 时不试 WebGPU，单画布用 WebGL2 的一个上下文画全部
// 窗格（SIGO-292）；选定的后端写在主区的 `data-canvas-backend` 上。
import {
  createTerminalRendererHost,
  type RendererBackendPreference,
  type RendererThread,
} from "@sigo/terminal-renderer/client";
import { useEffect, useLayoutEffect, useState } from "react";

import { CanvasStage } from "./canvas-stage.ts";
import { localPresentationRoute } from "./local-vt/local-channel.ts";

/** 渲染提交线程的开关（验收与体验测量用）。 */
export const RENDER_THREAD_SWITCH = "sigo:render-thread";

export function renderThread(): RendererThread {
  try {
    return localStorage.getItem(RENDER_THREAD_SWITCH) === "main" ? "main" : "worker";
  } catch {
    // 存储被禁用：按默认在渲染 Worker 里提交。
    return "worker";
  }
}

/** 渲染后端的开关（验收与排障用）。 */
export const RENDER_BACKEND_SWITCH = "sigo:render-backend";

export function renderBackend(): RendererBackendPreference {
  try {
    return localStorage.getItem(RENDER_BACKEND_SWITCH) === "webgl2" ? "webgl2" : "auto";
  } catch {
    // 存储被禁用：按默认先试 WebGPU。
    return "auto";
  }
}

interface Pending {
  readonly promise: Promise<CanvasStage | undefined>;
  resolve(stage: CanvasStage | undefined): void;
}

const pending = new WeakMap<Element, Pending>();

/** Promise 构造函数会同步换成真正的 resolve；这是之前的占位。 */
function unresolved(_stage: CanvasStage | undefined) {}
const stages = new WeakMap<Element, CanvasStage>();

function slot(element: Element): Pending {
  let entry = pending.get(element);
  if (!entry) {
    let resolve: (stage: CanvasStage | undefined) => void = unresolved;
    const promise = new Promise<CanvasStage | undefined>((settle) => {
      resolve = settle;
    });
    entry = { promise, resolve };
    pending.set(element, entry);
  }
  return entry;
}

/** 舞台还没建起来时最多等这么久：之后窗格按独立画布画（不让窗格卡住）。 */
const STAGE_WAIT_MS = 3000;

/** 窗格所在主区的单画布舞台；不在主区（单个终端页）或主区没有舞台时 undefined。 */
export async function canvasStageFor(element: Element): Promise<CanvasStage | undefined> {
  const host = element.closest(".workspace-stage");
  if (!host) return undefined;
  const ready = stages.get(host);
  if (ready) return ready;
  let timer: number | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = window.setTimeout(resolve, STAGE_WAIT_MS);
  });
  const stage = await Promise.race([slot(host).promise, timeout]);
  window.clearTimeout(timer);
  return stage;
}

/** 本页的本机终端走不走本地呈现（与窗格连接的判定同一个来源）。 */
export function useLocalPresentation(via: "local" | "relay"): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (via !== "local") return;
    let live = true;
    void localPresentationRoute().then((on) => {
      if (live) setEnabled(on);
    });
    return () => {
      live = false;
    };
  }, [via]);
  return via === "local" && enabled;
}

/**
 * 在主区元素上建单画布舞台；关掉、换元素或卸载时释放。主区随 Space 出现才挂上，元素用 callback ref 存的
 * state 传进来，挂上时 effect 才重跑。
 */
export function useCanvasStage(
  host: HTMLDivElement | null,
  enabled: boolean,
): CanvasStage | undefined {
  const [stage, setStage] = useState<CanvasStage>();
  useLayoutEffect(() => {
    if (!host || !enabled) return;
    const renderer = createTerminalRendererHost({
      thread: renderThread(),
      backend: renderBackend(),
    });
    const created = new CanvasStage(host, renderer.createSurface());
    stages.set(host, created);
    slot(host).resolve(created);
    void renderer.backend.then((backend) => {
      if (backend && stages.get(host) === created) host.dataset.canvasBackend = backend;
    });
    // oxlint-disable-next-line react-hooks-js/set-state-in-effect, react/set-state-in-effect -- 舞台依赖提交后的主区元素与外部渲染宿主，只能在 effect 里建好再交给渲染
    setStage(created);
    return () => {
      stages.delete(host);
      pending.delete(host);
      delete host.dataset.canvasBackend;
      created.dispose();
      renderer.dispose();
      setStage(undefined);
    };
  }, [host, enabled]);
  return stage;
}
