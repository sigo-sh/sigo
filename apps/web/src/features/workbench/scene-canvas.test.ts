import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { prepareScene, releaseSceneCanvas } from "./scene-canvas.ts";
import { scenePixelUsage } from "./scene-resources.ts";

let shell: HTMLDivElement;
let panel: HTMLDivElement;

beforeEach(() => {
  shell = document.createElement("div");
  shell.className = "workbench-shell";
  panel = document.createElement("div");
  shell.append(panel);
  document.body.append(shell);
});
afterEach(() => {
  shell.remove();
  vi.restoreAllMocks();
});

it("离屏画布创建失败时及时释放预算，合法的空布局可重试", async () => {
  const context = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const signal = new AbortController().signal;
  await expect(prepareScene(panel, 0, false, signal)).rejects.toThrow("无法建立整窗画布");
  expect(scenePixelUsage(shell).bufferPixels).toBe(0);
  expect(context).toHaveBeenCalled();
  expect(await prepareScene(panel, 1, false, signal)).toBeUndefined();
});

it("释放场景时清空 backing 和已挂载的表面", () => {
  const canvas = document.createElement("canvas");
  canvas.className = "workbench-scene-canvas";
  shell.append(canvas);
  expect(scenePixelUsage(shell).surfacePixels).toBeGreaterThan(0);
  releaseSceneCanvas(canvas);
  expect(canvas.width * canvas.height).toBe(0);
  expect(scenePixelUsage(shell).surfacePixels).toBe(0);
});

it("预算失败独立于普通画布错误", async () => {
  const marker = document.createElement("div");
  marker.setAttribute("data-scene-over-budget", "");
  panel.append(marker);
  await expect(prepareScene(panel, 0, false, new AbortController().signal)).rejects.toMatchObject({
    name: "SceneBudgetExceeded",
  });
});
