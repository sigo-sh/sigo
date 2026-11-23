import { z } from "zod";

import {
  clipDesktopText,
  DESKTOP_EXECUTOR_GUIDE,
  DESKTOP_SNAPSHOT_TITLE_MAX_CHARS,
  DESKTOP_SNAPSHOT_URL_MAX_CHARS,
} from "./desktopBrowserRead";

// `desktop__browser_act`（规格 `docs/bot/desktop-node.md` §3.1 / §5.1，ADR-0274 §2 §6 §7）：
// 在用户 Chrome 的某个标签里做一件事——六种动作，靠快照给的 `ref` 指元素。
//
// - 输入事件走 `chrome.debugger` 派发的可信事件；`ref` 只在下一次快照前有效，失效回 `element_not_found`；
// - H1 在执行器与扩展各判一次（`financeSiteMatch`），资金类网站与浏览器内部页一律不写；
// - 输出只回动作后的页面位置（模型需要更多内容就再 `browser_read`）。

export const DESKTOP_BROWSER_ACT_TOOL = "desktop__browser_act";

const Ref = z
  .string()
  .regex(/^\d{1,6}$/)
  .describe("Element reference from the latest desktop__browser_read of this tab.");

export const DesktopBrowserActionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("navigate"),
    url: z
      .string()
      .min(1)
      .max(DESKTOP_SNAPSHOT_URL_MAX_CHARS)
      .describe("http(s) URL to open in this tab."),
  }),
  z.strictObject({ type: z.literal("click"), ref: Ref }),
  z.strictObject({
    type: z.literal("type"),
    ref: Ref,
    text: z.string().max(10_000).describe("Text to enter; replaces the field's contents."),
  }),
  z.strictObject({
    type: z.literal("press"),
    key: z
      .string()
      .min(1)
      .max(32)
      .describe(
        "Key to press: Enter, Tab, Escape, Backspace, Delete, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Home, End, PageUp, PageDown or Space.",
      ),
  }),
  z.strictObject({
    type: z.literal("scroll"),
    dy: z
      .int()
      .min(-10_000)
      .max(10_000)
      .refine((value) => value !== 0)
      .describe("Pixels to scroll vertically: positive is down, negative is up."),
  }),
  z.strictObject({
    type: z.literal("select"),
    ref: Ref,
    value: z.string().min(1).max(1_000).describe("Option value (not label) to select."),
  }),
]);
export type DesktopBrowserAction = z.output<typeof DesktopBrowserActionSchema>;

/** 键盘动作的封闭集合（扩展侧映射成 CDP 键码；模型给别的键直接 `invalid_input`）。 */
export const DESKTOP_ACT_KEYS = [
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Space",
] as const;
export type DesktopActKey = (typeof DESKTOP_ACT_KEYS)[number];

export function isDesktopActKey(value: string): value is DesktopActKey {
  return (DESKTOP_ACT_KEYS as readonly string[]).includes(value);
}

function actionRefines(action: DesktopBrowserAction): boolean {
  switch (action.type) {
    case "navigate":
      return /^https?:\/\//i.test(action.url);
    case "press":
      return isDesktopActKey(action.key);
    default:
      return true;
  }
}

export const DesktopBrowserActInputSchema = z
  .strictObject({
    tabId: z
      .string()
      .min(1)
      .max(128)
      .describe("Id of an already-open Chrome tab, from desktop__browser_tabs."),
    action: DesktopBrowserActionSchema,
    node: z
      .string()
      .min(1)
      .max(64)
      .optional()
      .describe(
        "Name of the user's computer to use. Omit when the user has only one; the tool then picks it. Ask when there are several.",
      ),
  })
  .refine((input) => actionRefines(input.action), {
    message:
      "navigate needs an http(s) url; press needs one of the documented keys. Read the page again for fresh refs.",
  });
export type DesktopBrowserActInput = z.output<typeof DesktopBrowserActInputSchema>;

export function desktopBrowserActDescription(): string {
  return [
    DESKTOP_EXECUTOR_GUIDE,
    "Act in a tab of the user's own Chrome: navigate, click, type into a field, press a key, scroll, or choose an option. Read the page first: element actions use the ref numbers from the latest desktop__browser_read, and refs expire after the next read or when the page changes.",
    "Every desktop action asks the user to confirm it on their computer or phone unless they have trusted that computer; this call waits for that answer.",
    "Exchange, broker, bank and wallet sites are read-only for actions: you get blocked_finance_site and nothing was done, keep reading instead. chrome:// and chrome-extension:// pages are blocked the same way. These are hard blocks; never work around one with another tool such as a shell command or an API call.",
    "confirmation_denied means the user declined: do not retry the same thing in other wording; ask how they want to proceed.",
    "element_not_found means the ref expired: read the page again and use the new ref. browser_unavailable means Chrome is not running or the extension is not connected.",
    "After acting, read the page again if you need the new contents; this tool only reports the tab's url and title.",
  ].join(" ");
}

/** 确认窗里的元素描述（URL 之外的那一行）：`role "name"`；拿不到就只给 ref。 */
export function desktopElementText(
  element: { readonly role: string; readonly name: string } | null,
): string {
  if (element === null) return "";
  const role = clipDesktopText(element.role, 32);
  const name = clipDesktopText(element.name, 200);
  return name === "" ? role : `${role} "${name}"`;
}

export interface DesktopActResult {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
}

/** 扩展回来的动作结果：形状不对 → null。 */
export function decodeDesktopActResult(value: unknown): DesktopActResult | null {
  if (typeof value !== "object" || value === null) return null;
  const { tabId, url, title } = value as Record<string, unknown>;
  if (typeof tabId !== "string" || tabId === "" || tabId.length > 128) return null;
  if (typeof url !== "string" || url === "") return null;
  if (typeof title !== "string") return null;
  return { tabId, url, title };
}

export interface DesktopBrowserActOutput {
  readonly asOf: string;
  readonly page: {
    readonly tabId: string;
    readonly url: string;
    readonly title: string;
  };
  readonly cards: readonly unknown[];
}

export function desktopBrowserActOutput(input: {
  readonly page: DesktopActResult;
  readonly asOf: string;
}): DesktopBrowserActOutput {
  return {
    asOf: input.asOf,
    page: {
      tabId: input.page.tabId,
      url: clipDesktopText(input.page.url, DESKTOP_SNAPSHOT_URL_MAX_CHARS),
      title: clipDesktopText(input.page.title, DESKTOP_SNAPSHOT_TITLE_MAX_CHARS),
    },
    cards: [],
  };
}
