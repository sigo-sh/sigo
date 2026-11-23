import { z } from "zod";

import { DESKTOP_EXECUTOR_GUIDE } from "./desktopBrowserRead";

// `desktop__browser_tabs`（规格 `docs/bot/desktop-node.md` §3.1 / §5.1，ADR-0274 §2 §7）：列出用户 Chrome 里的标签。
// 纯契约，执行在扩展（`chrome.tabs.query`）；动作确认与读页同一条路。

export const DESKTOP_BROWSER_TABS_TOOL = "desktop__browser_tabs";

export const DesktopBrowserTabsInputSchema = z.strictObject({
  node: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe(
      "Name of the user's computer to use. Omit when the user has only one; the tool then picks it. Ask when there are several.",
    ),
});
export type DesktopBrowserTabsInput = z.output<typeof DesktopBrowserTabsInputSchema>;

export function desktopBrowserTabsDescription(): string {
  return [
    DESKTOP_EXECUTOR_GUIDE,
    "List the tabs open in the user's own Chrome: tabId, url, title and whether each is the active tab. Use it to find the tab the user means before reading or acting on it.",
    "Every desktop action asks the user to confirm it on their computer or phone unless they have trusted that computer; this call waits for that answer.",
    "If the computer is offline you get desktop_offline with its name and last-seen time. It is not queued; do not retry in this reply and do not switch to the cloud computer unless the user agrees.",
    "browser_unavailable means Chrome is not running or the Sigla extension is not connected; it is temporary.",
  ].join(" ");
}

/** 一个标签（扩展回来、给模型看的形状）。 */
export interface DesktopBrowserTab {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly active: boolean;
}

export const DESKTOP_TABS_MAX = 200;
export const DESKTOP_TAB_URL_MAX_CHARS = 2_048;
export const DESKTOP_TAB_TITLE_MAX_CHARS = 300;

/** 扩展回来的标签列表：形状不对的条目整条丢弃（不猜）。 */
export function decodeDesktopTabs(value: unknown): readonly DesktopBrowserTab[] | null {
  if (!Array.isArray(value)) return null;
  const tabs: DesktopBrowserTab[] = [];
  for (const item of value.slice(0, DESKTOP_TABS_MAX)) {
    if (typeof item !== "object" || item === null) continue;
    const { tabId, url, title, active } = item as Record<string, unknown>;
    if (typeof tabId !== "string" || tabId === "" || tabId.length > 128) continue;
    if (typeof url !== "string" || url === "") continue;
    if (typeof title !== "string") continue;
    tabs.push({ tabId, url, title, active: active === true });
  }
  return tabs;
}

export interface DesktopBrowserTabsOutput {
  readonly asOf: string;
  readonly tabs: readonly DesktopBrowserTab[];
  readonly cards: readonly unknown[];
}

export function desktopBrowserTabsOutput(input: {
  readonly tabs: readonly DesktopBrowserTab[];
  readonly asOf: string;
}): DesktopBrowserTabsOutput {
  return {
    asOf: input.asOf,
    tabs: input.tabs.map((tab) => ({
      tabId: tab.tabId,
      url: clip(tab.url, DESKTOP_TAB_URL_MAX_CHARS),
      title: clip(tab.title, DESKTOP_TAB_TITLE_MAX_CHARS),
      active: tab.active,
    })),
    cards: [],
  };
}

function clip(value: string, maxChars: number): string {
  const chars = Array.from(value);
  return chars.length <= maxChars ? value : chars.slice(0, maxChars).join("");
}
