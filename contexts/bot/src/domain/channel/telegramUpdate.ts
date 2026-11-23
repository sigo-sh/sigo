// Telegram webhook 收到的一个 update → 该走哪条路（SIGLA-2466 review T1，ADR-0306 §3 / §7 / §8）：wire 解码全在这里，apps/bot 的 webhook
// 只按 `kind` 路由。纯函数、零运行时依赖。按先后判：拉黑 → 审批按钮 → 回执 Disconnect → 绑定 `/start` → 入站消息（`parseTelegramInbound`）。
// 认人只凭 `from.id`（私聊里恒等于 chat id）；转发判据只有一套（`isTelegramForwarded`）。
// https://core.telegram.org/bots/api#update · https://core.telegram.org/bots/api#callbackquery
import { isPositiveId, plainObjectOf } from "./plainObject";
import { parseTelegramApprovalCallback } from "./telegramApproval";
import {
  isTelegramForwarded,
  parseTelegramInbound,
  type TelegramAddress,
  type TelegramInbound,
} from "./telegramInbound";
import { parseTelegramBlocked, type TelegramBlocked } from "./telegramMemberUpdate";

export type TelegramUpdate =
  /** 私聊里拉黑了平台 bot（SIGLA-2473）。 */
  | ({ readonly kind: "blocked" } & TelegramBlocked)
  /**
   * 审批卡上的批准 / 拒绝（SIGLA-2471）。`eligible` = 私聊里真人点的；别处点的也要应答（停掉转圈），但一律按身份不符处理。身份由所有者
   * DO 核，这里只取字段。
   */
  | {
      readonly kind: "approval_callback";
      readonly callbackQueryId: string;
      readonly address: TelegramAddress;
      readonly approvalId: string;
      readonly approved: boolean;
      readonly eligible: boolean;
    }
  /** 绑定回执上的 Disconnect（私聊本人点的）：所有者 id 只用来路由，断哪个连接凭 chat。 */
  | {
      readonly kind: "link_stop";
      readonly ownerId: string;
      readonly chatId: string;
      readonly callbackQueryId: string;
    }
  /** 私聊里本人亲手打的 `/start <payload>`（转发来的不算）。 */
  | {
      readonly kind: "link_start";
      readonly ownerId: string;
      readonly nonce: string;
      readonly chatId: string;
      readonly account: string;
    }
  | TelegramInbound;

const IGNORED: TelegramUpdate = { kind: "ignored" };

/**
 * 平台 bot 绑定连接的载荷编解码（`/start <payload>` 深链、回执上 Disconnect 按钮的 `callback_data`、外部账号显示名）：绑定的是 Telegram connector，
 * 编解码归 connectors（ADR-0327 规则二），组合根注入。
 */
export interface TelegramLinkCodec {
  parseStart(text: string): { readonly ownerId: string; readonly nonce: string } | null;
  parseStopCallback(data: string): string | null;
  accountLabel(from: {
    readonly username?: string | undefined;
    readonly firstName?: string | undefined;
  }): string;
}

export function parseTelegramUpdate(update: unknown, link: TelegramLinkCodec): TelegramUpdate {
  const blocked = parseTelegramBlocked(update);
  if (blocked !== null) return { kind: "blocked", ...blocked };
  const root = plainObjectOf(update);
  const query = plainObjectOf(root?.["callback_query"]);
  if (query !== null) return callbackOf(root?.["update_id"], query, link);
  return linkStartOf(plainObjectOf(root?.["message"]), link) ?? parseTelegramInbound(update);
}

function callbackOf(
  updateId: unknown,
  query: Record<string, unknown>,
  link: TelegramLinkCodec,
): TelegramUpdate {
  const message = plainObjectOf(query["message"]);
  const chat = plainObjectOf(message?.["chat"]);
  const from = plainObjectOf(query["from"]);
  const id = query["id"];
  const data = query["data"];
  const chatId = chat?.["id"];
  const fromId = from?.["id"];
  if (
    typeof id !== "string" ||
    typeof data !== "string" ||
    !isPositiveId(updateId) ||
    typeof chatId !== "number" ||
    !Number.isSafeInteger(chatId) ||
    typeof fromId !== "number" ||
    !Number.isSafeInteger(fromId)
  ) {
    return IGNORED;
  }
  const privateHuman = chat?.["type"] === "private" && from?.["is_bot"] !== true;
  const approval = parseTelegramApprovalCallback(data);
  if (approval !== null) {
    const thread = message?.["message_thread_id"];
    return {
      kind: "approval_callback",
      callbackQueryId: id,
      address: {
        updateId,
        fromId: String(fromId),
        chatId: String(chatId),
        messageThreadId: isPositiveId(thread) ? thread : null,
      },
      ...approval,
      eligible: privateHuman,
    };
  }
  const ownerId = link.parseStopCallback(data);
  if (ownerId === null || !privateHuman || fromId !== chatId) return IGNORED;
  return { kind: "link_stop", ownerId, chatId: String(chatId), callbackQueryId: id };
}

/** 私聊里本人亲手打的 `/start <payload>`；不是 → null（交给入站解析：不带合法载荷的 `/start` 回 bot 列表）。 */
function linkStartOf(
  message: Record<string, unknown> | null,
  link: TelegramLinkCodec,
): TelegramUpdate | null {
  const chat = plainObjectOf(message?.["chat"]);
  const from = plainObjectOf(message?.["from"]);
  const text = message?.["text"];
  const chatId = chat?.["id"];
  if (
    message === null ||
    chat?.["type"] !== "private" ||
    typeof text !== "string" ||
    !isPositiveId(chatId) ||
    from === null ||
    from["is_bot"] === true ||
    // 锚点是 `from.id`（ADR-0306 §3）：私聊里它恒等于 chat id，连接的 chat 即 Channel 身份
    from["id"] !== chatId ||
    // 别人的 `/start <payload>` 被转进来不能替他完成绑定（SIGLA-2473）
    isTelegramForwarded(message)
  ) {
    return null;
  }
  const start = link.parseStart(text);
  if (start === null) return null;
  const username = typeof from["username"] === "string" ? from["username"] : undefined;
  const firstName = typeof from["first_name"] === "string" ? from["first_name"] : undefined;
  return {
    kind: "link_start",
    ...start,
    chatId: String(chatId),
    account: link.accountLabel({ username, firstName }),
  };
}
