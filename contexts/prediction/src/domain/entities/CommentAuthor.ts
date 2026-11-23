/**
 * CommentAuthor — 一条 `PredictionComment` 的作者投影（CONTEXT.md §CommentAuthor / ADR-0088）。
 *
 * **只取 `proxyWallet` 一个地址、原样不归一大小写**（同仓既有口径：地址原样存、比较时才 `sameAddress`）——
 * 它是持仓身份（徽章 / `/positions` / 赞数去重认的都是它）+ 展示名兜底的唯一原料。上游另给的
 * `baseAddress`（EOA）只服务于本轮不做的「看 TA 的全部评论」面 ⇒ 连线格式一起裁。
 *
 * 🔴 **展示名判别式不住在这里**：它是 comments 与 holders **共用**的上游 profile 语义，住
 * `domain/value-objects/profileDisplayName.ts`（ADR-0065 A-20.3）——两处各留一份必然漂移，两个面各只观测到
 * 一半占位形态。判别式为什么不产出最终展示串，见那个文件。
 */
import {
  resolveProfileDisplayName,
  type ProfileDisplayName,
  type ProfileIdentityFields,
} from "../value-objects/profileDisplayName";

/** 作者投影的**原料**（线格式 `profile` 的裁剩子集，缺省一律 null/false 由 ACL 边界归一）。 */
export interface CommentAuthorFields extends ProfileIdentityFields {
  readonly avatarUrl: string | null;
}

export interface CommentAuthor {
  /** 原样、不小写化（比较时才 `sameAddress`）。 */
  readonly proxyWallet: string | null;
  readonly avatarUrl: string | null;
  readonly displayName: ProfileDisplayName;
}

export function projectCommentAuthor(fields: CommentAuthorFields): CommentAuthor {
  return {
    proxyWallet: fields.proxyWallet,
    avatarUrl: fields.avatarUrl,
    displayName: resolveProfileDisplayName(fields),
  };
}
