/**
 * fetchComments — 评论流的**服务端取数**（ADR-0088 D3/D4 · PRD R-B4~R-B10）：一发上游 `/comments`
 * → 去重赞数 → 裁线格式 → 装信封。
 *
 * 进 BFF 的理由**是体积不是 CORS**（我们的 origin 拿到 `access-control-allow-origin: *`，直连本可行）：
 * 上游把 `reactions[]` 全量内联且关不掉，updown `Most liked` 首屏实测 **145,980 B gzip 换 6 条**——
 * 在客户端裁等于零收益（字节已经过完网络了）。去重是**零边际成本**：为裁体积本来就要把全量
 * `reactions[]` 吃进内存。
 *
 * 🔴 **不服务端预投影**（ADR-0085 D2 / 票 06 D13）：线上保持上游那个**根与回复混在一起的扁平数组**，
 * `displayName` 兜底链、`CommentThread` 折叠、`÷1e6` 的 BigNumber 一律在客户端 domain 做。
 *
 * **BFF（边缘 Worker）专用**——纯 I/O + 裁形状，零 React。
 */
import type { CommentAudience, CommentSort } from "../../../domain/value-objects/commentQuery";
import type { CommentStreamRef } from "../../../domain/value-objects/commentStream";
import { gammaClient } from "../client/gammaClient";
import { toSearchParams } from "../client/gammaQuery";
import type {
  CommentDto,
  CommentMediaDto,
  CommentPositionDto,
  CommentProfileDto,
} from "../map/commentDto";
import type {
  GammaCommentDto,
  GammaCommentMediaDto,
  GammaCommentPositionDto,
  GammaCommentProfileDto,
  GammaReactionDto,
} from "../map/gammaDto";
import type { AssertNever } from "./fetchFacetSurface";

/**
 * 一页几条**根评论**（ADR-0088 D7）。**产品常量不是调用方旋钮**——端点不认 `limit` 参（少一维缓存键）。
 *
 * ⚠️ 上游 `limit` 限的是**根**条数、回复随根一起返回且不计入 ⇒ **返回数组长度恒 ≠ limit**
 * （实测 `limit=6` 返回 19~50 行）。`hasMore` 只能数根，见下。
 */
export const COMMENTS_PAGE_LIMIT = 6;

/** 我们的排序枚举 → 上游两个参数（票 08 D3）。 */
const UPSTREAM_SORT: Record<CommentSort, { readonly order: string; readonly ascending: boolean }> =
  {
    newest: { order: "createdAt", ascending: false },
    oldest: { order: "createdAt", ascending: true },
    /**
     * 🔴 **等于上游默认档，仍显式传参**：「不传 order = Most liked」是**观测不是契约**（实测 5 个实体逐位
     * 相同，但上游哪天换默认排序我们不会知道）。多两个 query 参换掉一条隐式依赖。
     */
    "most-liked": { order: "reactionCount", ascending: false },
  };

/** 我们的 stream 枚举 → 上游 `parent_entity_type`（**大小写敏感且被上游校验**，findings/01 §2）。 */
const UPSTREAM_PARENT_TYPE: Record<CommentStreamRef["kind"], string> = {
  event: "Event",
  series: "Series",
};

export interface FetchCommentsParams {
  readonly stream: CommentStreamRef["kind"];
  /** Gamma **数字** id（上游不认 slug）。校验在路由白名单（放行前）。 */
  readonly id: string;
  readonly sort: CommentSort;
  readonly audience: CommentAudience;
  readonly offset: number;
}

/**
 * `GET /api/prediction/v1/comments` 的信封（票 08 D5）。**不是裸数组**——`hasMore` 无处可挂。
 */
export interface CommentsResponse {
  /** 根与回复**混在一起的扁平数组**（上游原序，不折不排）。 */
  readonly comments: readonly CommentDto[];
  /** 本页**根**评论条数（= 上游 `limit` 的口径）。 */
  readonly rootCount: number;
  /** 还有下一页。🔴 判据是 `rootCount === COMMENTS_PAGE_LIMIT`，**不是 `comments.length`**。 */
  readonly hasMore: boolean;
}

