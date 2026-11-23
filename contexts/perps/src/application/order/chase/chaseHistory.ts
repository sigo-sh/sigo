import BigNumber from "bignumber.js";

import { decodeChaseCloid } from "../../../domain/calculators/chaseCloid";
import type { Fill } from "../../../domain/entities/Fill";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { ChaseSession } from "./ChaseRunner";

interface Accumulator {
  readonly session: ChaseSession<PerpMarket>;
  readonly filledSize: BigNumber;
  readonly filledNotional: BigNumber;
  readonly createdAt: number;
  readonly endedAt: number;
  readonly fillIds: ReadonlySet<number>;
}

/** user fills 中只采信可解码 Chase cloid，并按 chaseId 聚合成刷新后历史。 */
export function rebuildChaseHistory(
  fills: ReadonlyArray<Fill>,
  marketForCoin: (coin: string) => PerpMarket | undefined,
): ReadonlyArray<ChaseSession<PerpMarket>> {
  const byChase = new Map<string, Accumulator>();
  for (const fill of fills) {
    if (!fill.cloid) continue;
    const metadata = decodeChaseCloid(fill.cloid, fill.timestamp);
    const market = marketForCoin(fill.coin);
    if (!metadata || !market) continue;
    const totalSize = new BigNumber(metadata.totalLots).shiftedBy(-market.szDecimals);
    const formattedTotalSize = market.formatSize(totalSize);
    const existing = byChase.get(metadata.chaseId);
    if (existing?.fillIds.has(fill.tid)) continue;
    if (
      existing &&
      (existing.session.market.coin !== fill.coin ||
        existing.session.side !== fill.side ||
        existing.session.totalSize !== formattedTotalSize ||
        existing.session.reduceOnly !== metadata.reduceOnly)
    ) {
      continue;
    }
    const filledSize = (existing?.filledSize ?? new BigNumber(0)).plus(fill.size);
    const filledNotional = (existing?.filledNotional ?? new BigNumber(0)).plus(fill.tradeValue);
    const createdAt = metadata.startedAt;
    const endedAt = Math.max(existing?.endedAt ?? fill.timestamp, fill.timestamp);
    const remainingSize = BigNumber.maximum(totalSize.minus(filledSize), 0);
    const fillIds = new Set(existing?.fillIds ?? []);
    fillIds.add(fill.tid);
    byChase.set(metadata.chaseId, {
      filledSize,
      filledNotional,
      createdAt,
      endedAt,
      fillIds,
      session: {
        chaseId: metadata.chaseId,
        market,
        side: fill.side,
        totalSize: formattedTotalSize,
        remainingSize: remainingSize.isZero() ? "0" : market.formatSize(remainingSize),
        filledNotional: filledNotional.toFixed(),
        reduceOnly: metadata.reduceOnly,
        boundaryPrice: null,
        currentLeg: null,
        createdAt,
        ...(remainingSize.isZero() ? { endedAt } : {}),
        status: remainingSize.isZero() ? "completed" : "stopped",
      },
    });
  }
  return [...byChase.values()]
    .map(({ session }) => session)
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** 内存会话覆盖同 chaseId 的重建历史，避免运行期 fills 重复显示。 */
export function mergeChaseSessions(
  runtime: ReadonlyArray<ChaseSession<PerpMarket>>,
  rebuilt: ReadonlyArray<ChaseSession<PerpMarket>>,
): ReadonlyArray<ChaseSession<PerpMarket>> {
  const merged = new Map(rebuilt.map((session) => [session.chaseId, session]));
  for (const session of runtime) merged.set(session.chaseId, session);
  return [...merged.values()].sort((a, b) => b.createdAt - a.createdAt);
}
