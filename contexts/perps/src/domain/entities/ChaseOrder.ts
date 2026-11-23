import BigNumber from "bignumber.js";

export interface ChaseOrderFields {
  readonly totalSize: string;
  readonly remainingSize: string;
  readonly filledNotional: string;
  readonly side: "buy" | "sell";
  readonly status: "active" | "completed" | "stopped";
  readonly createdAt?: number;
  readonly endedAt?: number;
}

/** Chase 会话的只读金融投影。 */
export class ChaseOrder {
  readonly totalSize: BigNumber;
  readonly remainingSize: BigNumber;
  readonly filledNotional: BigNumber;
  readonly side: "buy" | "sell";
  readonly status: "active" | "completed" | "stopped";
  readonly createdAt: number | undefined;
  readonly endedAt: number | undefined;

  constructor(fields: ChaseOrderFields) {
    this.totalSize = new BigNumber(fields.totalSize);
    this.remainingSize = new BigNumber(fields.remainingSize);
    this.filledNotional = new BigNumber(fields.filledNotional);
    this.side = fields.side;
    this.status = fields.status;
    this.createdAt = fields.createdAt;
    this.endedAt = fields.endedAt;
  }

  get filledSize(): BigNumber {
    return this.totalSize.minus(this.remainingSize);
  }

  get averageFillPrice(): BigNumber | null {
    return this.filledSize.gt(0) ? this.filledNotional.div(this.filledSize) : null;
  }

  get completionPercent(): BigNumber {
    return this.filledSize.div(this.totalSize).times(100);
  }

  get totalRuntimeMs(): number | null {
    if (this.createdAt === undefined || this.endedAt === undefined) return null;
    return this.endedAt - this.createdAt;
  }

  get isBuy(): boolean {
    return this.side === "buy";
  }

  get isActive(): boolean {
    return this.status === "active";
  }

  get isCompleted(): boolean {
    return this.status === "completed";
  }
}

export function countActiveChaseOrders(sessions: ReadonlyArray<ChaseOrderFields>): number {
  return sessions.reduce((count, session) => count + (session.status === "active" ? 1 : 0), 0);
}

export function hasActiveChaseOrder(
  sessions: ReadonlyArray<ChaseOrderFields & { readonly market: { readonly coin: string } }>,
  coin: string,
  side: "buy" | "sell",
): boolean {
  return sessions.some(
    (session) =>
      session.status === "active" && session.market.coin === coin && session.side === side,
  );
}