/**
 * 赞数 = 按 `proxyWallet` 去重、只认 `HEART` 的计数（ADR-0088 D4）——**与官网印的数字逐条一致**。
 *
 * 上游 `reactionCount` **不参与**：它含刷赞行（单条最坏 25 → 1、宽样本合计高 13.2%）、可为负、还会小于
 * `reactions.length`，而官网 UI 从头到尾没读过它。⇒ **「钳 ≥0」由结构保证**（Set 的 size 恒 ≥0），
 * 不写一行不可达的 `Math.max(0, …)` 冒充闸——真正要守的是「负的 `reactionCount` 永远进不了 `likeCount`」，
 * 那由「这个函数根本不读它」保证，测试从端点外侧反证（`commentsRoute.test.ts`）。
 *
 * ⚠️ 排序仍取上游 `reactionCount` 序、**候选集不按去重数重排** ⇒ 数字与官网一致、`Most liked` 顺序
 * 仍可能与官网不同（拿它换分页稳定，D4 写明的取舍）。
 */
function dedupedLikeCount(reactions: readonly GammaReactionDto[] | null | undefined): number {
  const wallets = new Set<string>();
  for (const reaction of reactions ?? []) {
    if (reaction.reactionType !== "HEART") continue;
    const wallet = reaction.profile?.proxyWallet;
    if (typeof wallet !== "string" || wallet === "") continue;
    // 实测恒小写（841/841），仍按仓内 `sameAddress` 口径小写比较兜底。
    wallets.add(wallet.toLowerCase());
  }
  return wallets.size;
}

/** 附件裁剩两字段（`provider`/`providerMediaId`/`mediaType`/`commentID`/`id`/`createdAt` 无消费方）。 */
function shapeCommentMediaDto(dto: GammaCommentMediaDto) {
  return {
    url: dto.url,
    ...(dto.altText !== undefined ? { altText: dto.altText } : {}),
  } satisfies CommentMediaDto;
}

/** 持仓两字段全留（`÷1e6` 与 BigNumber 归客户端 ACL）。 */
function shapeCommentPositionDto(dto: GammaCommentPositionDto) {
  return { tokenId: dto.tokenId, positionSize: dto.positionSize } satisfies CommentPositionDto;
}

/** 作者档案裁剩展示名兜底链 + 持仓身份要的那几个。 */
function shapeCommentProfileDto(dto: GammaCommentProfileDto) {
  return {
    ...(dto.name !== undefined ? { name: dto.name } : {}),
    ...(dto.pseudonym !== undefined ? { pseudonym: dto.pseudonym } : {}),
    ...(dto.displayUsernamePublic !== undefined
      ? { displayUsernamePublic: dto.displayUsernamePublic }
      : {}),
    ...(dto.proxyWallet !== undefined ? { proxyWallet: dto.proxyWallet } : {}),
    ...(dto.profileImage !== undefined ? { profileImage: dto.profileImage } : {}),
    ...(dto.positions !== undefined
      ? { positions: dto.positions === null ? null : dto.positions.map(shapeCommentPositionDto) }
      : {}),
  } satisfies CommentProfileDto;
}

/**
 * 上游一行 → 我们的线格式（PRD R-B6）。**同时是 `reactions[]` 的唯一收口点**：去重成 `likeCount` 后
 * 那个体积炸弹就地丢掉。
 *
 * **导出它**（同 `shapeHotTopicDto` 的理由）：测试夹具要产出**逐字同形**的期望值，自己拼一份 = 下面那
 * 三道闸管不到它 ⇒ 新增字段时夹具静默漏发、而测试照样绿。
 *
 * 🔴 **不许写返回类型标注**（同 `shapeEventDto`）：标注一加，推断出的真实形状被抹平成声明形状，闸当场
 * 变空断言。`satisfies` 只守「不许多出」那半边。
 */
export function shapeCommentDto(dto: GammaCommentDto) {
  return {
    id: dto.id,
    createdAt: dto.createdAt,
    likeCount: dedupedLikeCount(dto.reactions),
    ...(dto.parentCommentID !== undefined ? { parentCommentID: dto.parentCommentID } : {}),
    ...(dto.body !== undefined ? { body: dto.body } : {}),
    ...(dto.media !== undefined
      ? { media: dto.media === null ? null : dto.media.map(shapeCommentMediaDto) }
      : {}),
    ...(dto.profile !== undefined
      ? { profile: dto.profile === null ? null : shapeCommentProfileDto(dto.profile) }
      : {}),
  } satisfies CommentDto;
}

