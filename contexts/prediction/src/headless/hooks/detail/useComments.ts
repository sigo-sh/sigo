/**
 * useComments — 详情页评论流的取数 + 实时合并（ADR-0088 D6/D7 · PRD R-D1~R-D8 / R1）。
 *
 * `useInfiniteQuery`（先例 `usePredictionActivity`）打自家 BFF，`CommentTransport` 的增量帧走**hook 内
 * 前置缓冲区**，渲染时按 `id` 合并去重。
 *
 * 🔴 **WS 帧一个字节都不写进 React Query cache**：往 page 0 插会让后续 `offset` 整体位移，而上游
 * **无游标**（6 个猜测参数全被静默吞）⇒ 自制出重复与漏项。这是「前置缓冲区」的全部理由。
 *
 * 🔴 **`newest` + `all` 档才顶插**；其余档只计数，出 `pendingCount` + `applyPending()`，而
 * **`applyPending()` 在那些档 = 整流重取回第 1 页**（PRD R1），不是把缓冲区插进当前列表——
 * 新评论在 `most-liked` / `holders` 上的**正确位次只有服务端知道**（0 赞的新评论会被插到 Most liked 首位）。
 *
 * 🔴 **漏项不可修**（R-D7）：翻页期间上游插入新评论必然挤掉边界项。按 id 去重消掉的是**重复**，
 * **消不掉漏项**——别装作解决了。
 */
import { useEffect, useState } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";

import { usePlatformRuntime } from "@sigla/runtime-registry";

import {
  groupCommentThreads,
  type CommentThread,
} from "../../../domain/calculators/market/commentThreads";
import type { PredictionComment } from "../../../domain/entities/PredictionComment";
import type { CommentAudience, CommentSort } from "../../../domain/value-objects/commentQuery";
import type { CommentStreamRef } from "../../../domain/value-objects/commentStream";
import { fetchCommentsApi, type CommentPage } from "../../../infrastructure/api/fetchCommentsApi";
import { mapComment } from "../../../infrastructure/gamma/map/mapComment";
import type { CommentFrame } from "../../../infrastructure/realtime/commentFrame";
import { usePredictionRuntime } from "../../runtime/predictionRuntimeSlot";

/**
 * 轮询降级间隔（ADR-0088 D6）：WS 是**文档未成文**端点，随时可断且**掉线不报错** ⇒ 恒轮询兜底。
 *
 * 🔴 **不接 transport 的健康信号**：接它要给 transport 加状态出口 + 这里加分支，换来的只是每 2 分钟
 * 省一发**必然命中 BFF 那 60s 边缘缓存**的请求。
 */
export const COMMENTS_POLL_INTERVAL_MS = 120_000;

export interface UseCommentsInput {
  /** 评论流归属（`commentStreamOf` 的产物）；`null` = 尚未拿到 event ⇒ **一个请求都不发**。 */
  readonly stream: CommentStreamRef | null;
  readonly sort: CommentSort;
  readonly audience: CommentAudience;
}

export interface UseCommentsResult {
  /** 已取到的全部评论折成的回复串（折树在 domain，**壳里不许裸算**）。 */
  readonly threads: readonly CommentThread[];
  readonly isLoading: boolean;
  readonly isError: boolean;
  /**
   * 换档期间手上这份是**上一档的陈旧列表**（壳据此挂 `stalePanelClass` dim，R-E5：保留 + dim、
   * **不掐交互**）。⚠️ 与 React Query 自己的 `isStale`（= 数据过了 `staleTime`）**不是一回事**，
   * 故不叫那个名字。
   */
  readonly isStalePanel: boolean;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly fetchNextPage: () => void;
  /** 失败态 `Retry` 的真控件（R-E12）。 */
  readonly refetch: () => void;
  /**
   * 「{n} new comments」细条的条数；顶插档恒 0（已经在列表里了）。
   * ⚠️ **回复也算一条新评论**——它在重取后可能仍不可见（父根不在第 1 页时 `groupCommentThreads` 丢它）。
   * 不为此特判：数的是「这条流上新增了几条」，而「哪些能渲」取决于翻到第几页，两者本就不是一回事。
   */
  readonly pendingCount: number;
  /** 🔴 非顶插档下 = **整流重取回第 1 页**（不是把缓冲区插进当前列表）。 */
  readonly applyPending: () => void;
}

/**
 * 前置缓冲区：WS 收到的新评论 + 已删 id。
 *
 * `key` 是它的身份（流 + 排序 + 受众）——换档 = offset 归零的整流重取（R-E5）⇒ 缓冲区跟着清空，
 * 新那一页就是真相。**渲染期按 key 比对重置**（React 官方的「props 变了调整 state」形态），
 * 不用 effect 同步（那是 setState-in-effect 反模式，还会多渲一帧）。
 */
interface CommentBuffer {
  readonly key: string;
  /** 最新的在前（顶插档直接按这个顺序插到列表头）。 */
  readonly created: readonly PredictionComment[];
  readonly removedIds: ReadonlySet<string>;
}

const emptyBuffer = (key: string): CommentBuffer => ({
  key,
  created: [],
  removedIds: new Set(),
});

/**
 * 🔴 **删除与新增刻意不对称**：新增在非顶插档只计数（位次只有服务端知道），**删除一律立刻生效**——
 * 一条被删的评论没有「正确位次」问题，继续挂在屏上才是错的。
 */
