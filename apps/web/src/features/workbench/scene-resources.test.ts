import { describe, expect, it } from "vitest";

import {
  admitPrewarmBytes,
  windowSceneResources,
  allowScenePaneCanvas,
  fitsSceneAllocation,
  planSceneResources,
  scenePixelUsage,
  sceneReclaimEvent,
  sceneYieldEvent,
} from "./scene-resources.ts";

const MiB = 1024 * 1024;

describe("整窗交接资源预算", () => {
  it("同窗预热共享中继解压字节的突发配额，空闲时只按速率补充", () => {
    const shell = document.createElement("section");
    expect(admitPrewarmBytes(shell, 2 * MiB, 0)).toBe(true);
    expect(admitPrewarmBytes(shell, 1, 0)).toBe(false);
    expect(admitPrewarmBytes(shell, MiB / 4, 1000)).toBe(true);
    expect(admitPrewarmBytes(shell, MiB, 1000)).toBe(false);
    expect(windowSceneResources(shell).prewarmDecodedBytes).toBe(3 * MiB + MiB / 4 + 1);
  });

  it("为两组查看流和实际像素先留空间，再决定可保留的后台标签", () => {
    const plan = planSceneResources({
      limit: { bytes: 128 * MiB, panes: 12 },
      visible: { panes: 4, pixels: 2 * MiB },
      preparing: { panes: 3, pixels: 2 * MiB },
    });
    expect(plan).toEqual({
      visibleBytes: 24 * MiB,
      preparingBytes: 20 * MiB,
      remainingBytes: 84 * MiB,
      remainingPanes: 5,
      fits: true,
    });
  });

  it("实验窗口中可见、准备和后台的画布分配都受同一上限约束", () => {
    const shell = document.createElement("div");
    shell.className = "workbench-shell";
    const panel = document.createElement("div");
    panel.className = "workspace-tree";
    const viewport = document.createElement("div");
    panel.append(viewport);
    shell.append(panel);
    for (const mode of ["visible", "preparing", "hidden"]) {
      panel.toggleAttribute("data-preparing", mode === "preparing");
      panel.hidden = mode === "hidden";
      expect(allowScenePaneCanvas(viewport, 32_768, 32_768, () => {})).toBe(false);
    }
  });

  it("独立终端的候选槽在创建 backing 前同样扣整窗预算", () => {
    const shell = document.createElement("div");
    shell.className = "workbench-shell";
    const slot = document.createElement("div");
    slot.dataset.sceneRole = "target";
    const viewport = document.createElement("div");
    slot.append(viewport);
    shell.append(slot);
    expect(allowScenePaneCanvas(viewport, 32768, 32768, () => {})).toBe(false);
    expect(viewport.hasAttribute("data-scene-over-budget")).toBe(true);
  });

  it("前台新增 backing 先回收后台，再撤销仍然占额的准备；资源释放后自动重试", async () => {
    const shell = document.createElement("div");
    shell.className = "workbench-shell";
    const make = (side: number) => {
      const panel = document.createElement("div");
      panel.className = "workspace-tree";
      const layer = document.createElement("canvas");
      layer.dataset.backingWidth = layer.dataset.backingHeight = String(side);
      panel.append(layer);
      shell.append(panel);
      return panel;
    };
    const current = make(10);
    const target = make(9000);
    target.setAttribute("data-preparing", "");
    const retained = make(6000);
    retained.hidden = true;
    document.body.append(shell);
    const events: string[] = [];
    shell.addEventListener(sceneReclaimEvent, () => {
      events.push("回收");
      retained.remove();
    });
    shell.addEventListener(sceneYieldEvent, () => {
      events.push("撤销");
      target.remove();
    });
    try {
      await new Promise<void>((done) => {
        function resize() {
          if (allowScenePaneCanvas(current, 8000, 8000, resize)) done();
        }
        resize();
      });
      expect(events).toEqual(["回收", "撤销"]);
      expect(current.isConnected).toBe(true);
    } finally {
      shell.remove();
    }
  });

  it("整窗预算也扣除尚未交付的位图和保护层峰值，交付后只计驻留画布", () => {
    const shell = document.createElement("section");
    const pane = document.createElement("div");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 10;
    pane.append(canvas);
    shell.append(pane);
    const cover = document.createElement("div");
    cover.dataset.gridCoverPixels = "230";
    cover.attachShadow({ mode: "closed" }).append(document.createElement("canvas"));
    pane.append(cover);
    expect(scenePixelUsage(shell).visiblePixels).toBe(330);
    pane.dataset.gridPeakPixels = "450";
    expect(scenePixelUsage(shell).visiblePixels).toBe(450);
    delete pane.dataset.gridPeakPixels;
    expect(scenePixelUsage(shell).visiblePixels).toBe(330);
    cover.remove();
    expect(scenePixelUsage(shell).visiblePixels).toBe(100);
  });

  it("在分配前扣除实际图层，释放后归零", () => {
    const shell = document.createElement("section");
    const canvas = document.createElement("canvas");
    canvas.width = 4096;
    canvas.height = 4096;
    shell.append(canvas);
    try {
      expect(scenePixelUsage(shell).visiblePixels).toBe(4096 ** 2);
      expect(fitsSceneAllocation(shell, (512 * MiB) / 4)).toBe(false);
    } finally {
      canvas.remove();
    }
    expect(scenePixelUsage(shell).visiblePixels).toBe(0);
    expect(fitsSceneAllocation(shell, (512 * MiB) / 4)).toBe(true);
  });
});
