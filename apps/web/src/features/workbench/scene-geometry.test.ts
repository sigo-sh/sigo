import { expect, it, vi } from "vitest";

import { sceneGeometry } from "./scene-geometry.ts";

it("拒绝旧 DPR、宽高和重新挂载的同尺寸图层", () => {
  const panel = document.createElement("div");
  const canvas = document.createElement("canvas");
  panel.append(canvas);
  document.body.append(panel);
  try {
    const geometry = sceneGeometry(panel);
    expect(geometry.valid()).toBe(true);
    panel.dataset.sceneLayout = "new";
    expect(geometry.valid()).toBe(false);
    delete panel.dataset.sceneLayout;
    canvas.width++;
    expect(geometry.valid()).toBe(false);
    canvas.width--;
    vi.stubGlobal("devicePixelRatio", window.devicePixelRatio + 1);
    expect(geometry.valid()).toBe(false);
    vi.unstubAllGlobals();
    canvas.replaceWith(canvas.cloneNode());
    expect(geometry.valid()).toBe(false);
  } finally {
    panel.remove();
    vi.unstubAllGlobals();
  }
});
