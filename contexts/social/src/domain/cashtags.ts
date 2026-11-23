// 币种标签（cashtag）的语法与群 wire 规则（SIG-251，ADR-0365 §6 / §8）：正文里 `$BTC` 的一段。
// 服务端只校验语法；「这个符号是不是活市场」归壳按当前网络的 perps / spot universe 判（不存在就退回普通文字）。
// 语法允许 `/`：现货定位串是 `BASE/QUOTE`（`$PURR/USDC`），点到交易页时由 `classifyTradeLocator` 按 coin 语法分流。
import { validEntitiesOf, type Entity } from "@sigla/chat-kernel";

import {
  GROUP_CASHTAG_ENTITY_LIMIT,
  type GroupCashtagEntity,
  type GroupRpcError,
} from "./value-objects/groupProtocol";

const CASHTAG_SYMBOL = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,31}$/;

/** 币种符号语法：首字符是字母 / 数字，其后是字母 / 数字 / `.` `_` `-` `/`，最长 32。 */
export function isCashtagSymbol(symbol: string): boolean {
  return CASHTAG_SYMBOL.test(symbol);
}

function cashtagEntityOf(raw: unknown): GroupCashtagEntity | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { kind, start, end, symbol } = raw as Record<string, unknown>;
  if (kind !== "cashtag") return null;
  if (typeof start !== "number" || typeof end !== "number") return null;
  if (typeof symbol !== "string" || !isCashtagSymbol(symbol)) return null;
  return { kind: "cashtag", start, end, symbol };
}

/**
 * 校验客户端给的群币种标签：区间在正文内、以 `$` 起头、符号与正文一致、互不重叠，总数不超过协议上限。
 * 合法 → 按起点排序后的 entity；形状不对 → `BAD_REQUEST`。
 * 区间与重叠交给 kernel 的 `validEntitiesOf`，这里只校验币种语法与正文一致性。
 */
export function normalizeGroupCashtags(
  body: string,
  raw: unknown,
):
  | { readonly ok: true; readonly cashtags: readonly GroupCashtagEntity[] }
  | { readonly ok: false; readonly error: GroupRpcError } {
  if (raw === undefined || raw === null) return { ok: true, cashtags: [] };
  if (!Array.isArray(raw) || raw.length > GROUP_CASHTAG_ENTITY_LIMIT)
    return { ok: false, error: "BAD_REQUEST" };
  const candidates: Entity[] = [];
  for (const item of raw) {
    const entity = cashtagEntityOf(item);
    if (entity === null) return { ok: false, error: "BAD_REQUEST" };
    candidates.push(entity);
  }
  const valid = validEntitiesOf(body, candidates);
  if (valid.length !== candidates.length) return { ok: false, error: "BAD_REQUEST" };
  const cashtags: GroupCashtagEntity[] = [];
  for (const entity of valid) {
    if (entity.kind !== "cashtag") return { ok: false, error: "BAD_REQUEST" };
    if (
      body[entity.start] !== "$" ||
      entity.end - entity.start !== entity.symbol.length + 1 ||
      body.slice(entity.start + 1, entity.end) !== entity.symbol
    )
      return { ok: false, error: "BAD_REQUEST" };
    cashtags.push({ kind: "cashtag", start: entity.start, end: entity.end, symbol: entity.symbol });
  }
  return { ok: true, cashtags };
}

/** 输入框的 kernel entity → 群 wire 的币种标签（SIG-251）：只取 cashtag，区间原样带过去。 */
export function groupCashtagsOfEntities(entities: readonly Entity[]): GroupCashtagEntity[] {
  return entities.flatMap((entity) =>
    entity.kind === "cashtag"
      ? [{ kind: "cashtag" as const, start: entity.start, end: entity.end, symbol: entity.symbol }]
      : [],
  );
}
