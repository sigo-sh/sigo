// 消息正文里的 entity（ADR-0365 §1 / §6）：人写的消息在 wire 上是「纯文本 + entities」，偏移按 UTF-16（JS 字符串下标）、
// 左闭右开。entity 只说「这一段是什么」，不带任何可加载的资源——链接只存 URL，打开一律走壳的跳转页。

/** 提及的对象：某个用户 / 某个 bot / 全体（`@all`）。 */
export type MentionTarget =
  | { readonly kind: "user"; readonly id: string }
  | { readonly kind: "bot"; readonly id: string }
  | { readonly kind: "all" };

export type Entity =
  | {
      readonly kind: "mention";
      readonly start: number;
      readonly end: number;
      readonly target: MentionTarget;
      /** 提及的是观看者本人（含 `@all`）：由来源投影时按观看者算好，界面据此用醒目样式。 */
      readonly self?: boolean;
    }
  | {
      readonly kind: "cashtag";
      readonly start: number;
      readonly end: number;
      readonly symbol: string;
    }
  | { readonly kind: "link"; readonly start: number; readonly end: number; readonly href: string }
  | {
      readonly kind: "skill";
      readonly start: number;
      readonly end: number;
      readonly skillId: string;
      /** 输入框点名的钉住版本（bot 发送用；消息 wire 不回传这个字段）。 */
      readonly version?: number;
    };

export type EntityKind = Entity["kind"];

/** 只认 http(s) 绝对 URL（不用 `new URL`：Hermes 上没有完整实现，同一份公式两壳都要能跑）。 */
const SAFE_HREF = /^https?:\/\/[^/?#\s]+(?:[/?#][^\s]*)?$/i;

export function isSafeHref(href: string): boolean {
  return SAFE_HREF.test(href);
}

/**
 * 一组 entity 能不能落在这段正文上：区间合法、不越界、按起点排序后互不重叠；链接必须是 http(s)。
 * 不合法的那一条整条丢掉（宁可少高亮一段，也不让界面拿到越界下标或可执行的 URL）。
 */
export function validEntitiesOf(text: string, entities: readonly Entity[]): Entity[] {
  const sorted = entities
    .filter(
      (entity) =>
        Number.isSafeInteger(entity.start) &&
        Number.isSafeInteger(entity.end) &&
        entity.start >= 0 &&
        entity.end > entity.start &&
        entity.end <= text.length &&
        (entity.kind !== "link" || isSafeHref(entity.href)),
    )
    // Hermes 没有 `toSorted`（iOS / Android 原生壳）；filter 已返回新数组，就地排序即可。
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const kept: Entity[] = [];
  for (const entity of sorted) {
    const previous = kept.at(-1);
    if (previous !== undefined && entity.start < previous.end) continue;
    kept.push(entity);
  }
  return kept;
}
