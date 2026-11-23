import { MESSAGE_BODY_MAX_LENGTH } from "../socialRules";

/** 客户端的正文规则（与服务端 `normalizeDmBody` 同口径）：去首尾空白后 1–4000 字；不合规 → null（不入队）。 */
export function normalizeDmBodyForClient(text: string): string | null {
  const trimmed = text.trim();
  return trimmed.length === 0 || trimmed.length > MESSAGE_BODY_MAX_LENGTH ? null : trimmed;
}
