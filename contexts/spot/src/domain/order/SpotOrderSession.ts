/**
 * SpotOrderSession — Spot context 唯一的真聚合（ADR-0009）。
 *
 * 「用户提交下单」到「HL 经 WS 确认」之间的乐观本地状态一致性边界：
 * cloid 索引 + in-flight 乐观态 + 断线 reconcile。
 * 纯 domain，无 React、无 SDK runtime 引用。nonce 单调不归 session——由注入的 TradingSigner 保证。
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

export interface SpotOrderSessionDeps {
  readonly cloidGen: CloidGenerator;
}

export class SpotOrderSession {
  private readonly cloidGen: CloidGenerator;
  private readonly orders = new Map<Cloid, InFlightOrder>();

  constructor(deps: SpotOrderSessionDeps) {
    this.cloidGen = deps.cloidGen;
  }

  register(coin: string, requestedCloid?: Cloid): OrderIntent {
    const cloid = requestedCloid ?? this.cloidGen.next();
    if (this.orders.has(cloid)) {
      throw new Error(`SpotOrderSession: cloid collision ${cloid}`);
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

  markUnknown(cloid: Cloid): void {
    this.transition(cloid, "unknown");
  }

  get(cloid: Cloid): InFlightOrder | undefined {
    return this.orders.get(cloid);
  }

  inFlight(): ReadonlyArray<InFlightOrder> {
    return [...this.orders.values()].filter(
      (order) =>
        order.status === "pending" || order.status === "open" || order.status === "unknown",
    );
  }

  /**
   * 以服务端 openOrders 快照为权威：unknown cloid 出现在快照时收敛为 open；
   * 已 ack（open）但不在快照里的单移除。pending 不清（防提交竞态误删），
   * unknown 缺席也不清（仍可能已成交/拒绝，须由 Order History 最终判定）。
   */
  reconcile(serverOpenCloids: ReadonlySet<Cloid>): void {
    for (const [cloid, o] of this.orders) {
      if (o.status === "unknown" && serverOpenCloids.has(cloid)) {
        this.transition(cloid, "open");
        continue;
      }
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
