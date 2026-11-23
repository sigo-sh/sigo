// Telegram 里的审批（SIGLA-2471，ADR-0306 §7）：纯函数、零运行时依赖。
// - 能力分档：一次性对外写（发出、自有写、connector 单次调用、云电脑对外副作用）→ inline 按钮；持久变更与授权类 → 回 App；资金写
//   （venue 写、开实盘）→ 推到手机（ADR-0197 不变）。Telegram 身份被盗的上限因此只是「批一次性对外写」，动不了钱、改不了持久配置。
// - 按钮 `callback_data` 只放审批引用（`apv:<y|n>:<审批 id>`，≤ 64 字节，https://core.telegram.org/bots/api#inlinekeyboardbutton），
//   不放意图：结算时以所有者 DO 里存的审批为准。
// - 卡片文字由意图快照（`preview` / `intent`）生成；第三方文本（主题、收件人、事件名…）一律经渲染器把 URL / 域名包成 `code`（不可点）。
// - 文案是英文（bot Worker 无 i18n，同 Channel 其余话术）。
import type { TaintSourceKind } from "@sigla/agent-tooling";
import type { SettlementSurface } from "@sigla/approval-protocol";

import type { Approval } from "../entities/approval";
import { plainObjectOf } from "./plainObject";
import {
  renderTelegramMarkdown,
  telegramLinkedLines,
  type TelegramEntity,
  type TelegramText,
} from "./telegramRender";

/** 审批在 Telegram 里怎么出现：`inline` 带批准 / 拒绝按钮；`back_to_app` 给「在 App 中处理」深链；`to_phone` 显示「已发送到你的手机」。 */
export type TelegramApprovalTier = "inline" | "back_to_app" | "to_phone";

/** Telegram 按钮的有效期（ADR-0306 §7 沿用 ADR-0290：聊天来源 5 分钟）；过了只能回 App 处理（App 侧按审批自身的 deadline）。 */
export const TELEGRAM_APPROVAL_WINDOW_MS = 5 * 60 * 1000;

export interface TelegramApprovalButton {
  readonly text: string;
  readonly callbackData: string;
}

/**
 * 某审批动作能在哪些端结算：组合根按审批种类声明表（核心 / connectors / 交易执行环境各自声明）与执行环境的开实盘规则给；没声明（`computer_effect`
 * 只留位）→ null，沿用下面的分档。
 */
export type ApprovalSurfacesOf = (
  kind: string,
  action: string,
) => readonly SettlementSurface[] | null;

/** 能力分档（ADR-0306 §7 表）。资金写与持久变更永远不是 `inline`。 */
export function telegramApprovalTier(
  approval: Pick<Approval, "kind" | "action" | "preview">,
  surfacesOf: ApprovalSurfacesOf,
): TelegramApprovalTier {
  // 结算端里没有 Telegram 的（资金写 venue_write、开实盘）：推到手机
  const surfaces = surfacesOf(approval.kind, approval.action);
  if (surfaces !== null && !surfaces.includes("telegram")) return "to_phone";
  if (approval.kind === "persistent_change") return "back_to_app";
  // 自加 MCP 疑似动钱（锁在发出、Sigla 不替你自动执行）：不在 Telegram 上批
  if (previewField(approval.preview, "moneyLocked") === true) return "back_to_app";
  return "inline";
}

const CALLBACK = /^apv:([yn]):([A-Za-z0-9-]{1,57})$/;

/** 按钮的 `callback_data`：只有审批引用。 */
export function telegramApprovalCallbackData(approvalId: string, approved: boolean): string {
  return `apv:${approved ? "y" : "n"}:${approvalId}`;
}

/** 解析审批按钮的回调；别的回调（绑定回执的 Disconnect）与畸形数据 → null。 */
export function parseTelegramApprovalCallback(
  data: string,
): { readonly approvalId: string; readonly approved: boolean } | null {
  const match = CALLBACK.exec(data);
  if (match === null) return null;
  return { approvalId: match[2]!, approved: match[1] === "y" };
}

/**
 * Telegram 按钮的失效时刻（ms）：出卡后 5 分钟与审批自身 deadline 取较早者。起点是卡发到 Telegram 的时刻，不是审批建立时刻——Run 跑了
 * 超过 5 分钟才收尾出卡，按钮也不能一出生就过期（review S2，US19）。
 */
export function telegramApprovalClosesAt(
  approval: Pick<Approval, "deadline">,
  cardSentAtMs: number,
): number {
  return Math.min(approval.deadline, cardSentAtMs + TELEGRAM_APPROVAL_WINDOW_MS);
}

/** 此刻还能在 Telegram 上批：待定、未到 {@link telegramApprovalClosesAt}。 */
export function telegramApprovalOpen(
  approval: Pick<Approval, "status" | "deadline">,
  cardSentAtMs: number,
  nowMs: number,
): boolean {
  return approval.status === "pending" && nowMs < telegramApprovalClosesAt(approval, cardSentAtMs);
}

