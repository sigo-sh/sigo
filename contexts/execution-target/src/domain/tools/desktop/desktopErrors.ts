// `desktop` 包的错误码封闭清单（规格 `docs/bot/desktop-node.md` §7，ADR-0261 §7 / ADR-0274 §12）：形状 `{ error, message }`，
// 作为工具结果回给模型、不中断本轮。`message` 只讲模型该怎么做，不带内部细节。
//
// 「呈现」二分（§7）：
// - `card`：客户端按码出固定文案卡（只有导航动作，不给任何放宽按钮）；
// - `model`：不出卡，模型在对话里处理；
// - `confirmation`：落在动作确认状态卡的终态（拒绝 / 超时 / 你不在电脑前）。
//
// GUI 的码（`app_not_allowed` / `blocked_app` / `blocked_secure_field` / `app_not_running` / `app_ambiguous` /
// `gui_unavailable`）随 GUI 规格（ADR-0276）另加，不在首发清单里。

export const DESKTOP_ERROR_CODES = [
  "invalid_input",
  "internal",
  "desktop_offline",
  "desktop_unavailable",
  "node_ambiguous",
  "node_not_found",
  "capability_unavailable",
  "desktop_stopped",
  "desktop_busy",
  "confirmation_denied",
  "confirmation_timeout",
  "user_away",
  "blocked_finance_site",
  "blocked_protected_path",
  "browser_unavailable",
  "element_not_found",
  "path_not_found",
  "file_too_large",
  "computer_unavailable",
  "computer_allowance_exhausted",
  "command_timeout",
  "command_not_found",
  "owner_storage_full",
] as const;

export type DesktopErrorCode = (typeof DESKTOP_ERROR_CODES)[number];

/** 错误卡（`card`）会带出的码；壳按它出固定文案卡。 */
export const DESKTOP_CARD_ERROR_CODES = [
  "desktop_offline",
  "desktop_unavailable",
  "capability_unavailable",
  "desktop_stopped",
  "desktop_busy",
  "blocked_finance_site",
  "blocked_protected_path",
  "browser_unavailable",
  "file_too_large",
  "computer_unavailable",
  "computer_allowance_exhausted",
  "command_timeout",
] as const satisfies readonly DesktopErrorCode[];

/** 动作确认的终态码：落确认状态卡（§4.3），不出错误卡。 */
export const DESKTOP_CONFIRMATION_ERROR_CODES = [
  "confirmation_denied",
  "confirmation_timeout",
  "user_away",
] as const satisfies readonly DesktopErrorCode[];

export type DesktopErrorPresentation = "card" | "model" | "confirmation";

const CARD: ReadonlySet<string> = new Set(DESKTOP_CARD_ERROR_CODES);
const CONFIRMATION: ReadonlySet<string> = new Set(DESKTOP_CONFIRMATION_ERROR_CODES);

/** 呈现二分：不认识的码按 `model`（不出卡，模型自己说）。 */
export function desktopErrorPresentation(code: string): DesktopErrorPresentation {
  if (CONFIRMATION.has(code)) return "confirmation";
  return CARD.has(code) ? "card" : "model";
}

/** 错误卡上唯一的动作是导航（打开设置 / 安装引导），不给任何放宽按钮（§7）。 */
export const DESKTOP_ERROR_CARD_ACTIONS = ["open_desktop_settings"] as const;
export type DesktopErrorCardAction = (typeof DESKTOP_ERROR_CARD_ACTIONS)[number];

