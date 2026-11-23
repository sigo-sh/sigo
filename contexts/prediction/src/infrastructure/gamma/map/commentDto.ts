/**
 * commentDto — **自家 BFF 回给壳的评论线格式**（PRD R-B6 / CONTEXT.md §评论线格式）。
 *
 * 与 `gammaDto` 分开住：那是上游 `GET /events` 的契约，这是我们裁完之后的另一条线（另一组 DTO、
 * 另一道闸）。**本文件只出类型**——`shapeCommentDto` 的裁剪、`likeCount` 去重与 `CommentWireGate`
 * 编译期闸归票 12（`fetchComments.ts`）。
 *
 * 🔴 **不改结构**（ADR-0072 D2「不服务端预投影」）：线上保持上游那个**根与回复混在一起的扁平数组**、
 * 保持 `media` 的数组形态、字段名保持上游拼写（`parentCommentID` 的大写 ID 不是笔误）。`÷1e6`（客户端
 * ACL `mapComment`）、折成 `CommentThread`、算展示名兜底链（domain）**全在客户端这一侧**——服务端
 * 抢着做就等于两处口径，且 BigNumber 本来就过不了线。
 *
 * 判官 = docs.polymarket.com + `.scratch/prediction-comments/findings/01`（`media` / `positionSize`
 * 两项文档未成文，纯实测）。
 */

/**
 * 附件（giphy GIF）。🔴 **上游 OpenAPI schema 里没有这个字段**，线上真下发；无附件时为 `null`
 * 而不是 `[]`。裁剩两个字段——`provider`/`providerMediaId`/`mediaType`/`commentID`/`id` 无消费方。
 */
export interface CommentMediaDto {
  readonly url: string;
  /** 可缺省（上游给空串的行也有）。 */
  readonly altText?: string | null;
}

/**
 * 作者在**该 parent 实体子树**上的一条持仓（`get_positions=true` 时下发）。
 *
 * 🔴 `positionSize` 是 **6 位小数的整数原始值字符串**（`"126000000"` = 126 份额，data-api 六组交叉
 * 验证钉死，findings/01 §7）——**上游不给 side、不给市场名**，定侧要拿当前 event 的 markets 自建映射
 * （见 domain `holderBadges`）。`÷1e6` 在 ACL 边界一次做完，全程 BigNumber。
 */
export interface CommentPositionDto {
  readonly tokenId: string;
  readonly positionSize: string;
}

/**
 * 作者档案的裁剩子集。**只留展示名兜底链 + 持仓身份需要的那几个**：
 * `baseAddress`（EOA）只服务于「看 TA 的全部评论」那个本轮不做的面 ⇒ 与 `bio` 一起裁掉。
 */
export interface CommentProfileDto {
  /** 用户自填名。🔴 **不能拿「非空」当展示判据**——见 `CommentAuthor`。 */
  readonly name?: string | null;
  /** 系统生成假名（`"Secondary-Lilac"` 形态）。⚠️ 实测 5/752 行缺失，**不是无条件档**。 */
  readonly pseudonym?: string | null;
  /** 🔴 展示名的**唯一判据**：为 `false` 时上游的 `name` 是系统占位串（`"Saucewalker22 - 10714"`）。 */
  readonly displayUsernamePublic?: boolean | null;
  /** Polymarket 代理钱包地址——持仓身份 + 赞数去重认的都是它。**原样不归一大小写**。 */
  readonly proxyWallet?: string | null;
  readonly profileImage?: string | null;
  /** 仅 `get_positions=true` 时下发。 */
  readonly positions?: readonly CommentPositionDto[] | null;
}

/**
 * 一条评论。**根与回复同型**——`parentCommentID` 非 null 即回复，实测**严格一层**
 * （379 行样本 `depth>=2` 为 0，且回复的父一定在同一页里）。
 *
 * 🔴 `likeCount` 是 **BFF 按 `proxyWallet` 去重（只认 `HEART`）后算出来的数**，不是上游的
 * `reactionCount`（ADR-0088 D4）——两者差额是产品级的（单条最坏 25→1，会换掉置顶评论）。
 * 上游的 `reactions[]`（体积炸弹，143 KB 换 6 条）与 `reactionCount` 去重完即裁，**都不上线**。
 */
export interface CommentDto {
  readonly id: string;
  readonly parentCommentID?: string | null;
  readonly createdAt: string;
  /** 🔴 纯 GIF 评论线上就是 `null`——「空正文」与「没正文」由 domain 的 `content` 判别式分开。 */
  readonly body?: string | null;
  readonly media?: readonly CommentMediaDto[] | null;
  readonly likeCount: number;
  readonly profile?: CommentProfileDto | null;
}
