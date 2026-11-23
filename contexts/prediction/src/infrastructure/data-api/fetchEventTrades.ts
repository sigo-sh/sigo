/**
 * fetchEventTrades — 当前 event 的 REST all-participant Activity 分页（ADR-0090 / #71/#72）。
 *
 * 浏览器直连公开 Data API，不经登录或第一方 server。`takerOnly=false` 是语义的一部分：默认 true 会把
 * 普通 event 同一 transaction 的两条参与者记录缩成一条。分页 offset 按服务端原始行数推进；页边界
 * 落在 transaction group 中间时补全整组，对账目标滑出 leading page 时继续扫描其完整 REST group。
 */
import type { PredictionEventTrade } from "../../domain/entities/PredictionEventTrade";
import { dataApiClient } from "./dataApiClient";
import type { DataApiEventTradeDto } from "./dataApiDto";
import { mapEventTrades } from "./mapEventTrade";

export const EVENT_TRADE_PAGE_LIMIT = 10;
/** 隐藏对账只看有限 leading window，避免 eventual indexing 时周期性扫完整历史。 */
export const EVENT_TRADE_RECONCILE_SCAN_LIMIT = 1_000;
export const EVENT_TRADE_RECONCILE_MAX_PAGES = 2;

export interface FetchEventTradesOptions {
  /** Gamma event id；滚动系列每个窗口都有自己的 event id。 */
  readonly eventId: string;
  readonly offset?: number;
  /** 已由 RTDS 观测、但尚未在当前 snapshot 找到的 transaction。 */
  readonly reconcileTransactionHashes?: readonly string[];
  /** 断线恢复 overlap；扫描时保留 leading edge 到该完整 transaction group 的所有 REST 行。 */
  readonly leadingOverlapTransactionHash?: string;
  readonly signal?: AbortSignal;
}

export interface EventTradePage {
  readonly trades: readonly PredictionEventTrade[];
  /** 当前 offset 的服务端原始行数；分页到底判据不能用 ACL 过滤或跨页补组后的长度。 */
  readonly rawCount: number;
  /** 本次 leading-page 扫描实际命中的对账 transaction；恢复状态机据此证明 overlap。 */
  readonly resolvedReconcileTransactionHashes: readonly string[];
}

function normalizedTransactionHash(dto: DataApiEventTradeDto | undefined): string | null {
  const hash = dto?.transactionHash?.trim() ?? "";
  return /^0x[a-fA-F0-9]{64}$/.test(hash) ? hash.toLowerCase() : null;
}

async function fetchEventTradePage(
  eventId: string,
  offset: number,
  limit: number,
  signal: AbortSignal | undefined,
): Promise<readonly DataApiEventTradeDto[]> {
  return dataApiClient
    .get("trades", {
      searchParams: {
        eventId,
        takerOnly: false,
        limit,
        offset,
      },
      ...(signal ? { signal } : {}),
    })
    .json<readonly DataApiEventTradeDto[]>();
}

export async function fetchEventTrades(options: FetchEventTradesOptions): Promise<EventTradePage> {
  const { eventId, offset = 0, signal } = options;
  const targetHashes = new Set(
    (options.reconcileTransactionHashes ?? [])
      .map((hash) => hash.trim().toLowerCase())
      .filter((hash) => /^0x[a-f0-9]{64}$/.test(hash)),
  );
  const unresolvedTargets = new Set(targetHashes);
  const leadingOverlapHash = options.leadingOverlapTransactionHash?.trim().toLowerCase() ?? null;
  const firstPage = await fetchEventTradePage(eventId, offset, EVENT_TRADE_PAGE_LIMIT, signal);
  const rawCount = firstPage.length;
  for (const dto of firstPage) {
    const hash = normalizedTransactionHash(dto);
    if (hash !== null) unresolvedTargets.delete(hash);
  }
  const resolvedHashes = () =>
    [...targetHashes].filter((hash) => !unresolvedTargets.has(hash)).sort();
  if (rawCount < EVENT_TRADE_PAGE_LIMIT) {
    return {
      trades: mapEventTrades(firstPage),
      rawCount,
      resolvedReconcileTransactionHashes: resolvedHashes(),
    };
  }

  const boundaryHash = normalizedTransactionHash(firstPage.at(-1));
  if (boundaryHash === null && unresolvedTargets.size === 0) {
    return {
      trades: mapEventTrades(firstPage),
      rawCount,
      resolvedReconcileTransactionHashes: resolvedHashes(),
    };
  }

  const completeDtos = [...firstPage];
  let hasReachedLeadingOverlap =
    leadingOverlapHash !== null &&
    firstPage.some((dto) => normalizedTransactionHash(dto) === leadingOverlapHash);
  let incompleteCappedTransactionHash: string | null = null;

  let nextOffset = offset + EVENT_TRADE_PAGE_LIMIT;
  for (let pageIndex = 0; pageIndex < EVENT_TRADE_RECONCILE_MAX_PAGES; pageIndex += 1) {
    const page = await fetchEventTradePage(
      eventId,
      nextOffset,
      EVENT_TRADE_RECONCILE_SCAN_LIMIT,
      signal,
    );
    for (const dto of page) {
      const hash = normalizedTransactionHash(dto);
      const isWithinLeadingGap =
        leadingOverlapHash !== null && (!hasReachedLeadingOverlap || hash === leadingOverlapHash);
      if (
        isWithinLeadingGap ||
        (hash !== null && (hash === boundaryHash || targetHashes.has(hash)))
      ) {
        completeDtos.push(dto);
      }
      if (hash === leadingOverlapHash) hasReachedLeadingOverlap = true;
      if (hash !== null) unresolvedTargets.delete(hash);
    }

    const tailHash = normalizedTransactionHash(page.at(-1));
    const pageIsFull = page.length === EVENT_TRADE_RECONCILE_SCAN_LIMIT;
    const tailGroupNeedsCompletion =
      pageIsFull &&
      tailHash !== null &&
      (tailHash === boundaryHash ||
        targetHashes.has(tailHash) ||
        tailHash === leadingOverlapHash ||
        (leadingOverlapHash !== null && !hasReachedLeadingOverlap));
    if (pageIndex === EVENT_TRADE_RECONCILE_MAX_PAGES - 1 && tailGroupNeedsCompletion) {
      incompleteCappedTransactionHash = tailHash;
    }
    if (!pageIsFull || (unresolvedTargets.size === 0 && !tailGroupNeedsCompletion)) {
      break;
    }
    nextOffset += EVENT_TRADE_RECONCILE_SCAN_LIMIT;
  }

  return {
    trades: mapEventTrades(
      incompleteCappedTransactionHash === null
        ? completeDtos
        : completeDtos.filter(
            (dto) => normalizedTransactionHash(dto) !== incompleteCappedTransactionHash,
          ),
    ),
    rawCount,
    resolvedReconcileTransactionHashes: resolvedHashes(),
  };
}