const MESSAGES: Readonly<Record<DesktopErrorCode, string>> = {
  invalid_input:
    "The input is invalid. Give either tabId or url (not both); the node name must match one of the user's computers.",
  internal: "Something went wrong on the user's computer. This step did not complete.",
  desktop_offline:
    "That computer is offline, so this step did not run. It was not queued. Tell the user the computer is not online and when it was last seen; do not retry in this reply, and do not switch to the cloud computer unless the user agrees.",
  desktop_unavailable:
    "Desktop computers are temporarily unavailable, so this step did not run. Answer without it and tell the user it is temporarily unavailable.",
  node_ambiguous:
    "The user has more than one computer available and did not say which one to use. Ask which computer, listing the names.",
  node_not_found:
    "No computer matches that name. Ask the user which computer to use, listing the names.",
  capability_unavailable:
    "That capability is temporarily disabled on this computer, so this step did not run. Tell the user it is temporarily unavailable; do not try another way to do the same thing.",
  desktop_stopped:
    "The user stopped the bot on this computer, so this step did not run. Tell the user you stopped, and wait for them.",
  desktop_busy:
    "That computer is already running as many actions as it can. This did not run and was not queued; tell the user to try again in a moment.",
  confirmation_denied:
    "The user declined this action on their computer. Do not retry the same thing in another wording; ask the user how they want to proceed.",
  confirmation_timeout:
    "No one approved this action within five minutes, so it did not run. Tell the user it timed out and ask whether to try again.",
  user_away:
    "This action needed your approval, but no approval phone is set up for that computer (or it was locked and nobody was there), so it could not run. Tell the user to add an approval phone in the computer's settings.",
  blocked_finance_site:
    "This site is read-only for the bot: exchange, wallet and bank pages can be read but never acted on. Do not try another way (for example a command or an API call) to do the same thing; explain this to the user.",
  blocked_protected_path:
    "That path is protected and cannot be read or written. Do not try another path or a command to reach it; explain this to the user.",
  browser_unavailable:
    "Chrome is not running or the Sigla extension is not connected on that computer, so this step did not run. Tell the user to open Chrome.",
  element_not_found:
    "That element reference is no longer valid. Read the page again and use the new reference.",
  path_not_found: "That path does not exist on the computer.",
  file_too_large:
    "That file is too large for this tool. Tell the user, and suggest another way if one fits.",
  computer_unavailable:
    "The cloud computer is not available right now, so the file was not copied. Tell the user; do not retry in this reply and do not fall back to reading the file into this conversation.",
  computer_allowance_exhausted:
    "Today's platform allowance is used up, so the file was not copied. Do not call computer tools again in this reply; tell the user the cloud computer is paused until the allowance resets.",
  command_timeout:
    "The command hit its time limit and was stopped. The output is what it printed before that.",
  command_not_found:
    "That command id does not exist, has expired, or was started by a different bot.",
  owner_storage_full:
    "The user's bot storage is full, so this did not run. Do not call desktop tools again in this reply; tell the user to free up space by deleting bots or files they no longer need.",
};

export interface DesktopToolError {
  readonly error: DesktopErrorCode;
  readonly message: string;
}

/** 固定文案 + 可附带的字段（如 `desktop_offline` 的 `name` / `lastSeenAt`）。 */
export function desktopToolError(
  code: DesktopErrorCode,
  extra: Readonly<Record<string, unknown>> = {},
  message?: string,
): DesktopToolError & Readonly<Record<string, unknown>> {
  return { error: code, message: message ?? MESSAGES[code], ...extra };
}

/**
 * 节点回的错误结果（`{ status: "error", output: { error, message? , … } }`）：未知码归 `internal`，多余字段只留白名单
 *（`name` / `lastSeenAt` / `capability` / `reason` / `host` 文本，`sizeBytes` / `limitBytes` 非负整数），不让执行器往上下文里塞
 * 任意字段。
 */
export function desktopNodeErrorOf(
  output: unknown,
): DesktopToolError & Readonly<Record<string, unknown>> {
  if (typeof output !== "object" || output === null) return desktopToolError("internal");
  const record = output as Record<string, unknown>;
  const raw = record["error"];
  const code = (DESKTOP_ERROR_CODES as readonly string[]).includes(String(raw))
    ? (raw as DesktopErrorCode)
    : "internal";
  const extra: Record<string, unknown> = {};
  for (const key of ["name", "lastSeenAt", "capability", "reason", "host"] as const) {
    const value = record[key];
    if (typeof value === "string") extra[key] = value;
  }
  for (const key of ["sizeBytes", "limitBytes"] as const) {
    const value = record[key];
    if (Number.isSafeInteger(value) && (value as number) >= 0) extra[key] = value;
  }
  const message = typeof record["message"] === "string" ? record["message"] : undefined;
  return desktopToolError(code, extra, message);
}
