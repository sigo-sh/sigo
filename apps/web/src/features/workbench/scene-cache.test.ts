import { afterEach, beforeEach, expect, it } from "vitest";

import { discardCachedScene, retainScene, takeCachedScene } from "./scene-cache.ts";
import { scenePixelUsage } from "./scene-resources.ts";
import { SpaceSwitch } from "./space-switch.ts";

const handoff = new SpaceSwitch("本机 core");
handoff.registerTabs(() => "标签");
let panel: HTMLDivElement;
let shell: HTMLDivElement;
let buffer: HTMLCanvasElement;
const fonts = Object.assign(new EventTarget(), { status: "loaded" });
beforeEach(() => {
  Object.defineProperty(document, "fonts", { configurable: true, value: fonts });
  shell = document.createElement("div");
  shell.className = "workbench-shell";
  const region = document.createElement("div");
  panel = document.createElement("div");
  panel.className = "workspace-tree";
  Object.assign(panel.dataset, {
    sceneSpace: "B",
    sceneTab: "标签",
    sceneKey: "本机 core/B/标签/布局/焦点",
  });
  buffer = document.createElement("canvas");
  buffer.width = Math.round(innerWidth * devicePixelRatio);
  buffer.height = Math.round(innerHeight * devicePixelRatio);
  buffer.className = "workbench-scene-canvas";
  region.append(panel);
  shell.append(region, buffer);
  document.body.append(shell);
});
afterEach(() => {
  discardCachedScene(panel);
  shell.remove();
  Reflect.deleteProperty(document, "fonts");
});
function retain() {
  const request = handoff.request("A", "B");
  expect(retainScene(panel, scene(), request.scope)).toBe(true);
  panel.hidden = true;
  return request;
}

function scene(matchesGrid = true) {
  return { buffer, authorities: [], cacheValid: () => true, matchesGrid: () => matchesGrid };
}

it("预热保留完整观察网格，在前台校尺前可直接发布", () => {
  const request = handoff.request("A", "B");
  panel.hidden = true;
  panel.dataset.scenePrewarm = "true";
  expect(retainScene(panel, scene(false), request.scope)).toBe(true);
  expect(takeCachedScene(panel, request)?.buffer).toBe(buffer);
  expect(panel.dataset.sceneReady).toBeUndefined();
});

it("保留整标签接过原 backing，取出后清理旧所有者不破坏仍待发布的表面", () => {
  const request = retain();
  expect(scenePixelUsage(shell).retainedPixels).toBe(buffer.width * buffer.height);
  expect(takeCachedScene(panel, request)?.buffer).toBe(buffer);
  discardCachedScene(panel);
  expect(buffer.width).toBeGreaterThan(0);
  expect(takeCachedScene(panel, request)).toBeUndefined();
});
it("已清空的缓存 backing 必须回退到通用路径", () => {
  const request = retain();
  buffer.width = 0;
  expect(takeCachedScene(panel, request)).toBeUndefined();
  expect(scenePixelUsage(shell).retainedPixels).toBe(0);
});
it.each(["标题", "字体", "范围"])("切入前的%s变化使缓存失效并释放像素", (reason) => {
  const request = retain();
  if (reason === "标题") panel.dataset.sceneKey = "新标题";
  if (reason === "字体") fonts.dispatchEvent(new Event("loading"));
  expect(
    takeCachedScene(panel, reason === "范围" ? { ...request, scope: "另一个 core" } : request),
  ).toBeUndefined();
  expect(buffer.width).toBe(0);
});

it("侧栏名称变化后仍可复用目标窗格画面", () => {
  const button = document.createElement("button");
  button.dataset.spaceId = "A";
  button.textContent = "旧名称";
  shell.prepend(button);
  const request = retain();
  button.textContent = "新名称";
  expect(takeCachedScene(panel, request)?.buffer).toBe(buffer);
});

it("跨 Space 画面从不同 Space 和标签返回时复用", () => {
  const request = retain();
  expect(takeCachedScene(panel, { ...request, from: "C", fromTabId: "其他来源" })?.buffer).toBe(
    buffer,
  );
});

it("同 Space 已显示的标签从不同来源标签返回时复用完整表面", () => {
  const request = handoff.request("B", "B");
  expect(retainScene(panel, scene(), request.scope)).toBe(true);
  panel.hidden = true;
  expect(takeCachedScene(panel, { ...request, fromTabId: "另一个来源" })?.buffer).toBe(buffer);
});

it("跨 Space 保存的画面可以从同 Space 的其他标签复用", () => {
  const request = retain();
  expect(takeCachedScene(panel, { ...request, from: "B" })?.buffer).toBe(buffer);
});