/** 待定时发出的那条卡：摘要 + 警示 + 按档的尾行；只有 `inline` 带按钮。 */
export function telegramApprovalCard(
  approval: Approval,
  options: { readonly tier: TelegramApprovalTier; readonly appLink: string },
): { readonly text: TelegramText; readonly buttons: readonly TelegramApprovalButton[] } {
  const footer =
    options.tier === "inline"
      ? "Approve or decline here within 5 minutes, or decide in Sigla."
      : options.tier === "to_phone"
        ? "Sent to your phone. Confirm it in the Sigla app on your phone."
        : "Handle this in Sigla.";
  const text = joinLines([
    ...summaryOf(approval),
    ...warningsOf(approval),
    plain(footer),
    telegramLinkedLines([], { label: "Open in Sigla", url: options.appLink }),
  ]);
  const buttons =
    options.tier === "inline"
      ? [
          { text: "Approve", callbackData: telegramApprovalCallbackData(approval.id, true) },
          { text: "Decline", callbackData: telegramApprovalCallbackData(approval.id, false) },
        ]
      : [];
  return { text, buttons };
}

/**
 * 卡的结论（编辑原消息、撤按钮）：已结算 → 谁在哪结算的 + 结果；仍待定（Telegram 这边过了 5 分钟）→ 回 App 处理。
 */
export function telegramApprovalConclusion(
  approval: Approval,
  options: { readonly appLink: string },
): TelegramText {
  const where =
    approval.decidedBy === "telegram"
      ? "on Telegram"
      : approval.decidedBy === "policy"
        ? "automatically"
        : "in the Sigla app";
  let status: string;
  let link = false;
  switch (approval.status) {
    case "executed":
      status = `Approved ${where}. Done.`;
      break;
    case "failed":
      status = `Approved ${where}, but it didn't go through.`;
      link = true;
      break;
    case "denied":
      status = `Declined ${where}. Nothing was done.`;
      break;
    case "expired":
      status = "Expired. Nothing was done.";
      break;
    case "approved":
      status = `Approved ${where}. Working on it…`;
      break;
    case "pending":
      status = "Too late to approve here. Decide in Sigla.";
      link = true;
      break;
  }
  return joinLines([
    ...summaryOf(approval),
    plain(status),
    ...(link ? [telegramLinkedLines([], { label: "Open in Sigla", url: options.appLink })] : []),
  ]);
}

// ---------------------------------------------------------------------------------------------
// 摘要

const TAINT_LABELS: Readonly<Record<TaintSourceKind, string>> = {
  web: "web pages",
  venue_text: "exchange text",
  connector: "connected service content",
  mcp: "MCP server output",
  computer: "cloud computer output",
  desktop: "desktop output",
  custom_endpoint: "a custom model endpoint",
  webhook: "a webhook delivery",
  unattributed: "third-party text",
  skill: "a skill",
  skill_import: "an imported skill",
  channel: "Telegram forwarded content",
};

const ACTION_LABELS: Readonly<Record<string, string>> = {
  propose_routine: "Create a routine",
  save_profile_entry: "Save to your profile",
  retire_profile_entry: "Remove from your profile",
  save_skill: "Save a skill",
  propose_connection_grant: "Change a connection's access",
  telegram__send_message: "Send yourself a Telegram message",
};

const CALENDAR_ACTIONS: Readonly<Record<string, string>> = {
  create: "Create a calendar event",
  update: "Change a calendar event",
  delete: "Delete a calendar event",
  invite: "Send calendar invites",
};

const DRIVE_ACTIONS: Readonly<Record<string, string>> = {
  create_doc: "Create a Google Doc",
  create_sheet: "Create a Google Sheet",
  append_rows: "Add rows to a Google Sheet",
  update_range: "Change cells in a Google Sheet",
};

/** 第三方文本截断上限（摘要，不是全文；全文在 App 的卡上）。 */
const EXCERPT_MAX = 200;

