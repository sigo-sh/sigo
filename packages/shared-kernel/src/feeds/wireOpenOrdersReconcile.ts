/**
 * wireOpenOrdersReconcile — openOrders 快照 → OrderSession 对账的接线（ADR-0031）。
 *
 * 每帧服务端快照都触发（幂等安全）：取快照内全部 cloid 喂 `session.reconcile`——
 * 已 ack（open）但不在快照的单被清（断线期间成交/撤销）；pending 不受快照权威
 * 管辖（见各 OrderSession.reconcile 注释）。无 cloid 的单（非本前端所下）天然不进集合。
 *
 * context-neutral 机制（ADR-0008 amendment）：经两个结构化端口解耦具体类型——
 * perps/spot/outcome 的 SubscriptionRepository 天然满足 {@link OpenOrdersSource}，
 * OrderSession/SpotOrderSession/OutcomeOrderSession 天然满足 {@link ReconcilableSession}，零适配代码。
 * 底层 openOrders channel 经 transport refcount 与账户流共享，不会多开订阅。
 */
import type { Address } from "../address";
import type { Cloid } from "../cloid";
import type { Unsubscribe } from "../hl-acl";

/** 快照内单条挂单的最小形状：只需 cloid（对账唯一关心的字段）。 */
export interface OpenOrderLike {
  readonly cloid?: Cloid;
}

/** openOrders 订阅源端口（perps/spot SubscriptionRepository 结构满足）。 */
export interface OpenOrdersSource {
  subscribeOpenOrders(
    addr: Address,
    cb: (orders: ReadonlyArray<OpenOrderLike>) => void,
  ): Unsubscribe;
}

/** 可对账的订单会话端口（OrderSession/SpotOrderSession 结构满足）。 */
export interface ReconcilableSession {
  reconcile(serverOpenCloids: ReadonlySet<Cloid>): void;
}

export function wireOpenOrdersReconcile(
  sub: OpenOrdersSource,
  addr: Address,
  session: ReconcilableSession,
): Unsubscribe {
  return sub.subscribeOpenOrders(addr, (orders) => {
    const serverCloids = new Set<Cloid>();
    for (const o of orders) {
      if (o.cloid !== undefined) serverCloids.add(o.cloid);
    }
    session.reconcile(serverCloids);
  });
}
