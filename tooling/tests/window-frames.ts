// 逐帧采样的两把尺（SIGO-290）：
// - `cdp`：Chromium 的 `Page.startScreencast`（合成器产出的整页帧，时间戳是帧交换时刻）；
// - `sck`：macOS ScreenCaptureKit 录 Chromium 的有头窗口（WindowServer 实际合成上屏的窗口帧，displayTime），
//   与 CDP 完全独立，用来判断「画布与 DOM 差 1 帧」是真实现象还是 screencast 的采样伪影。
// 两种都返回同一形状：PNG 与帧上屏的墙钟时间（epoch 毫秒），以及页面视口在帧里的纵向偏移（窗口帧带浏览器顶栏）。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { chromium, type Browser, type Page } from "@playwright/test";

import { startWindowCapture } from "../bench/space-switch/window-capture.ts";
import { captureWorkbench } from "./space-switch-frames.ts";

export interface SampledFrame {
  readonly png: Buffer;
  /** 帧上屏（交换）的墙钟时间，epoch 毫秒。 */
  readonly time: number;
}

export interface FrameSampler {
  readonly kind: "cdp" | "sck";
  /** 页面视口左上角在帧里的位置（CSS 像素，帧按每 CSS 像素一个像素输出）。 */
  readonly offset: { x: number; y: number };
  /** 采一段动作期间上屏的每一帧（动作前先采到静止帧，动作完等 `settleMs`）。 */
  sample(action: () => Promise<void>, settleMs?: number): Promise<SampledFrame[]>;
}

export function cdpSampler(page: Page): FrameSampler {
  return {
    kind: "cdp",
    offset: { x: 0, y: 0 },
    async sample(action, settleMs = 600) {
      const stop = await captureWorkbench(page);
      try {
        await page.waitForTimeout(150);
        await action();
        await page.waitForTimeout(settleMs);
      } catch (error) {
        await stop();
        throw error;
      }
      return (await stop()).map(({ png, time }) => ({ png, time: time * 1000 }));
    },
  };
}

/** SCK 采样器要的外部条件：编译好的 capture.swift（`SIGO_TEST_WINDOW_CAPTURE`）与屏幕录制权限。 */
export const windowCaptureBinary = process.env.SIGO_TEST_WINDOW_CAPTURE;

interface HeadedBrowser {
  readonly browser: Browser;
  readonly pid: number;
  close(): Promise<void>;
}

/** 起一个有头 Chromium（SCK 要按 PID 与原生窗口号录窗口）。 */
export async function launchHeaded(args: readonly string[]): Promise<HeadedBrowser> {
  const server = await chromium.launchServer({ headless: false, args: [...args] });
  const pid = server.process().pid;
  if (!pid) throw new Error("拿不到 Chromium 的进程号");
  const browser = await chromium.connect(server.wsEndpoint());
  return {
    browser,
    pid,
    async close() {
      await browser.close().catch(() => undefined);
      await server.close();
    },
  };
}

const windowListing = (binary: string, pid: number) =>
  execFileSync(binary, ["--windows", String(pid)], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((event) => event.type === "window");

/** 按页面标题找到它所在的浏览器窗口，录这个窗口。 */
export async function sckSampler(binary: string, pid: number, page: Page): Promise<FrameSampler> {
  const marker = `sigo-capture-${Date.now()}`;
  await page.evaluate((title) => {
    document.title = title;
  }, marker);
  await page.waitForTimeout(300);
  const window = windowListing(binary, pid).find((entry) => String(entry.title).includes(marker));
  if (!window) throw new Error("找不到页面所在的浏览器窗口（屏幕录制权限？）");
  const windowID = Number(window.windowID);
  const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const offset = {
    x: Math.round((Number(window.width) - viewport.width) / 2),
    y: Math.round(Number(window.height) - viewport.height),
  };
  return {
    kind: "sck",
    offset,
    async sample(action, settleMs = 600) {
      const directory = mkdtempSync("/tmp/hb-sck-");
      const capture = startWindowCapture(binary, pid, windowID, directory, { srgb: true });
      try {
        await capture.ready();
        const before = await capture.synchronize();
        // hrtime 与墙钟的对应：同一时刻各读一次。
        const hr = process.hrtime.bigint();
        const wall = Date.now();
        await page.waitForTimeout(150);
        await action();
        await page.waitForTimeout(settleMs);
        const after = await capture.synchronize();
        await capture.stop();
        // mach 与 hrtime 的偏移：取前后两轮里往返最短的那次，区间中点。
        const best = [...before, ...after].toSorted((a, b) => a.rtt - b.rtt)[0];
        if (!best) throw new Error("窗口采样没有时钟对照");
        const machMinusHr = (best.low + best.high) / 2;
        return capture.frames
          .filter((frame) => frame.file && frame.displayNs)
          .map((frame) => {
            const machNs = Number(frame.displayNs);
            const hrNs = machNs - machMinusHr;
            return {
              png: readFileSync(join(directory, frame.file!)),
              time: wall + (hrNs - Number(hr)) / 1e6,
            };
          });
      } catch (error) {
        await capture.stop().catch(() => undefined);
        throw error;
      }
    },
  };
}