function summaryOf(approval: Approval): TelegramText[] {
  const preview = plainObjectOf(approval.preview);
  const args = plainObjectOf(plainObjectOf(approval.intent)?.["args"]);
  const alias = string(plainObjectOf(preview?.["connection"])?.["alias"]);
  const lines: TelegramText[] = [];
  const head = (text: string) => lines.push(bold(text));
  const detail = (label: string, value: string | null) => {
    if (value !== null && value !== "") lines.push(untrusted(`${label}: ${excerpt(value)}`));
  };
  switch (preview?.["kind"]) {
    case "gmail.send": {
      const draft = plainObjectOf(preview["draft"]);
      const from = string(preview["from"]) ?? alias;
      head(from === null ? "Send an email" : `Send an email from ${from}`);
      detail("To", list(draft?.["to"]));
      detail("Cc", list(draft?.["cc"]));
      detail("Bcc", list(draft?.["bcc"]));
      detail("Subject", string(draft?.["subject"]));
      break;
    }
    case "gmail.draft":
      head("Save a Gmail draft");
      detail("To", list(args?.["to"]));
      detail("Subject", string(args?.["subject"]));
      break;
    case "google_calendar.event": {
      head(CALENDAR_ACTIONS[string(preview["action"]) ?? ""] ?? "Change your calendar");
      detail(
        "Event",
        string(plainObjectOf(preview["current"])?.["title"]) ??
          string(args?.["summary"]) ??
          string(args?.["title"]),
      );
      break;
    }
    case "notion.page":
      head(preview["action"] === "update" ? "Update a Notion page" : "Create a Notion page");
      detail("Title", string(args?.["title"]));
      break;
    case "telegram.message":
      head("Send yourself a Telegram message");
      detail("Text", string(args?.["text"]));
      break;
    case "google_drive.file":
      head(DRIVE_ACTIONS[string(preview["action"]) ?? ""] ?? "Write to Google Drive");
      detail("File", string(plainObjectOf(preview["file"])?.["name"]) ?? string(args?.["title"]));
      break;
    case "mcp.write":
      head("Call a tool on a connected MCP server");
      detail("Tool", string(preview["tool"]));
      detail("Server", string(preview["origin"]));
      break;
    default:
      head(actionLabel(approval));
      if (approval.action === "propose_routine")
        detail("Name", string(plainObjectOf(approval.intent)?.["name"]));
  }
  if (alias !== null && preview?.["kind"] !== "gmail.send") detail("Account", alias);
  return lines;
}

function actionLabel(approval: Pick<Approval, "kind" | "action">): string {
  const known = ACTION_LABELS[approval.action];
  if (known !== undefined) return known;
  const [prefix, rest] = approval.action.includes("__")
    ? (approval.action.split("__", 2) as [string, string])
    : [null, approval.action];
  const words = rest.replaceAll("_", " ");
  const sentence = words.charAt(0).toUpperCase() + words.slice(1);
  if (approval.kind === "venue_write") return `Hyperliquid: ${words}`;
  return prefix === null ? sentence : `${prefix.replaceAll("_", " ")}: ${words}`;
}

function warningsOf(approval: Approval): TelegramText[] {
  const preview = plainObjectOf(approval.preview);
  const lines: TelegramText[] = [];
  if (preview?.["send"] === true || approval.reasonCodes.includes("external_send")) {
    lines.push(plain("⚠️ This goes to other people and can't be taken back."));
  }
  const kinds = [...new Set(approval.taintSources.map((source) => source.kind))];
  if (kinds.length > 0) {
    lines.push(
      plain(
        `⚠️ This run read third-party content: ${kinds.map((kind) => TAINT_LABELS[kind]).join(", ")}. Check it before approving.`,
      ),
    );
  }
  const warnings = plainObjectOf(preview?.["warnings"]);
  const recipients = list(warnings?.["newRecipients"]);
  if (recipients !== null) lines.push(untrusted(`New recipients: ${excerpt(recipients)}`));
  const links = list(warnings?.["unverifiedLinks"]);
  if (links !== null) lines.push(untrusted(`Unverified links: ${excerpt(links)}`));
  return lines;
}

// ---------------------------------------------------------------------------------------------
// 文本拼装

function plain(text: string): TelegramText {
  return { text, entities: [] };
}

function bold(text: string): TelegramText {
  return { text, entities: [{ type: "bold", offset: 0, length: text.length }] };
}

/** 第三方文本：只为把 URL / 裸域名包成 `code`（不可点）走一遍渲染器；没有放行的链接。 */
function untrusted(text: string): TelegramText {
  const rendered = renderTelegramMarkdown(text.replaceAll("\n", " "), new Set());
  return rendered.text === "" ? plain(text) : rendered;
}

function joinLines(parts: readonly TelegramText[]): TelegramText {
  let text = "";
  const entities: TelegramEntity[] = [];
  for (const part of parts) {
    if (part.text === "") continue;
    if (text !== "") text += "\n";
    const shift = text.length;
    entities.push(...part.entities.map((entity) => ({ ...entity, offset: entity.offset + shift })));
    text += part.text;
  }
  return { text, entities };
}

function excerpt(text: string): string {
  return text.length <= EXCERPT_MAX ? text : `${text.slice(0, EXCERPT_MAX - 1)}…`;
}

function previewField(preview: unknown, key: string): unknown {
  return plainObjectOf(preview)?.[key];
}

function string(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function list(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const items = value.filter((item): item is string => typeof item === "string" && item !== "");
  return items.length === 0 ? null : items.join(", ");
}
