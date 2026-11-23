// 聊天消息的「页面上下文附件」（SIGLA-1816，ADR-0197 §3 / ADR-0201）：Web / 桌面把当前 coin、选中的持仓 / 挂单
// 带进消息，**只传领域 ID（coin / oid）**，不传任何展示数字——模型引用的数字只能照抄研究 tool 的现读结果。
//
// 运行时依赖仅 shared-kernel 的 `ADDRESS_REGEX`（经 React-free 的 `/server` 门导入，两壳与 apps/bot 同读一份校验）。

import { ADDRESS_REGEX } from "@sigla/shared-kernel/server";

/** 聊天帧 body 里带附件列表的字段名（与 `CHAT_SESSION_TOKEN_FIELD` 同层）。 */
export const CHAT_ATTACHMENTS_FIELD = "attachments";

/** 落在用户消息 `metadata` 里的键：服务端校验后重建的附件列表，线程回放（含 chip）与模型上下文共用。 */
export const MESSAGE_ATTACHMENTS_METADATA_KEY = "attachments";

/** 单条消息最多带几个附件。 */
export const MAX_CHAT_ATTACHMENTS = 4;

export type ChatAttachment =
  | { readonly kind: "coin"; readonly coin: string }
  | { readonly kind: "position"; readonly coin: string }
  | { readonly kind: "order"; readonly coin: string; readonly oid: number }
  // 交易员地址卡（SIGLA-2090 / SIGLA-2108）：从任意交易员页「问 Bot」带来。`address` 给模型读（任何地址都行，
  // 不要求 Sigla 身份）、`userId` 可选，只给壳回查昵称 / 用户名 / 头像画 chip（用户可控文本不进附件，也就不会进模型上下文）。
  | { readonly kind: "trader"; readonly address: string; readonly userId?: string };

const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** HL coin 串：perp `BTC` / builder dex `xyz:AAPL` / spot `@107`、`PURR/USDC`。 */
const COIN_PATTERN = /^[A-Za-z0-9@][A-Za-z0-9:/._-]{0,31}$/;

export function isChatCoin(value: unknown): value is string {
  return typeof value === "string" && COIN_PATTERN.test(value);
}

function sameKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => actual.includes(key));
}

function parseOne(value: unknown): ChatAttachment | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const { kind, coin } = record;
  if (kind === "trader") {
    const { address, userId } = record;
    if (typeof address !== "string" || !ADDRESS_REGEX.test(address)) return null;
    if (userId === undefined)
      return sameKeys(record, ["kind", "address"])
        ? { kind, address: address.toLowerCase() }
        : null;
    if (
      !sameKeys(record, ["kind", "address", "userId"]) ||
      typeof userId !== "string" ||
      !USER_ID_PATTERN.test(userId)
    )
      return null;
    return { kind, address: address.toLowerCase(), userId };
  }
  if (!isChatCoin(coin)) return null;
  // 键集必须恰好等于该 kind 的字段：多出来的数字字段（price / size / pnl …）一律拒绝，而不是静默丢弃
  if (kind === "coin" && sameKeys(record, ["kind", "coin"])) return { kind, coin };
  if (kind === "position" && sameKeys(record, ["kind", "coin"])) return { kind, coin };
  if (kind === "order" && sameKeys(record, ["kind", "coin", "oid"])) {
    const oid = record["oid"];
    return typeof oid === "number" && Number.isSafeInteger(oid) && oid > 0
      ? { kind, coin, oid }
      : null;
  }
  return null;
}

/** 严格解码：任何一项畸形 / 超数量 / 带多余字段 ⇒ null（整组拒绝）。缺省（undefined）= 没有附件 = 空数组。 */
export function parseChatAttachments(value: unknown): readonly ChatAttachment[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_CHAT_ATTACHMENTS) return null;
  const parsed: ChatAttachment[] = [];
  for (const item of value) {
    const attachment = parseOne(item);
    if (attachment === null) return null;
    parsed.push(attachment);
  }
  return parsed;
}

/** 线程回放里的附件：已落库的 metadata 理应合法；坏了就当没有（只用于展示 chip / 拼模型上下文）。 */
export function attachmentsOfMetadata(metadata: unknown): readonly ChatAttachment[] {
  if (typeof metadata !== "object" || metadata === null) return [];
  return (
    parseChatAttachments((metadata as Record<string, unknown>)[MESSAGE_ATTACHMENTS_METADATA_KEY]) ??
    []
  );
}

/**
 * 给模型的上下文段（挂在带附件的那条 user 消息后面，SIGLA-2013）：只有 ID，说明是发这条消息时用户所在的页面，并明确要它用研究 tool
 * 现读（不得从 ID 臆测数字）。空列表 → null。
 */
export function describeAttachmentsForModel(attachments: readonly ChatAttachment[]): string | null {
  if (attachments.length === 0) return null;
  const lines = attachments.map((attachment) => {
    switch (attachment.kind) {
      case "coin":
        return `- The market the user is viewing: ${attachment.coin}`;
      case "position":
        return `- The user's open position the user selected: ${attachment.coin}`;
      case "order":
        return `- The user's open order the user selected: ${attachment.coin}, oid ${attachment.oid}`;
      case "trader":
        return `- A trader's Hyperliquid address the user asked about (not the user's own account): ${attachment.address}. Read it with hl__get_trader; it is read-only.`;
    }
  });
  return [
    "[Page context, attached by the app] The user sent this message from the page below. These are identifiers only; they carry no figures.",
    "Read current data with your research tools before quoting any number about them.",
    ...lines,
  ].join("\n");
}
