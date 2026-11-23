/**
 * PredictionComment — 评论流里的一条评论（CONTEXT.md §PredictionComment / ADR-0088）。
 *
 * **只读镜像**：本仓永不代用户发 / 回 / 赞 / 删 / 举报（上游写路四层封死，ADR-0088 D1）。
 * identity = 上游 `id`；`parentCommentId` 串回复，**严格一层**（回复的回复不存在，379 行样本坐实）。
 * **已删 / 被举报都不建模**——上游被删的评论直接从结果里消失，无 tombstone、无孤儿（S2 6,600 行样本）。
 *
 * 🔴 **正文的「空」有两种含义，且由结构分开**：`content` 判别式四档而**不是**「两个可空字段 + 壳自己
 * 组合」——后者要壳枚举四种组合，漏掉一种没有任何红灯（纯 GIF 评论被当空评论丢掉、或空壳评论照渲一个
 * 只有头像和时间的行）。
 *
 * 🔴 **持仓徽章不是本 entity 的派生**：上游只给 `{tokenId, positionSize}`，没有 side、没有市场名 ⇒
 * 定侧要拿当前 event 的 markets 当第二个输入（`application/holderBadges`）。本 entity 只存归一化后的份额。
 */
import type BigNumber from "bignumber.js";

import { safeBN, type NumericInput } from "@sigla/shared-kernel";

import { stripInvisible } from "../value-objects/invisibleText";
import {
  projectCommentAuthor,
  type CommentAuthor,
  type CommentAuthorFields,
} from "./CommentAuthor";

/** 附件（giphy GIF）。`altText` 可缺——壳失败时整块摘掉，不出 alt 框。 */
export interface CommentMedia {
  readonly url: string;
  readonly altText: string | null;
}

/**
 * 正文形态。`text` 恒为**剥完不可见字符 + trim 之后**的串（壳直接渲，别再处理）。
 *
 * - `text` / `text-media` / `media` —— 有东西可渲。
 * - `empty` —— 剥完什么都不剩且无附件 ⇒ 零信息，**壳整条不渲**（PRD R2）。
 */
export type CommentContent =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "media"; readonly media: CommentMedia }
  | { readonly kind: "text-media"; readonly text: string; readonly media: CommentMedia }
  | { readonly kind: "empty" };

/** 作者在当前 parent 实体子树上的一条持仓。`shares` 已 `÷1e6`（ACL 边界做完），全程 BigNumber。 */
export interface CommentPosition {
  readonly tokenId: string;
  readonly shares: BigNumber;
}

/** 持仓的构造原料（`shares` 收 `NumericInput`，构造函数里过 `safeBN`）。 */
export interface CommentPositionInput {
  readonly tokenId: string;
  readonly shares: NumericInput;
}

/** 构造原料（ACL 边界喂进来的归一化输入）。 */
export interface PredictionCommentFields {
  readonly id: string;
  /** 非 null 即回复。 */
  readonly parentCommentId: string | null;
  readonly createdAtIso: string;
  /** 原始正文（🔴 纯 GIF 评论线上就是 `null`）。剥字符与分档在构造函数里做。 */
  readonly body: string | null;
  readonly media: CommentMedia | null;
  /**
   * 🔴 **BFF 按 `proxyWallet` 去重（只认 `HEART`）后的赞数**，与官网印的数字逐条一致（ADR-0088 D4）。
   * 上游的 `reactionCount` 是**排序序**的口径、可为负、可小于去重数——**原样收，这里不再算**。
   */
  readonly likeCount: number;
  readonly author: CommentAuthorFields;
  readonly positions: readonly CommentPositionInput[];
}

export class PredictionComment {
  readonly id: string;
  readonly parentCommentId: string | null;
  readonly createdAtIso: string;
  readonly content: CommentContent;
  readonly likeCount: number;
  readonly author: CommentAuthor;
  readonly positions: readonly CommentPosition[];

  constructor(fields: PredictionCommentFields) {
    this.id = fields.id;
    this.parentCommentId = fields.parentCommentId;
    this.createdAtIso = fields.createdAtIso;
    this.content = resolveContent(fields.body, fields.media);
    this.likeCount = fields.likeCount;
    this.author = projectCommentAuthor(fields.author);
    this.positions = fields.positions.map((position) => ({
      tokenId: position.tokenId,
      shares: safeBN(position.shares),
    }));
  }

  /** 根评论（`groupCommentThreads` 折树的判据；壳不该自己判）。 */
  get isRoot(): boolean {
    return this.parentCommentId === null;
  }
}

function resolveContent(body: string | null, media: CommentMedia | null): CommentContent {
  const text = stripInvisible(body);
  if (text !== "" && media !== null) return { kind: "text-media", text, media };
  if (text !== "") return { kind: "text", text };
  if (media !== null) return { kind: "media", media };
  return { kind: "empty" };
}
