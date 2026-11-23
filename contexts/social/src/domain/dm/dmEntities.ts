// 私信正文 entity 的服务端校验与落库（ADR-0365 §6，SIG-249）：客户端只发 mention / cashtag，
// 服务端校验区间（落在正文内、以 `@` / `$` 起头、互不重叠、提及对象必须是会话成员），并自己识别外链补 link entity。
// 存量消息没有 entity：投影时按正文现算外链（不迁数据）。
import { validEntitiesOf, type Entity } from "@sigla/chat-kernel";

import { isCashtagSymbol } from "../cashtags";
import type { DmRpcError } from "../value-objects/dmProtocol";

/** 单条消息的 entity 上限（含服务端补的外链）。 */
export const DM_ENTITY_LIMIT = 50;

/**
 * 私信 wire 上的 entity（与 `@sigla/chat-kernel` 的 `Entity` 同形，但没有 bot 提及与 skill：
 * 私信只有人和币种；外链由服务端识别）。
 */
export type DmWireEntity =
  | {
      readonly kind: "mention";
      readonly start: number;
      readonly end: number;
      readonly target: { readonly kind: "user"; readonly id: string } | { readonly kind: "all" };
    }
  | {
      readonly kind: "cashtag";
      readonly start: number;
      readonly end: number;
      readonly symbol: string;
    }
  | {
      readonly kind: "link";
      readonly start: number;
      readonly end: number;
      readonly href: string;
    };

/** 客户端能发的 entity：私信只收人提及与 cashtag；bot 提及 / `@all` / skill / 外链都不进私信 wire。 */
export type DmSendEntity =
  | {
      readonly kind: "mention";
      readonly start: number;
      readonly end: number;
      readonly target: { readonly kind: "user"; readonly id: string };
    }
  | {
      readonly kind: "cashtag";
      readonly start: number;
      readonly end: number;
      readonly symbol: string;
    };

/** 输入框的 kernel entity → 私信发送收的那几种（bot 提及 / `@all` / skill / 外链丢弃）。 */
export function dmWireEntitiesOf(entities: readonly Entity[]): DmSendEntity[] {
  const out: DmSendEntity[] = [];
  for (const entity of entities) {
    switch (entity.kind) {
      case "mention":
        if (entity.target.kind === "user")
          out.push({
            kind: "mention",
            start: entity.start,
            end: entity.end,
            target: entity.target,
          });
        break;
      case "cashtag":
        out.push(entity);
        break;
      case "link":
        // 外链由服务端识别，客户端带上来的一律丢弃。
        break;
      case "skill":
        break;
    }
  }
  return out;
}

/** wire entity → kernel entity（投影时补 `self`）。 */
export function dmChatEntitiesOf(entities: readonly DmWireEntity[], selfId: string): Entity[] {
  return entities.map((entity) =>
    entity.kind === "mention"
      ? {
          ...entity,
          self: entity.target.kind === "all" || entity.target.id === selfId,
        }
      : entity,
  );
}

