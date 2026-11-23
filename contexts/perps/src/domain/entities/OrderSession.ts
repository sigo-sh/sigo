/**
 * OrderSession — Perps context 唯一的真聚合（ADR-0009）。
 *
 * 「用户提交下单」到「HL 经 WS 确认」之间的乐观本地状态一致性边界：
 * cloid 索引 + in-flight 乐观态 + 断线 reconcile。这是前端**真正拥有不变量**的唯一地方。
 * 纯 domain，无 React、无 SDK runtime 引用。
 *
 * 注（D-005，建 tracer 修正）：**nonce 单调不归 OrderSession**——nktkas `ExchangeClient`
 * 在签名时经 `nonceManager` 回调自拉 nonce，单调源唯一归 Account context。OrderSession 只管 cloid。
 */
import type { Cloid, CloidGenerator } from "@sigla/shared-kernel";

export type OrderStatus = "pending" | "unknown" | "open" | "accepted" | "filled" | "rejected";

export interface InFlightOrder {
  readonly cloid: Cloid;
  readonly coin: string;
  readonly status: OrderStatus;
  /** 服务端分配的 order id，confirmOpen 后回填（accepted 触发单态无 oid）。 */
  readonly oid?: number;
}

/** register 返回的提交意图（喂给 ExchangeRepository）。 */
export interface OrderIntent {
  readonly cloid: Cloid;
}

export interface OrderSessionDeps {
  readonly cloidGen: CloidGenerator;
}

export class OrderSession {
  private readonly cloidGen: CloidGenerator;
  private readonly orders = new Map<Cloid, InFlightOrder>();

  constructor(deps: OrderSessionDeps) {
    this.cloidGen = deps.cloidGen;
  }

  /**
   * 登记一笔新单的乐观态：分配 cloid，置 pending，返回提交意图。
   * 不变量：cloid 必须唯一（碰撞抛错，绝不静默覆盖一笔 in-flight 单）。
   */
  register(coin: string, requestedCloid?: Cloid): OrderIntent {
    const cloid = requestedCloid ?? this.cloidGen.next();
    if (this.orders.has(cloid)) {
      throw new Error(`OrderSession: cloid collision ${cloid}`);
    }
    this.orders.set(cloid, { cloid, coin, status: "pending" });
    return { cloid };
  }

  /** 服务端 ack / WS open：pending → open，回填 oid。 */
  confirmOpen(cloid: Cloid, oid: number): void {
    this.transition(cloid, "open", oid);
  }

  /** WS fill：→ filled。 */
  markFilled(cloid: Cloid): void {
    this.transition(cloid, "filled");
  }

  /**
   * 触发单（TP/SL）提交被服务端接受：HL 下单响应回字符串状态（"waitingForTrigger" 等，
   * 无 oid）→ accepted 终态，退出乐观跟踪，后续显示交由 openOrders 快照（含触发单）权威。
   */
  markAccepted(cloid: Cloid): void {
    this.transition(cloid, "accepted");
  }

  /** placement 已发出但未取得权威结果：保留原 cloid，禁止盲目重提。 */
  markUnknown(cloid: Cloid): void {
    this.transition(cloid, "unknown");
  }

  /** reject：→ rejected（保留记录供 UI 反馈，不直接删）。 */
  markRejected(cloid: Cloid): void {
    this.transition(cloid, "rejected");
  }

  get(cloid: Cloid): InFlightOrder | undefined {
    return this.orders.get(cloid);
  }

  /** 当前仍 in-flight（pending / unknown / open）的单。 */
  inFlight(): ReadonlyArray<InFlightOrder> {
    return [...this.orders.values()].filter(
      (o) => o.status === "pending" || o.status === "unknown" || o.status === "open",
    );
  }

  /**
   * 对账 reconcile：以服务端 openOrders 快照的 cloid 集合为权威，把本地标 `open`
   * （已 ack）但不在快照里的单视为已终结并移除（断线期间成交或撤销）。
   *
   * **只清 `open`、不清 `pending/unknown`**：快照只对服务端 ack 过的单有权威性——register 到
   * HTTP 响应之间的窗口里，新单必然不在快照中，清 pending 会误删合法 in-flight 单。
   * pending/unknown 的终结归提交路径所有（直接 ack 或按原 cloid 恢复）。
   * 每帧快照触发幂等安全。终态（filled/rejected）记录不动。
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
    if (!cur) return; // 未知 cloid（可能已 reconcile 清除）→ 幂等忽略
    this.orders.set(cloid, { ...cur, status, ...(oid !== undefined ? { oid } : {}) });
  }
}
