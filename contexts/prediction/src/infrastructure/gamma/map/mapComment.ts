/**
 * mapComment — 评论线格式 DTO → domain `PredictionComment` 的**防腐边界 mapper**（ACL）。
 *
 * 这里做三件边界活，下游永不再碰：
 * ① `positionSize`（**6 位小数的整数原始值**，data-api 六组交叉验证钉死）`÷1e6` 成份额——
 *    🔴 **全程 BigNumber**（金融算术硬规则，份额也算），`shiftedBy(-6)` 而非 `/ 1e6` 的浮点除；
 * ② `media` 数组 → 至多一个附件（上游是数组、无附件为 `null`；壳只渲一张图）；
 * ③ `profile` 的缺省归一（缺 `displayUsernamePublic` 按 **false** 处理——那一档的 `name` 是系统占位串，
 *    宁可回落到假名/地址，也别把占位串当用户名印出去）。
 *
 * React-free（infrastructure 层铁律）。
 */
import { safeBN } from "@sigla/shared-kernel";

import { PredictionComment, type CommentMedia } from "../../../domain/entities/PredictionComment";
import type { CommentDto, CommentMediaDto, CommentProfileDto } from "./commentDto";

/** `positionSize` 的小数位（文档未成文，findings/01 §7 实测钉死）。 */
const POSITION_SIZE_DECIMALS = 6;

export function mapComment(dto: CommentDto): PredictionComment {
  const profile: CommentProfileDto = dto.profile ?? {};

  return new PredictionComment({
    id: dto.id,
    parentCommentId: dto.parentCommentID ?? null,
    createdAtIso: dto.createdAt,
    body: dto.body ?? null,
    media: mapMedia(dto.media),
    // BFF 已按 proxyWallet 去重并钳过 ≥0（ADR-0088 D4）——这里原样收，不再算第二遍。
    likeCount: dto.likeCount,
    author: {
      proxyWallet: profile.proxyWallet ?? null,
      name: profile.name ?? null,
      pseudonym: profile.pseudonym ?? null,
      displayUsernamePublic: profile.displayUsernamePublic ?? false,
      avatarUrl: profile.profileImage ?? null,
    },
    positions: (profile.positions ?? []).map((position) => ({
      tokenId: position.tokenId,
      shares: safeBN(position.positionSize).shiftedBy(-POSITION_SIZE_DECIMALS),
    })),
  });
}

/** 取首个可用附件；无 `url` 的项当没有（壳失败时整块摘掉，这里也不留半个空壳）。 */
function mapMedia(media: readonly CommentMediaDto[] | null | undefined): CommentMedia | null {
  const first = (media ?? []).find((item) => item.url !== "");
  if (first === undefined) return null;
  return { url: first.url, altText: first.altText ?? null };
}