/** URL 末尾的标点通常属于句子，不属于链接（路径里的 `/` 不动）。 */
const TRAILING_PUNCTUATION = /[.,;:!?)\]}>'"”’]+$/;
const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;
const SAFE_HREF = /^https?:\/\/[^/?#\s]+(?:[/?#][^\s]*)?$/i;

function safeHttpUrl(candidate: string): string | null {
  const trimmed = candidate.replace(TRAILING_PUNCTUATION, "");
  // 不用 `new URL`：Hermes 没有完整 URL 实现，同一份公式两壳都要能跑。
  return SAFE_HREF.test(trimmed) ? trimmed : null;
}

/** 正文里的 http(s) 外链 → link entity（尾随标点留给句子）。 */
export function dmLinkEntitiesOf(text: string): DmWireEntity[] {
  const entities: DmWireEntity[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const raw = match[0];
    const href = safeHttpUrl(raw);
    if (href === null) continue;
    const start = match.index ?? 0;
    const end = start + raw.replace(TRAILING_PUNCTUATION, "").length;
    entities.push({ kind: "link", start, end, href });
  }
  return entities;
}

function isIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * 校验客户端给的 entity（`entities` 缺省 = 没有）。非法形状 / 越界 / 不以 `@` `$` 起头 / 提及不是会话里的人
 * → `BAD_REQUEST`；合法 → 按起点排序后的非外链 entity。
 * 区间与重叠交给 kernel 的 `validEntitiesOf`：这里只负责「实体指向谁 / 币种符号是否成立」的业务解析。
 */
export function normalizeDmEntities(
  body: string,
  raw: unknown,
  members: readonly string[],
):
  | { readonly ok: true; readonly entities: DmWireEntity[] }
  | { readonly ok: false; readonly error: DmRpcError } {
  if (raw === undefined || raw === null) return { ok: true, entities: [] };
  if (!Array.isArray(raw) || raw.length > DM_ENTITY_LIMIT)
    return { ok: false, error: "BAD_REQUEST" };
  const candidates: Entity[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) return { ok: false, error: "BAD_REQUEST" };
    const { kind, start, end } = item as Record<string, unknown>;
    if (typeof start !== "number" || typeof end !== "number")
      return { ok: false, error: "BAD_REQUEST" };
    if (kind === "mention") {
      const target = (item as { target?: unknown }).target;
      const id =
        typeof target === "object" && target !== null
          ? (target as Record<string, unknown>)["id"]
          : undefined;
      if (typeof id !== "string" || id.length === 0 || id.length > 128)
        return { ok: false, error: "BAD_REQUEST" };
      candidates.push({ kind: "mention", start, end, target: { kind: "user", id } });
    } else if (kind === "cashtag") {
      const symbol = (item as { symbol?: unknown }).symbol;
      if (typeof symbol !== "string" || !isCashtagSymbol(symbol))
        return { ok: false, error: "BAD_REQUEST" };
      candidates.push({ kind: "cashtag", start, end, symbol });
    } else {
      return { ok: false, error: "BAD_REQUEST" };
    }
  }
  // kernel 会丢掉越界 / 重叠的项；数量对不上说明有非法区间 → 整条拒收（服务端语义是 BAD_REQUEST，不是静默丢）。
  const valid = validEntitiesOf(body, candidates);
  if (valid.length !== candidates.length) return { ok: false, error: "BAD_REQUEST" };
  const entities: DmWireEntity[] = [];
  for (const entity of valid) {
    if (entity.kind === "mention") {
      if (entity.target.kind !== "user" || !members.includes(entity.target.id))
        return { ok: false, error: "BAD_REQUEST" };
      if (body[entity.start] !== "@") return { ok: false, error: "BAD_REQUEST" };
    } else if (entity.kind === "cashtag") {
      if (
        body[entity.start] !== "$" ||
        entity.end - entity.start !== entity.symbol.length + 1 ||
        body.slice(entity.start + 1, entity.end) !== entity.symbol
      )
        return { ok: false, error: "BAD_REQUEST" };
    }
    const stored = storedWireOf(entity);
    if (stored !== null) entities.push(stored);
  }
  return { ok: true, entities };
}

function storedWireOf(entity: Entity): DmWireEntity | null {
  switch (entity.kind) {
    case "mention":
      return entity.target.kind === "bot"
        ? null
        : { kind: "mention", start: entity.start, end: entity.end, target: entity.target };
    case "cashtag":
      return entity;
    case "link":
      return entity;
    case "skill":
      return null;
  }
}

/** 落库形状：客户端 entity + 服务端识别出的外链，按 `validEntitiesOf` 再收一遍。 */
export function dmEntitiesForBody(
  body: string,
  clientEntities: readonly DmWireEntity[],
): DmWireEntity[] {
  const merged: Entity[] = [...clientEntities, ...dmLinkEntitiesOf(body)];
  return validEntitiesOf(body, merged)
    .flatMap((entity) => {
      const stored = storedWireOf(entity);
      return stored === null ? [] : [stored];
    })
    .slice(0, DM_ENTITY_LIMIT);
}

/** 落库 JSON 的运行时收窄：只认 wire 支持的那几种，坏形状直接丢。 */
function wireEntitiesOf(raw: unknown): DmWireEntity[] {
  if (!Array.isArray(raw)) return [];
  const out: DmWireEntity[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const entity = item as Record<string, unknown>;
    if (!isIndex(entity["start"]) || !isIndex(entity["end"])) continue;
    const { start, end } = entity as { start: number; end: number };
    if (entity["kind"] === "cashtag" && typeof entity["symbol"] === "string")
      out.push({ kind: "cashtag", start, end, symbol: entity["symbol"] });
    else if (entity["kind"] === "link" && typeof entity["href"] === "string")
      out.push({ kind: "link", start, end, href: entity["href"] });
    else if (entity["kind"] === "mention") {
      const target = entity["target"];
      if (typeof target !== "object" || target === null) continue;
      const kind = (target as Record<string, unknown>)["kind"];
      const id = (target as Record<string, unknown>)["id"];
      if (kind === "all") out.push({ kind: "mention", start, end, target: { kind: "all" } });
      else if (kind === "user" && typeof id === "string")
        out.push({ kind: "mention", start, end, target: { kind: "user", id } });
    }
  }
  return out;
}

/** `entities_json` 列 → entity（坏 JSON 当没有，不让界面拿到半截下标）。 */
export function dmEntitiesOfJson(json: string | null): DmWireEntity[] {
  if (json === null || json === "") return [];
  try {
    return wireEntitiesOf(JSON.parse(json));
  } catch {
    return [];
  }
}

export function dmEntitiesJsonOf(entities: readonly DmWireEntity[]): string | null {
  return entities.length === 0 ? null : JSON.stringify(entities);
}
