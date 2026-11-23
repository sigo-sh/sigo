import type { ChaseBoundaryResult } from "./chaseBoundary";
import type { ChaseMarket, ChaseSide } from "./chasePriceDecision";

export interface ChaseOrderVars<M extends ChaseMarket = ChaseMarket> {
  readonly kind: "chase";
  readonly market: M;
  readonly side: ChaseSide;
  readonly size: string;
  readonly reduceOnly: boolean;
  readonly boundaryPrice: string | null;
}

export type ChaseStartBlocker =
  "chaseActiveLimit" | "chaseDuplicateSide" | "chaseDistanceExceeded" | "invalidChaseDistance";

export interface AssessChaseStartInput<M extends ChaseMarket = ChaseMarket> {
  readonly market: M;
  readonly side: ChaseSide;
  readonly size: string;
  readonly reduceOnly: boolean;
  readonly boundary: ChaseBoundaryResult;
  readonly activeCount: number;
  readonly hasActiveFor: (marketKey: string, side: ChaseSide) => boolean;
}

export interface ChaseStartAssessment<M extends ChaseMarket = ChaseMarket> {
  readonly blockers: ReadonlyArray<ChaseStartBlocker>;
  readonly vars: ChaseOrderVars<M> | null;
}

interface ActiveChaseSession {
  readonly status: "active" | "completed" | "stopped";
  readonly side: ChaseSide;
  readonly market: Pick<ChaseMarket, "chaseKey" | "marketType">;
}

export function countActiveChaseSessions(sessions: ReadonlyArray<ActiveChaseSession>): number {
  return sessions.reduce((count, session) => count + (session.status === "active" ? 1 : 0), 0);
}

export function hasActiveChaseSession(
  sessions: ReadonlyArray<ActiveChaseSession>,
  market: Pick<ChaseMarket, "chaseKey" | "marketType">,
  side: ChaseSide,
): boolean {
  return sessions.some(
    (session) =>
      session.status === "active" &&
      session.market.marketType === market.marketType &&
      session.market.chaseKey === market.chaseKey &&
      session.side === side,
  );
}

/**
 * 同时活跃的追价会话上限——**perps 与 spot 全局合计**。
 * 官方原话：*"Chase orders run in the browser tab where they are created, and up to 5 can be
 * active at once"*（<https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types>）。
 * 守卫与展示（下单票据的「N of 5」）读同一个常数，壳里不再抄字面量。
 */
export const CHASE_ACTIVE_LIMIT = 5;

/** Chase 各入口共用的会话守卫与 intent 坍缩。 */
export function assessChaseStart<M extends ChaseMarket>(
  input: AssessChaseStartInput<M>,
): ChaseStartAssessment<M> {
  const blockers: ChaseStartBlocker[] = [];
  if (input.activeCount >= CHASE_ACTIVE_LIMIT) blockers.push("chaseActiveLimit");
  if (input.hasActiveFor(input.market.chaseKey, input.side)) blockers.push("chaseDuplicateSide");
  if (!input.boundary.valid) blockers.push("invalidChaseDistance");
  if (input.boundary.distanceExceeded) blockers.push("chaseDistanceExceeded");
  return {
    blockers,
    vars:
      blockers.length > 0
        ? null
        : {
            kind: "chase",
            market: input.market,
            side: input.side,
            size: input.size,
            reduceOnly: input.reduceOnly,
            boundaryPrice: input.boundary.boundaryPrice,
          },
  };
}
