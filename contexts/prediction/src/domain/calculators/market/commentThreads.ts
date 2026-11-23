/**
 * commentThreads — 扁平数组 → 回复串（CONTEXT.md §CommentThread / PRD R-C5）。
 *
 * 上游把根与回复放在**同一个扁平数组**里靠 `parentCommentID` 串，`limit` 只限根条数 ⇒ 返回长度
 * 恒 ≠ limit。折成串是**派生**，故落 domain：组件里裸算等于把「严格一层」「孤儿怎么办」这两条
 * 语义散进 JSX，换个面就再实现一遍。
 *
 * **严格一层**由结构保证：回复只往**根**表里认父，认不到就丢——所以「回复的回复」根本没有落点。
 * React-free（domain 铁律）。
 */
import type { PredictionComment } from "../../entities/PredictionComment";

/** 一条根评论 + 它的直接回复（顺序 = 上游数组里的出现顺序）。 */
export interface CommentThread {
  readonly root: PredictionComment;
  readonly replies: readonly PredictionComment[];
}

/**
 * 折树。根按出现顺序保序（排序是服务端的活，这里绝不重排）。
 *
 * 🔴 **父不在数组里的回复直接丢，不崩也不提升成根**：上游保证「回复的父一定在同一页里」
 * （379 行样本孤儿 0），但那是**观测不是不变量**——真出了孤儿，把它提升成根会让一条回复冒充
 * 顶层评论（顺序还是错的），丢掉最多是少渲一条。
 */
export function groupCommentThreads(flat: readonly PredictionComment[]): CommentThread[] {
  const repliesByRootId = new Map<string, PredictionComment[]>();
  const roots: PredictionComment[] = [];

  for (const comment of flat) {
    if (comment.isRoot) {
      roots.push(comment);
      repliesByRootId.set(comment.id, []);
    }
  }

  for (const comment of flat) {
    const parentId = comment.parentCommentId;
    if (parentId === null) continue;
    // 认不到根（孤儿 / 二层回复）即丢。
    repliesByRootId.get(parentId)?.push(comment);
  }

  return roots.map((root) => ({ root, replies: repliesByRootId.get(root.id) ?? [] }));
}
