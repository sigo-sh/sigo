import { z } from "zod";

import {
  clipDesktopText,
  DESKTOP_EXECUTOR_GUIDE,
  DESKTOP_SNAPSHOT_TITLE_MAX_CHARS,
  DESKTOP_SNAPSHOT_URL_MAX_CHARS,
} from "./desktopBrowserRead";
import { desktopExecutionTarget, type DesktopBrowserCard, type DesktopCard } from "./desktopCards";

// `desktop__browser_screenshot`（规格 `docs/bot/desktop-node.md` §3.1 / §5.1，ADR-0274 §2 §7）：可见区截图。
// 扩展侧走 `chrome.debugger` 的 `Page.captureScreenshot`（jpeg，体积小）；截图属读，资金类网站照常（H1 只拦写）。

export const DESKTOP_BROWSER_SCREENSHOT_TOOL = "desktop__browser_screenshot";

/** 截图 base64 上限（约 1.5 MB）：超了按 `internal`，别把线程撑爆。 */
export const DESKTOP_SCREENSHOT_MAX_CHARS = 2_000_000;

export const DesktopBrowserScreenshotInputSchema = z.strictObject({
  tabId: z
    .string()
    .min(1)
    .max(128)
    .describe("Id of an already-open Chrome tab, from desktop__browser_tabs."),
  node: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe(
      "Name of the user's computer to use. Omit when the user has only one; the tool then picks it. Ask when there are several.",
    ),
});
export type DesktopBrowserScreenshotInput = z.output<typeof DesktopBrowserScreenshotInputSchema>;

export function desktopBrowserScreenshotDescription(): string {
  return [
    DESKTOP_EXECUTOR_GUIDE,
    "Capture a screenshot of the visible area of a tab in the user's own Chrome. Use it when layout, images or a chart matter more than text; read the page first to get the tabId.",
    "Every desktop action asks the user to confirm it on their computer or phone unless they have trusted that computer; this call waits for that answer.",
    "Exchange and wallet pages can be screenshotted (they are read-only for actions, not for reading).",
    "If the computer is offline you get desktop_offline with its name and last-seen time. It is not queued; do not retry in this reply and do not switch to the cloud computer unless the user agrees.",
    "browser_unavailable means Chrome is not running or the Sigla extension is not connected; it is temporary.",
  ].join(" ");
}

export interface DesktopScreenshot {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly capturedAt: string;
  readonly mediaType: "image/jpeg" | "image/png";
  /** base64（不带 data: 前缀）。 */
  readonly data: string;
}

/** 扩展回来的截图：形状不对 → null（调用方回 `internal`）。 */
export function decodeDesktopScreenshot(value: unknown): DesktopScreenshot | null {
  if (typeof value !== "object" || value === null) return null;
  const { tabId, url, title, capturedAt, mediaType, data } = value as Record<string, unknown>;
  if (typeof tabId !== "string" || tabId === "" || tabId.length > 128) return null;
  if (typeof url !== "string" || url === "") return null;
  if (typeof title !== "string") return null;
  if (typeof capturedAt !== "string" || capturedAt === "") return null;
  if (mediaType !== "image/jpeg" && mediaType !== "image/png") return null;
  if (typeof data !== "string" || data === "" || data.length > DESKTOP_SCREENSHOT_MAX_CHARS)
    return null;
  return { tabId, url, title, capturedAt, mediaType, data };
}

export interface DesktopBrowserScreenshotOutput {
  readonly asOf: string;
  readonly snapshot: {
    readonly tabId: string;
    readonly url: string;
    readonly title: string;
    readonly capturedAt: string;
    /**
     * 截图元信息。🔴 **字节不回给模型**：单 tool 输出上限 8K token（ADR-0242 §6），base64 进去只会被截断成噪声；
     * 渲染层还没有图片卡。等图像通道（tool result 带 image part + 卡片）落地再给 data。
     */
    readonly image: { readonly mediaType: string; readonly sizeBytes: number };
  };
  readonly cards: readonly DesktopCard[];
}

/** 截图 → 回模型的输出：网页卡标出截的是哪一页；图走 data URL 形状给渲染层。 */
export function desktopBrowserScreenshotOutput(input: {
  readonly screenshot: DesktopScreenshot;
  readonly node: { readonly nodeId: string; readonly name: string };
  readonly asOf: string;
}): DesktopBrowserScreenshotOutput {
  const { screenshot, node, asOf } = input;
  const url = clipDesktopText(screenshot.url, DESKTOP_SNAPSHOT_URL_MAX_CHARS);
  const title = clipDesktopText(screenshot.title, DESKTOP_SNAPSHOT_TITLE_MAX_CHARS);
  const card: DesktopBrowserCard = {
    kind: "desktop.browser",
    url,
    title,
    tabId: screenshot.tabId,
    capturedAt: screenshot.capturedAt,
    executionTarget: desktopExecutionTarget(node),
  };
  return {
    asOf,
    snapshot: {
      tabId: screenshot.tabId,
      url,
      title,
      capturedAt: screenshot.capturedAt,
      image: {
        mediaType: screenshot.mediaType,
        sizeBytes: Math.trunc((screenshot.data.length * 3) / 4),
      },
    },
    cards: [card],
  };
}
