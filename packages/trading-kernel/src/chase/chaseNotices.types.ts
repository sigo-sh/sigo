import type { ChaseMarket, ChaseSide } from "./chasePriceDecision";

export type ChaseId = `chase-${string}`;

export interface ChaseFillUpdate {
  readonly fillId: number | string;
  readonly size: string;
  readonly price: string;
  readonly isSnapshot: boolean;
}

export interface ChaseFailureNotice {
  readonly chaseId: ChaseId;
  readonly reason: string;
}

/** 腿被外部（非 Runner 自己）撤掉或改掉后会话自动终止的播报（SIGLA-1316）。 */
export interface ChaseTerminatedNotice {
  readonly chaseId: ChaseId;
}

export interface ChaseFillNotice<M extends ChaseMarket = ChaseMarket> {
  readonly chaseId: ChaseId;
  readonly market: M;
  readonly side: ChaseSide;
  readonly size: string;
  readonly price: string;
}
