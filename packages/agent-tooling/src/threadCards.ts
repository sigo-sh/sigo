import type { UIMessage } from "ai";

// 线程卡片的按 kind 分派（ADR-0221 §6 / ADR-0327 §2，SIG-234 从核心 `threadModel` 抽出）：tool 结果的 `output.cards` 每张带命名空间 kind
//（`hl.*` / `computer.*` / `connection.*` / `core.*` …）；持有该 kind 的 context 在自己的门里发布解码与去重键，两壳把各处的登记合成一张表交给
// {@link threadCardsOf}。未知 kind（含旧名研究 tool 留在历史线程里的旧 kind）与解码失败的降为兜底卡。

/**
 * 兜底卡（ADR-0221 §6）：本版壳不认识的 kind（kind 只做加法），或已知 kind 但形状解码失败。只留出卡的 tool 名与原 kind，壳渲染「tool 名 + 说明」、
 * 不可点、不崩，不渲染任何字段。
 */
export interface UnknownThreadCard {
  readonly kind: "unknown";
  readonly cardKind: string;
  /** 出这张卡的 tool 名（壳映射成人话名）。 */
  readonly tool: string;
}

/**
 * 一个卡片 kind 的登记：wire 上的卡片已在服务端出口按 zod 校验过，这里只做「形状不对就不渲染」的防线（不猜、不补），按白名单字段重建；`key` =
 * 同一实体的去重键（同一条消息里重复出现只留第一张）。
 */
export interface ThreadCardKind<C extends { readonly kind: string }> {
  decode(value: Readonly<Record<string, unknown>>): C | null;
  key(card: C): string;
  /**
   * 一行纯文字摘要（英文；不支持富组件的面——Telegram Channel 回复等——把卡降级成它，深链进 App 看全卡）。数值是 tool 给的十进制串，原样展示。
   */
  summary(card: C): string;
}

/** kind → 登记。 */
export type ThreadCardKinds<C extends { readonly kind: string }> = Readonly<
  Record<string, ThreadCardKind<C>>
>;

export interface ThreadCardRegistry<C extends { readonly kind: string }> {
  readonly kinds: ThreadCardKinds<C>;
  /** 结果不按 `output.cards` 出卡的 tool（另有卡面：网页来源、画像确认卡、桌面节点……）。 */
  readonly cardlessTools: ReadonlySet<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function decodeCard<C extends { readonly kind: string }>(
  value: unknown,
  tool: string,
  kinds: ThreadCardKinds<C>,
): C | UnknownThreadCard | null {
  if (!isRecord(value) || typeof value["kind"] !== "string" || value["kind"] === "") return null;
  const cardKind = value["kind"];
  const decoded = Object.hasOwn(kinds, cardKind) ? (kinds[cardKind]?.decode(value) ?? null) : null;
  // 已知 kind 解码成功 → 原卡；解码失败或未知 kind → 兜底卡。
  return decoded ?? { kind: "unknown", cardKind, tool };
}

/** 卡的去重键（兜底卡按 tool + 原 kind）。 */
export function threadCardKey<C extends { readonly kind: string }>(
  card: C | UnknownThreadCard,
  kinds: ThreadCardKinds<C>,
): string {
  if (card.kind === "unknown") {
    const unknown = card as UnknownThreadCard;
    return `unknown:${unknown.tool}:${unknown.cardKind}`;
  }
  const kind = kinds[card.kind];
  return kind === undefined ? card.kind : kind.key(card as C);
}

/** 卡的一行纯文字摘要；兜底卡没有（→ null，调用方给通用话术）。 */
export function threadCardSummary<C extends { readonly kind: string }>(
  card: C | UnknownThreadCard,
  kinds: ThreadCardKinds<C>,
): string | null {
  if (card.kind === "unknown") return null;
  return kinds[card.kind]?.summary(card as C) ?? null;
}

/** 一条 bot 消息里 tool 结果带出的卡片（按 tool 调用顺序；同一实体重复出现只留第一张）。 */
export function threadCardsOf<C extends { readonly kind: string }>(
  message: UIMessage,
  registry: ThreadCardRegistry<C>,
): (C | UnknownThreadCard)[] {
  const seen = new Set<string>();
  const cards: (C | UnknownThreadCard)[] = [];
  for (const part of message.parts) {
    if (!part.type.startsWith("tool-")) continue;
    const tool = part.type.slice("tool-".length);
    if (registry.cardlessTools.has(tool)) continue;
    if (!("state" in part)) continue;
    if (part.state !== "output-available" || !isRecord(part.output)) continue;
    const raw = part.output["cards"];
    if (!Array.isArray(raw)) continue;
    for (const item of raw) {
      const card = decodeCard(item, tool, registry.kinds);
      if (card === null) continue;
      const key = threadCardKey(card, registry.kinds);
      if (seen.has(key)) continue;
      seen.add(key);
      cards.push(card);
    }
  }
  return cards;
}
