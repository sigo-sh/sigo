import {
  DESKTOP_COMMAND_LIST_TOOL,
  DESKTOP_COMMAND_OUTPUT_TOOL,
  DESKTOP_COMMAND_STOP_TOOL,
} from "./desktopBackgroundCommands";
import { DESKTOP_BROWSER_ACT_TOOL, type DesktopBrowserAction } from "./desktopBrowserAct";
import { DESKTOP_BROWSER_READ_TOOL } from "./desktopBrowserRead";
import { DESKTOP_BROWSER_SCREENSHOT_TOOL } from "./desktopBrowserScreenshot";
import { DESKTOP_BROWSER_TABS_TOOL } from "./desktopBrowserTabs";
import { DESKTOP_RUN_TOOL } from "./desktopCommands";
import {
  DESKTOP_COPY_TO_COMPUTER_TOOL,
  DESKTOP_LIST_FILES_TOOL,
  DESKTOP_READ_FILE_TOOL,
  DESKTOP_WRITE_FILE_TOOL,
} from "./desktopFiles";

// 结构化动作与 `actionHash`（规格 `docs/bot/desktop-node.md` §3.1 / §4.3，ADR-0261 §8 / ADR-0274 §3）：
// DO 下发前由自己生成——类别 + 精确参数 + `nodeId` + `toolCallId`，算一个稳定的哈希。确认窗、手机批准卡、执行器验签
// 都用同一份：任一参数（含节点 / 工具调用 id）变，哈希就变。
//
// 只依赖 `crypto.subtle`：经 `/server` 门进 apps/bot，经 `.` 门进桌面壳（两端各算一次，逐字节一致）。

/** 动作类别（只做加法：GUI 随后续切片另加）。`actionHash` 的域分隔前缀跟着类别走。 */
export type DesktopActionCategory =
  | "browser_tabs"
  | "browser_read"
  | "browser_screenshot"
  | "browser_act"
  | "list_files"
  | "read_file"
  | "write_file"
  | "copy_to_computer"
  | "run"
  | "command_output"
  | "command_stop"
  | "command_list";

export interface DesktopAction {
  readonly category: DesktopActionCategory;
  /** 精确参数：缺省值也写全（null），避免「没传」与「传了空值」算出同一个哈希。 */
  readonly params: Readonly<Record<string, string | null>>;
  readonly nodeId: string;
  readonly toolCallId: string;
}

/**
 * `actionHash` 的规范字节：域分隔前缀 + 排序后的 JSON（对象键递归排序、不认空格）。执行器与 DO 各算一次，逐字节一致。
 */
export function desktopActionCanonical(action: DesktopAction): string {
  return [
    "sigla-desktop-action/v1",
    action.category,
    action.nodeId,
    action.toolCallId,
    canonicalJson(action.params),
  ].join("\n");
}

/** SHA-256(canonical) 的小写 hex。 */
export async function desktopActionHash(action: DesktopAction): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(desktopActionCanonical(action)),
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** 递归按键排序的 JSON（值只允许字符串 / null，够描述精确参数）。 */
function canonicalJson(value: Readonly<Record<string, string | null>>): string {
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${JSON.stringify(value[key] ?? null)}`).join(",")}}`;
}

/** `desktop__browser_tabs`：没有参数（列表就是全部）。 */
export function browserTabsAction(input: {
  readonly nodeId: string;
  readonly toolCallId: string;
}): DesktopAction {
  return {
    category: "browser_tabs",
    params: {},
    nodeId: input.nodeId,
    toolCallId: input.toolCallId,
  };
}

/** `desktop__browser_read` 的结构化动作：`tabId` 与 `url` 二选一，缺的那个写 null。 */
export function browserReadAction(input: {
  readonly tabId?: string;
  readonly url?: string;
  readonly nodeId: string;
  readonly toolCallId: string;
}): DesktopAction {
  return {
    category: "browser_read",
    params: { tabId: input.tabId ?? null, url: input.url ?? null },
    nodeId: input.nodeId,
    toolCallId: input.toolCallId,
  };
}

/** `desktop__browser_screenshot`：目标标签。 */
export function browserScreenshotAction(input: {
  readonly tabId: string;
  readonly nodeId: string;
  readonly toolCallId: string;
}): DesktopAction {
  return {
    category: "browser_screenshot",
    params: { tabId: input.tabId },
    nodeId: input.nodeId,
    toolCallId: input.toolCallId,
  };
}

