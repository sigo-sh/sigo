import type { SubscriptionClient } from "@nktkas/hyperliquid";

import type { HyperliquidTransport, RawLease } from "../HyperliquidTransport";
import { wsTap } from "../wsTap";
import { HlBookGrouping } from "./HlBookGrouping";
import type {
  HlBookSource,
  HlBookSourceInfo,
  HlBookSourceObserver,
  HlBookSourceRequest,
} from "./HlOrderBook.types";
import { L2IncrementalBook, type HlRawBook } from "./L2IncrementalBook";

export type HlRawBookSource = HlBookSource<HlRawBook>;

export interface CreateHlRawBookSourceOptions {
  readonly client: SubscriptionClient;
  readonly transport: HyperliquidTransport;
  readonly socket?: Pick<EventTarget, "addEventListener">;
  readonly restartConnection?: () => void;
}

interface Consumer {
  readonly request: HlBookSourceRequest;
  readonly observer: HlBookSourceObserver<HlRawBook>;
}

interface Active {
  readonly requested: HlBookGrouping;
  readonly info: HlBookSourceInfo;
  readonly codec: L2IncrementalBook;
  readonly revision: number;
  confirmed: boolean;
  lease?: RawLease;
  snapshot?: HlRawBook | undefined;
  timer?: ReturnType<typeof setTimeout> | undefined;
}

interface Lane {
  readonly coin: string;
  readonly consumers: Set<Consumer>;
  active?: Active | undefined;
  failures: number[];
  fallback: boolean;
  revision: number;
  running: boolean;
  queued: boolean;
}

// 客户端保护政策，不是HL限额；实测来源和支持边界见同票spike。
const FIRST_SNAPSHOT_MS = 10_000;
const FAILURE_WINDOW_MS = 30_000;
const MAX_FAILURES = 3;