/**
 * **刻意不上评论线格式**的上游字段——三道闸的显式豁免名单（默认仍是「声明了就必须映射」，未知新字段照样红）。
 *
 * - `reactions` / `reactionCount`：前者是体积炸弹（去重成 `likeCount` 后即弃），后者官网从不展示（D4）；
 * - `reportCount`：举报态不建模（票 06 D11），零消费方；
 * - `updatedAt`：评论不可编辑面，无消费方；
 * - `parentEntityType` / `parentEntityID`：调用方**自己就是按这两个值发的请求**，回给它是同义反复；
 * - `userAddress` / `replyAddress`：EOA 只服务于「看 TA 的全部评论」那个本轮不做的面（`CommentAuthor`
 *   只认 `proxyWallet`）。
 */
type CommentWireDroppedKeys =
  | "reactions"
  | "reactionCount"
  | "reportCount"
  | "updatedAt"
  | "parentEntityType"
  | "parentEntityID"
  | "userAddress"
  | "replyAddress";

/** 档案侧的豁免：`bio` 无消费方；`baseAddress` 同上（EOA 那条路本轮不做）。 */
type CommentProfileWireDroppedKeys = "bio" | "baseAddress";

/** 附件侧的豁免：giphy 的内部标识与类型标签，壳只渲一张图。 */
type CommentMediaWireDroppedKeys =
  "id" | "commentID" | "provider" | "providerMediaId" | "mediaType" | "createdAt";

/**
 * 🔒 **编译期闸：上游 DTO 声明的字段必须被对应的 shape 函数逐个处置**（同 `EventWireGate` / `MarketWireGate`）。
 * 加了字段却既没映射也没进豁免名单 → 报 `Type '"<新字段>"' does not satisfy the constraint 'never'`。
 *
 * 🔴 **漏裁方向没有任何红灯**（客户端只是少画东西），本仓已为同型坑付过代价（`seriesSlug` 从线格式诞生
 * 起就漏在外面）。**验它要 `tsc -b --force`**——增量缓存会幻报也会幻绿。
 * 嵌套三层各一道：只守顶层的话，`profile` / `media` 里新增的字段一样静默漏在外面。
 */
export type CommentWireGate = AssertNever<
  Exclude<keyof GammaCommentDto, keyof ReturnType<typeof shapeCommentDto> | CommentWireDroppedKeys>
>;
export type CommentProfileWireGate = AssertNever<
  Exclude<
    keyof GammaCommentProfileDto,
    keyof ReturnType<typeof shapeCommentProfileDto> | CommentProfileWireDroppedKeys
  >
>;
export type CommentMediaWireGate = AssertNever<
  Exclude<
    keyof GammaCommentMediaDto,
    keyof ReturnType<typeof shapeCommentMediaDto> | CommentMediaWireDroppedKeys
  >
>;
export type CommentPositionWireGate = AssertNever<
  Exclude<keyof GammaCommentPositionDto, keyof ReturnType<typeof shapeCommentPositionDto>>
>;

/**
 * 取一页评论。**一发上游**（无翻页聚合——上游无游标，只有 `limit`/`offset`）。
 *
 * 🔴 **上游非数组信封就抛**（禁 `?? []`，票 08 D14）：路由据此转 502。「空」与「错」必须可辨——
 * 上游对**不存在的实体**也回 `200 + []`，`?? []` 会把「上游挂了」也变成同一个形状，而壳把空数组渲成
 * 「还没有评论」这个完全正常的空态，还被 60s 边缘缓存扇给所有人。
 *
 * `get_positions=true` **恒开**（`All comments` 档同样要持仓徽章；与 `holders_only` 独立）。
 */
export async function fetchComments(params: FetchCommentsParams): Promise<CommentsResponse> {
  const { order, ascending } = UPSTREAM_SORT[params.sort];
  const body = await gammaClient
    .get("comments", {
      searchParams: toSearchParams({
        parent_entity_type: UPSTREAM_PARENT_TYPE[params.stream],
        parent_entity_id: params.id,
        limit: COMMENTS_PAGE_LIMIT,
        offset: params.offset,
        order,
        ascending,
        get_positions: true,
        ...(params.audience === "holders" ? { holders_only: true } : {}),
      }),
    })
    .json<unknown>();
  if (!Array.isArray(body)) {
    throw new Error("[fetchComments] gamma /comments response is not an array");
  }

  const comments = (body as readonly GammaCommentDto[]).map(shapeCommentDto);
  // 只数根：回复内联且不计入上游 `limit` ⇒ 拿 `comments.length` 判 `hasMore` 会恒真（长度恒 ≠ limit）。
  const rootCount = comments.filter((comment) => (comment.parentCommentID ?? null) === null).length;
  return { comments, rootCount, hasMore: rootCount === COMMENTS_PAGE_LIMIT };
}
