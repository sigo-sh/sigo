/**
 * commentQuery — 评论流的两个旋钮（CONTEXT.md §Comment sort / Comment audience / PRD R-C9）。
 *
 * **语义在 domain（枚举）、到线参数的映射在 infrastructure**：壳与 BFF 之间只传我们这两个封闭枚举。
 *
 * 🔴 两个 `is*` 守卫同时是 **SSRF 闸**（先例 `isAllowedWindowVariant`）：上游 `/comments` 对**任意真实
 * 字段名**的 `order` 都返 200、对非法 `limit`/`offset`/`ascending` 静默回落也返 200 ⇒ 透传等于开放
 * 转发器 + 缓存键爆炸，且**拼错没有任何红灯**。校验只能在我们这层。
 *
 * React-free（domain 铁律）；`server.ts` 门再导出两个守卫（不出 entity、不出 BigNumber）。
 */

/** 排序档。⚠️ `oldest` 是**我们自己加的**——官网只有 Newest / Likes 两档（接口支持 `ascending=true`）。 */
export const COMMENT_SORTS = ["newest", "oldest", "most-liked"] as const;
export type CommentSort = (typeof COMMENT_SORTS)[number];

/** 受众档。`holders` → 上游 `holders_only=true`。 */
export const COMMENT_AUDIENCES = ["all", "holders"] as const;
export type CommentAudience = (typeof COMMENT_AUDIENCES)[number];

export function isCommentSort(value: string): value is CommentSort {
  return (COMMENT_SORTS as readonly string[]).includes(value);
}

export function isCommentAudience(value: string): value is CommentAudience {
  return (COMMENT_AUDIENCES as readonly string[]).includes(value);
}
