import { expect, type Page } from "@playwright/test";

export { classifyWorkbench, type SceneRegions } from "../bench/space-switch/frame-classifier.ts";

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