function applyFrame(buffer: CommentBuffer, frame: CommentFrame): CommentBuffer {
  if (frame.kind === "removed") {
    const removedIds = new Set(buffer.removedIds);
    removedIds.add(frame.id);
    return {
      ...buffer,
      created: buffer.created.filter((comment) => comment.id !== frame.id),
      removedIds,
    };
  }
  // 同一条重复推送（重连后上游补发）→ 首现胜，不动。
  if (buffer.created.some((comment) => comment.id === frame.comment.id)) return buffer;
  return { ...buffer, created: [mapComment(frame.comment), ...buffer.created] };
}

/** 顶插只在 `newest` + `all` 成立——其余档客户端插进去必然插错位（票 08 D9）。 */
function insertsAtTop(sort: CommentSort, audience: CommentAudience): boolean {
  return sort === "newest" && audience === "all";
}

/** 按 `id` 合并去重——**首现胜**（R-D7）：缓冲区那份在前，服务端后到的同一条不再覆盖它。 */
function dedupeById(comments: readonly PredictionComment[]): PredictionComment[] {
  const seen = new Set<string>();
  const merged: PredictionComment[] = [];
  for (const comment of comments) {
    if (seen.has(comment.id)) continue;
    seen.add(comment.id);
    merged.push(comment);
  }
  return merged;
}

export function useComments(input: UseCommentsInput): UseCommentsResult {
  const { stream, sort, audience } = input;
  const transport = usePredictionRuntime().commentTransport;
  const { api } = usePlatformRuntime();
  const queryClient = useQueryClient();

  const streamKind = stream?.kind ?? null;
  const streamId = stream?.id ?? null;
  const queryKey = ["prediction", "comments", streamKind, streamId, sort, audience] as const;

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- api 是平台运行时注入的页面常量（API origin 页面生命周期内不变），不参与缓存身份
  const query = useInfiniteQuery({
    queryKey,
    // 取数只读 queryKey 里那四个值（`@tanstack/query/exhaustive-deps` 的口径）——`stream` 对象本身
    // 每次渲染都是新引用，进 key 只会让缓存按引用碎掉。
    queryFn: ({ pageParam, signal }) =>
      fetchCommentsApi(
        api,
        { stream: { kind: streamKind!, id: streamId! }, sort, audience, offset: pageParam },
        signal,
      ),
    initialPageParam: 0,
    // 🔴 位移量是**根**条数的累计（回复内联不计入上游 `limit`/`offset`）——拿拍平后的长度会整段跳过评论。
    getNextPageParam: (lastPage: CommentPage, allPages: CommentPage[]) =>
      lastPage.hasMore ? allPages.reduce((sum, page) => sum + page.rootCount, 0) : undefined,
    enabled: stream !== null,
    // 与端点的边缘 TTL（`COMMENTS_CACHE_SECONDS = 60`）对齐：更密的重取必然拿到同一份副本。
    staleTime: 60_000,
    refetchInterval: COMMENTS_POLL_INTERVAL_MS,
    // 换档保留上一档的列表（R-E5：陈旧 + dim，不闪骨架、不掐交互）。
    placeholderData: keepPreviousData,
    select: (data) => data.pages,
  });

  const bufferKey = `${streamKind}:${streamId}:${sort}:${audience}`;
  const [buffer, setBuffer] = useState<CommentBuffer>(() => emptyBuffer(bufferKey));
  if (buffer.key !== bufferKey) setBuffer(emptyBuffer(bufferKey));
  const active = buffer.key === bufferKey ? buffer : emptyBuffer(bufferKey);

  // 订阅只认**流**（不认排序/受众）⇒ updown 切窗与换档都不重订（R-A5：同一 series parent，零 churn）。
  useEffect(() => {
    if (streamKind === null || streamId === null) return;
    return transport.subscribe({ kind: streamKind, id: streamId }, (frame) => {
      setBuffer((prev) => applyFrame(prev, frame));
    });
  }, [transport, streamKind, streamId]);

  const serverComments = (query.data ?? []).flatMap((page) => page.comments);
  const serverIds = new Set(serverComments.map((comment) => comment.id));
  const topInserts = insertsAtTop(sort, audience) ? active.created : [];
  const merged = dedupeById([...topInserts, ...serverComments]).filter(
    (comment) => !active.removedIds.has(comment.id),
  );

  return {
    threads: groupCommentThreads(merged),
    isLoading: query.isLoading,
    isError: query.isError,
    isStalePanel: query.isPlaceholderData,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    fetchNextPage: () => void query.fetchNextPage(),
    refetch: () => void query.refetch(),
    // 顶插档恒 0：那些评论已经在列表里，再挂一条「N 条新评论」是骗人的。
    pendingCount: insertsAtTop(sort, audience)
      ? 0
      : active.created.filter((comment) => !serverIds.has(comment.id)).length,
    applyPending: () => {
      // 🔴 **整流重取回第 1 页**：先把已加载的页裁到只剩第一页（保留内容 ⇒ 不闪骨架），再重取。
      // 把缓冲区插进当前列表是错的——`most-liked` / `holders` 上的正确位次只有服务端知道。
      queryClient.setQueryData(queryKey, (data: InfiniteData<CommentPage, number> | undefined) =>
        data === undefined
          ? data
          : { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) },
      );
      // 🔴 **重取成功才清缓冲区**：抢先清掉的话，重取失败时那 n 条既没进列表、细条也没了
      //（用户点了一下，唯一的效果是新评论凭空消失，且要等 120s 轮询才回来）。
      void query.refetch().then((result) => {
        if (!result.isError) setBuffer(emptyBuffer(bufferKey));
      });
    },
  };
}