/**
 * `desktop__browser_act` 的精确参数：动作类型 + 该类型用到的字段，其余写 null。
 * 不把元素的可读名放进哈希（名随页面变）；`ref` 是扩展侧临时编号，执行器复验用它定位元素。
 */
export function browserActParams(
  tabId: string,
  action: DesktopBrowserAction,
): Readonly<Record<string, string | null>> {
  const params: Record<string, string | null> = {
    tabId,
    kind: action.type,
    ref: null,
    url: null,
    text: null,
    value: null,
    key: null,
    dy: null,
  };
  switch (action.type) {
    case "navigate":
      params["url"] = action.url;
      break;
    case "click":
      params["ref"] = action.ref;
      break;
    case "type":
      params["ref"] = action.ref;
      params["text"] = action.text;
      break;
    case "press":
      params["key"] = action.key;
      break;
    case "scroll":
      params["dy"] = String(action.dy);
      break;
    case "select":
      params["ref"] = action.ref;
      params["value"] = action.value;
      break;
  }
  return params;
}

export function browserActAction(input: {
  readonly tabId: string;
  readonly action: DesktopBrowserAction;
  readonly nodeId: string;
  readonly toolCallId: string;
}): DesktopAction {
  return {
    category: "browser_act",
    params: browserActParams(input.tabId, input.action),
    nodeId: input.nodeId,
    toolCallId: input.toolCallId,
  };
}

/** 卡与确认窗上显示的动作类别（壳翻文案，不放参数细节）。 */
export const DESKTOP_ACTION_TOOLS: Readonly<Record<DesktopActionCategory, string>> = {
  browser_tabs: DESKTOP_BROWSER_TABS_TOOL,
  browser_read: DESKTOP_BROWSER_READ_TOOL,
  browser_screenshot: DESKTOP_BROWSER_SCREENSHOT_TOOL,
  browser_act: DESKTOP_BROWSER_ACT_TOOL,
  list_files: DESKTOP_LIST_FILES_TOOL,
  read_file: DESKTOP_READ_FILE_TOOL,
  write_file: DESKTOP_WRITE_FILE_TOOL,
  copy_to_computer: DESKTOP_COPY_TO_COMPUTER_TOOL,
  run: DESKTOP_RUN_TOOL,
  command_output: DESKTOP_COMMAND_OUTPUT_TOOL,
  command_stop: DESKTOP_COMMAND_STOP_TOOL,
  command_list: DESKTOP_COMMAND_LIST_TOOL,
};

/**
 * 结构化参数 → 动作（执行器复验用；与 `browserActParams` 严格互逆）。形状不对 → null。
 * `type` 的 `text` 允许空串（清空字段），所以只判类型不判非空。
 */
export function decodeBrowserActParams(
  params: Readonly<Record<string, string | null>>,
): { readonly tabId: string; readonly action: DesktopBrowserAction } | null {
  const tabId = params["tabId"];
  const kind = params["kind"];
  if (typeof tabId !== "string" || tabId === "") return null;
  const text = (key: string): string | null => {
    const value = params[key];
    return typeof value === "string" && value !== "" ? value : null;
  };
  switch (kind) {
    case "navigate": {
      const url = text("url");
      return url === null ? null : { tabId, action: { type: "navigate", url } };
    }
    case "click": {
      const ref = text("ref");
      return ref === null ? null : { tabId, action: { type: "click", ref } };
    }
    case "type": {
      const ref = text("ref");
      const value = params["text"];
      return ref === null || typeof value !== "string"
        ? null
        : { tabId, action: { type: "type", ref, text: value } };
    }
    case "press": {
      const key = text("key");
      return key === null ? null : { tabId, action: { type: "press", key } };
    }
    case "scroll": {
      const dy = Number(params["dy"]);
      return params["dy"] !== null && Number.isSafeInteger(dy)
        ? { tabId, action: { type: "scroll", dy } }
        : null;
    }
    case "select": {
      const ref = text("ref");
      const value = text("value");
      return ref === null || value === null
        ? null
        : { tabId, action: { type: "select", ref, value } };
    }
    default:
      return null;
  }
}
