import { expect, type Page } from "@playwright/test";

import { decodePng } from "./png-pixels.ts";

/** Chromium 发出的整页合成帧。合成器可以合并帧，时间戳间隙随原图一起保留。 */
export async function captureWorkbench(page: Page) {
  const session = await page.context().newCDPSession(page);
  const frames: { png: Buffer; time: number }[] = [];
  session.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ png: Buffer.from(data, "base64"), time: metadata.timestamp ?? 0 });
    void session.send("Page.screencastFrameAck", { sessionId }).catch(() => undefined);
  });
  const viewport = await page.evaluate(() => ({ maxWidth: innerWidth, maxHeight: innerHeight }));
  const stop = async () => {
    await session.send("Page.stopScreencast");
    await session.detach();
    return frames;
  };
  await session.send("Page.startScreencast", { ...viewport, format: "png", everyNthFrame: 1 });
  try {
    await expect
      .poll(() => frames.length, { message: "等待 Chromium 合成首帧" })
      .toBeGreaterThan(0);
  } catch (error) {
    await stop();
    throw error;
  }
  return stop;
}

type Box = { x: number; y: number; width: number; height: number };
export type SceneRegions = Record<string, Box>;

/** 标题文字只比较两代之间确实改变的像素。两种模板都不匹配时标坏帧。 */
export function classifyWorkbench(
  old: Buffer,
  target: Buffer,
  regions: SceneRegions,
  hover: readonly number[],
) {
  const a = decodePng(old);
  const b = decodePng(target);
  const markers = Object.entries(regions).map(([name, box]) => {
    const colors = (image: ReturnType<typeof decodePng>) => {
      const counts = new Map<string, number>();
      for (let y = Math.ceil(box.y); y < box.y + box.height; y++)
        for (let x = Math.ceil(box.x); x < box.x + box.width; x++) {
          const pixel = image.at(x, y);
          if (Math.max(...pixel) - Math.min(...pixel) > 45) {
            const color = pixel.join(",");
            counts.set(color, (counts.get(color) ?? 0) + 1);
          }
        }
      return counts;
    };
    if (name.includes("色标")) {
      const strongest = (img: ReturnType<typeof decodePng>) =>
        [...colors(img)].sort((x, y) => y[1] - x[1])[0]?.[0];
      const oldColor = strongest(a),
        targetColor = strongest(b);
      if (!oldColor || !targetColor || oldColor === targetColor)
        throw Error("探针色标无法区分：" + name);
      return {
        name,
        classify: (img: ReturnType<typeof decodePng>) => {
          const counts = colors(img);
          const oldCount = counts.get(oldColor) ?? 0,
            targetCount = counts.get(targetColor) ?? 0;
          return oldCount >= 8 && !targetCount
            ? "旧"
            : targetCount >= 8 && !oldCount
              ? "目标"
              : "缺失";
        },
      };
    }
    const points: { x: number; y: number; diff: number }[] = [];
    for (let y = Math.ceil(box.y); y < Math.floor(box.y + box.height); y++)
      for (let x = Math.ceil(box.x); x < Math.floor(box.x + box.width); x++) {
        const diff = distance(a.at(x, y), b.at(x, y));
        if (diff > (name.includes("背景") ? 4 : 20)) points.push({ x, y, diff });
      }
    if (points.length < 4) throw new Error(`无法区分两代画面：${name}`);
    return { name, points };
  });
  return (png: Buffer) => {
    const frame = decodePng(png);
    return Object.fromEntries(
      markers.map(({ name, points, classify }) => {
        if (classify) return [name, classify(frame)];
        let oldError = 0;
        let targetError = 0;
        let total = 0;
        let hoverError = 0;
        for (const { x, y, diff } of points) {
          const value = frame.at(x, y);
          oldError += distance(value, a.at(x, y));
          targetError += distance(value, b.at(x, y));
          total += diff;
          hoverError += distance(value, hover);
        }
        return [
          name,
          oldError / total < 0.4 || (name === "目标侧栏背景" && hoverError / points.length < 1)
            ? "旧"
            : targetError / total < 0.4
              ? "目标"
              : "缺失",
        ];
      }),
    );
  };
}

function distance(a: readonly number[], b: readonly number[]) {
  return Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));
}

export function spaceRowHover(page: Page) {
  return page.evaluate(() => {
    const row = document.querySelector('[data-slot="space-row"]')!;
    const c = document.createElement("canvas").getContext("2d")!;
    c.fillStyle = getComputedStyle(document.querySelector(".workbench-shell")!).backgroundColor;
    c.fillRect(0, 0, 1, 1);
    c.fillStyle = getComputedStyle(row).getPropertyValue("--fill-hover");
    c.fillRect(0, 0, 1, 1);
    return Array.from(c.getImageData(0, 0, 1, 1).data).slice(0, 3);
  });
}