/** l2帧只标coin：同币不同descriptor必须等退订ack后才能接下一条链。 */
export function createHlRawBookSource({
  client,
  transport,
  socket,
  restartConnection,
}: CreateHlRawBookSourceOptions): HlRawBookSource {
  const lanes = new Map<string, Lane>();
  let epoch = 0;
  const epochWaiters = new Set<() => void>();

  const current = (lane: Lane, active: Active): boolean =>
    lane.active === active && lane.revision === active.revision;
  const clearTimer = (active: Active): void => {
    clearTimeout(active.timer);
    active.timer = undefined;
  };
  const reportConnecting = (lane: Lane): void => {
    for (const consumer of [...lane.consumers]) consumer.observer.status?.({ feed: "connecting" });
  };
  const reportError = (lane: Lane, error: unknown): void => {
    for (const consumer of [...lane.consumers]) consumer.observer.error(error);
  };
  const schedule = (lane: Lane): void => {
    if (lane.queued) return;
    lane.queued = true;
    queueMicrotask(() => {
      lane.queued = false;
      void reconcile(lane);
    });
  };
  const recover = (lane: Lane, active: Active, error: unknown, rejected = false): void => {
    if (!current(lane, active)) return;
    clearTimer(active);
    active.codec.reset();
    active.snapshot = undefined;
    if (active.info.mode === "fallback") {
      reportError(lane, error);
      return;
    }
    const now = Date.now();
    lane.failures = lane.failures.filter((failure) => now - failure < FAILURE_WINDOW_MS);
    lane.failures.push(now);
    lane.fallback = rejected || lane.failures.length >= MAX_FAILURES;
    lane.revision += 1;
    wsTap.record("l2-status:" + lane.coin, {
      mode: lane.fallback ? "fallback" : "resync",
      descriptor: active.requested.id,
      generation: lane.revision,
      reason: error instanceof Error ? error.message : "订阅失败",
    });
    reportConnecting(lane);
    schedule(lane);
  };
  const arm = (lane: Lane, active: Active): void => {
    clearTimer(active);
    active.timer = setTimeout(
      () => recover(lane, active, new Error("l2首快照超时")),
      FIRST_SNAPSHOT_MS,
    );
  };

  const reconcile = async (lane: Lane): Promise<void> => {
    if (lane.running) return;
    lane.running = true;
    try {
      for (;;) {
        const first = [...lane.consumers][0];
        for (const consumer of [...lane.consumers]) {
          if (first !== undefined && !consumer.request.grouping.equals(first.request.grouping)) {
            lane.consumers.delete(consumer);
            consumer.observer.error(new Error("同coin不能同时订阅多个l2 descriptor"));
          }
        }
        if (
          first !== undefined &&
          lane.active?.requested.equals(first.request.grouping) &&
          current(lane, lane.active)
        )
          return;
        if (lane.active !== undefined) {
          const previous = lane.active;
          lane.active = undefined;
          clearTimer(previous);
          const closingEpoch = epoch;
          try {
            await previous.lease?.release();
          } catch {
            // 未确认退订不得在同socket切档；先登记屏障，再请求既有SDK socket重连。
            if (closingEpoch === epoch)
              await new Promise<void>((resolve) => {
                epochWaiters.add(resolve);
                restartConnection?.();
              });
          }
          // ack在途期间需求可能再变；只为最终仍存活的descriptor打开。
          continue;
        }
        if (first === undefined) {
          if (lanes.get(lane.coin) === lane) lanes.delete(lane.coin);
          return;
        }
        const info: HlBookSourceInfo = {
          mode: lane.fallback ? "fallback" : "incremental",
          actualGrouping: lane.fallback ? HlBookGrouping.full() : first.request.grouping,
        };
        const active: Active = {
          requested: first.request.grouping,
          info,
          codec: new L2IncrementalBook(lane.coin),
          revision: lane.revision,
          confirmed: false,
        };
        const openingEpoch = epoch;
        lane.active = active;
        const receive = (raw: unknown): void => {
          if (!current(lane, active)) return;
          try {
            const snapshot = active.codec.accept(info.mode === "fallback" ? { s: raw } : raw);
            if (snapshot === undefined) return;
            clearTimer(active);
            active.snapshot = snapshot;
            for (const consumer of [...lane.consumers]) {
              if (consumer.request.grouping.equals(active.requested))
                consumer.observer.next(snapshot, info);
            }
          } catch (error) {
            recover(lane, active, error);
          }
        };
        const rejected = (error: unknown): void => {
          if (!current(lane, active)) return;
          if (!active.confirmed && openingEpoch !== epoch) {
            // SDK首开ACK前遇到普通close也reject；这是新epoch重订，不计协议失败。
            clearTimer(active);
            active.codec.reset();
            active.snapshot = undefined;
            lane.revision += 1;
            reportConnecting(lane);
            schedule(lane);
            return;
          }
          recover(lane, active, error, true);
        };
        if (info.mode === "fallback") {
          active.lease = transport.sharedLease(
            "l2Book:" + lane.coin,
            // 丢失信号交 transport（options），再由它扇出给 errorHandler `rejected`（SIGLA-1441）。
            (emit, options) =>
              client.l2Book({ coin: lane.coin }, emit, options).then((subscription) => {
                active.confirmed = true;
                return subscription;
              }),
            receive,
            rejected,
          );
        } else {
          const wire = active.requested.toWire();
          active.lease = transport.sharedLease(
            "l2:" + lane.coin + ":" + active.requested.id,
            (emit, options) =>
              client.config_.transport
                .subscribe<unknown>(
                  "l2",
                  {
                    type: "l2",
                    c: lane.coin,
                    ...(wire.nSigFigs === undefined ? {} : { s: wire.nSigFigs }),
                    ...(wire.mantissa === undefined ? {} : { m: wire.mantissa }),
                  },
                  (event) => emit(event.detail),
                  options,
                )
                .then((subscription) => {
                  active.confirmed = true;
                  return subscription;
                }),
            receive,
            rejected,
          );
        }
        arm(lane, active);
        wsTap.record("l2-status:" + lane.coin, {
          mode: info.mode,
          descriptor: active.requested.id,
          generation: active.revision,
        });
        return;
      }
    } catch (error) {
      reportError(lane, error);
    } finally {
      lane.running = false;
    }
  };

  socket?.addEventListener("close", () => {
    epoch += 1;
    for (const resolve of epochWaiters) resolve();
    epochWaiters.clear();
    for (const lane of lanes.values()) {
      const active = lane.active;
      if (active === undefined) continue;
      clearTimer(active);
      active.codec.reset();
      active.snapshot = undefined;
      reportConnecting(lane);
    }
  });
  socket?.addEventListener("open", () => {
    for (const lane of lanes.values()) if (lane.active !== undefined) arm(lane, lane.active);
  });

  return {
    retain: (request, observer) => {
      let lane = lanes.get(request.rawCoin);
      if (lane === undefined) {
        lane = {
          coin: request.rawCoin,
          consumers: new Set(),
          failures: [],
          fallback: false,
          revision: 0,
          running: false,
          queued: false,
        };
        lanes.set(request.rawCoin, lane);
      }
      const retainedLane = lane;
      const consumer: Consumer = { request, observer };
      lane.consumers.add(consumer);
      if (request.retryIncremental) {
        lane.fallback = false;
        lane.failures = [];
        lane.revision += 1;
      }
      schedule(lane);
      // 不同步回放，避免Module的retain返回之前发生可重入切档。
      queueMicrotask(() => {
        const active = retainedLane.active;
        if (
          retainedLane.consumers.has(consumer) &&
          active !== undefined &&
          current(retainedLane, active) &&
          active.requested.equals(request.grouping) &&
          active.snapshot !== undefined
        )
          observer.next(active.snapshot, active.info);
      });
      return () => {
        if (!retainedLane.consumers.delete(consumer)) return;
        schedule(retainedLane);
      };
    },
  };
}
