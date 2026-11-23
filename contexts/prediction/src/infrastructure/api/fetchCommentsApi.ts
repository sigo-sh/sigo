/**
 * fetchCommentsApi — 客户端**打自家 BFF** `/api/prediction/v1/comments`（ADR-0088 D3；非直连 gamma）。
 *
 * 与 `infrastructure/gamma/fetchComments`（服务端取数 + 去重赞数 + 裁线格式）对偶：那个打上游、
 * 这个打我方端点 + 把线格式经 `mapComment` 复原成领域 `PredictionComment`。ky 实例复用同目录的
 * `fetchFacetSurfaceApi`（timeout/retry 纪律只该有一份）。
 *
 * **只认四个参**（端点不认 `limit`——页大小是产品常量，ADR-0088 D7）。四个都过端点的白名单，
 * 拼错拿到的是 400 而不是一份排法不同的列表。
 */
import type { ApiConfig } from "@sigla/shared-kernel";

import type { PredictionComment } from "../../domain/entities/PredictionComment";
import type { CommentAudience, CommentSort } from "../../domain/value-objects/commentQuery";
import type { CommentStreamRef } from "../../domain/value-objects/commentStream";
import { mapComment } from "../gamma/map/mapComment";
import { predictionClient } from "./predictionContractClient";

export interface FetchCommentsApiParams {
  readonly stream: CommentStreamRef;
  readonly sort: CommentSort;
  readonly audience: CommentAudience;
  readonly offset: number;
}

/** 一页评论的领域态。**扁平**（根与回复混在一起）——折成 `CommentThread` 是壳侧 domain 的活。 */
export interface CommentPage {
  readonly comments: readonly PredictionComment[];
  /**
   * 本页**根**评论条数。
   * 🔴 **翻页的位移量是它、不是 `comments.length`**：上游 `limit`/`offset` 都以根为单位、回复内联
   * 不计入 ⇒ 拿数组长度当 offset 会整段跳过评论（而列表看起来只是「少了几条」，没有红灯）。
   */
  readonly rootCount: number;
  readonly hasMore: boolean;
}

export async function fetchCommentsApi(
  api: ApiConfig,
  params: FetchCommentsApiParams,
  signal?: AbortSignal,
): Promise<CommentPage> {
  // 计数 / 评论端点刻意不带 locale（评论是用户原文，缓存键不能按语言切碎）。
  const body = await predictionClient(api).predictionComments(
    {
      stream: params.stream.kind,
      id: params.stream.id,
      sort: params.sort,
      audience: params.audience,
      offset: String(params.offset),
    },
    signal ? { signal } : {},
  );
  return {
    comments: body.comments.map(mapComment),
    rootCount: body.rootCount,
    hasMore: body.hasMore,
  };
}
