import type { TerminalRenderer } from "@sigo/terminal-renderer/client";

import { SceneInput } from "./scene-input.ts";
import type { SceneRequest } from "./space-switch.ts";
import { preferredGrid, type ViewerConnection } from "./terminal-session-types.ts";

/** 视口只登记本次订阅的渲染器；重连会生成另一份凭据。 */
interface PaneSource {
  viewer: ViewerConnection;
  renderer: TerminalRenderer;
  live: boolean;
}
const panes = new WeakMap<HTMLElement, PaneSource>();
export function registerScenePane(
  viewport: HTMLElement,
  viewer: ViewerConnection,
  renderer: TerminalRenderer,
) {
  const source = { viewer, renderer, live: false };
  panes.set(viewport, source);
  viewer.signal.addEventListener(
    "abort",
    () => {
      if (panes.get(viewport) === source) panes.delete(viewport);
    },
    { once: true },
  );
  return source;
}

export function waitForSceneControl(viewer: ViewerConnection, request: SceneRequest) {
  viewer.sceneInput = new SceneInput(request, viewer.signal, () => viewer.sceneUnsent?.());
}
export async function confirmScenePane(viewport: HTMLElement, controlled: boolean) {
  const source = panes.get(viewport);
  const view = source?.viewer.terminal;
  const canvas = viewport.querySelector("canvas");
  if (!source?.live || !view || !canvas) return;
  const { viewer } = source;
  if (controlled) {
    const grid = preferredGrid(viewport, view);
    if (
      !viewer.receipt ||
      !viewer.host?.confirmed ||
      view.cols !== grid.cols ||
      view.rows !== grid.rows
    )
      return;
  }
  const { seq } = await source.renderer.whenRendered();
  if (
    !seq ||
    viewer.signal.aborted ||
    panes.get(viewport) !== source ||
    !source.live ||
    canvas !== viewport.querySelector("canvas")
  )
    return;
  return { source, seq, canvas, viewport };
}
