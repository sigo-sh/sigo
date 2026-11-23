/**
 * commentStream — 「这个 event 的评论流挂在哪、徽章印几条」的**唯一判据**（ADR-0088 D2 / CONTEXT.md §CommentStream）。
 *
 * 归属是**纯结构判据**：event 有 `series[0]` 就挂 series 层、没有就挂 event 层——与 binary / multi /
 * updown / game / weather 形态**全无关**，也**不看哪层评论多**（netanyahu 的 event 层 29 条 vs series 层
 * 2,227 条，官网印 2,227；fed-rate-hike 的 series 只 95 条也照走 series）。
 *
 * 🔴 **ref 与 count 必须一处同时给**：两者是同一个 parent 实体的两面——分开算就会出现「按 series 取数、
 * 却印窗级计数」这类张冠李戴，且没有红灯。挂错成 event 级的失败形态更毒：updown 评论区**永远空**
 * 且长得像正常空态（实测 `Event&parent_entity_id=790212` → `[]`）。
 */
import type { PredictionEvent } from "../entities/PredictionEvent";

/** 挂载体两档（→ 上游 `parent_entity_type`，映射在 infrastructure）。 */
export const COMMENT_STREAM_KINDS = ["event", "series"] as const;
export type CommentStreamKind = (typeof COMMENT_STREAM_KINDS)[number];

/** 一条评论流的 identity。`id` 是 Gamma **数字** id——上游 `/comments` 不认 slug。 */
export interface CommentStreamRef {
  readonly kind: CommentStreamKind;
  readonly id: string;
}

/**
 * 端点 `stream=` 参的白名单守卫（同 `isCommentSort` / `isCommentAudience` 的位置与理由）。
 *
 * 🔴 三个旋钮**都走 domain 守卫、路由不内联字面量**：挂载体是唯一「拼错就整条流永远空、且长得像正常空态」
 * 的参数（实测 `Event&parent_entity_id=790212` → `[]`），把这两个值抄第二份到壳里，将来加档就会静默 400。
 */
export function isCommentStreamKind(value: string): value is CommentStreamKind {
  return (COMMENT_STREAM_KINDS as readonly string[]).includes(value);
}

/** 评论流归属 + 该 parent 实体自己的评论数（徽章口径，**不是**列表长度——两者实测会对不上）。 */
export interface CommentStreamProjection {
  readonly ref: CommentStreamRef;
  readonly count: number;
}

export function commentStreamOf(event: PredictionEvent): CommentStreamProjection {
  if (event.seriesId !== null) {
    return {
      ref: { kind: "series", id: event.seriesId },
      // 缺失回落 0（壳据此不渲徽章），**不回落到窗级 commentCount**——那是另一条流的数。
      count: event.seriesCommentCount ?? 0,
    };
  }
  return { ref: { kind: "event", id: event.id }, count: event.commentCount };
}
