/**
 * OutcomeOrderSession — Outcome context 唯一的真聚合（ADR-0009）。
 *
 * 镜像 spot `SpotOrderSession`：「用户提交下单」到「HL 经 WS 确认」之间的乐观本地状态一致性边界：
 * cloid 索引 + in-flight 乐观态 + 断线 reconcile。纯 domain，无 React、无 SDK runtime 引用。
 * nonce 单调不归 session——由注入的 TradingSigner 保证。
 */
import type { Cloid, CloidGenerator } from "@sigla/shared-kernel";

export type OrderStatus = "pending" | "open" | "accepted" | "filled" | "rejected" | "unknown";

export interface InFlightOrder {
  readonly cloid: Cloid;
  readonly coin: string;
  readonly status: OrderStatus;
  readonly oid?: number;
}

export interface OrderIntent {
  readonly cloid: Cloid;
}

export interface OutcomeOrderSessionDeps {
  readonly cloidGen: CloidGenerator;
}

export class OutcomeOrderSession {
  private readonly cloidGen: CloidGenerator;
  private readonly orders = new Map<Cloid, InFlightOrder>();

  constructor(deps: OutcomeOrderSessionDeps) {
    this.cloidGen = deps.cloidGen;
  }

  register(coin: string): OrderIntent {
    const cloid = this.cloidGen.next();
    if (this.orders.has(cloid)) {
      throw new Error(`OutcomeOrderSession: cloid collision ${cloid}`);
    }
    this.orders.set(cloid, { cloid, coin, status: "pending" });
    return { cloid };
  }

  confirmOpen(cloid: Cloid, oid: number): void {
    this.transition(cloid, "open", oid);
  }

  markFilled(cloid: Cloid): void {
    this.transition(cloid, "filled");
  }

  markAccepted(cloid: Cloid): void {
    this.transition(cloid, "accepted");
  }

  markRejected(cloid: Cloid): void {
    this.transition(cloid, "rejected");
  }

  /** 传输态不明（可能已上链）：不判拒，等 cloid 权威查询收敛。 */
  markUnknown(cloid: Cloid): void {
    this.transition(cloid, "unknown");
  }

  get(cloid: Cloid): InFlightOrder | undefined {
    return this.orders.get(cloid);
  }

  inFlight(): ReadonlyArray<InFlightOrder> {
    return [...this.orders.values()].filter((o) => o.status === "pending" || o.status === "open");
  }

  /**
   * 以服务端 openOrders 快照为权威，移除本地已 ack（open）但不在快照里的单。
   * 只清 open，不清 pending（防提交竞态误删）。终态记录不动。
   */
  reconcile(serverOpenCloids: ReadonlySet<Cloid>): void {
    for (const [cloid, o] of this.orders) {
      if (o.status === "open" && !serverOpenCloids.has(cloid)) {
        this.orders.delete(cloid);
      }
    }
  }

  private transition(cloid: Cloid, status: OrderStatus, oid?: number): void {
    const cur = this.orders.get(cloid);
    if (!cur) return;
    this.orders.set(cloid, { ...cur, status, ...(oid !== undefined ? { oid } : {}) });
  }
}
