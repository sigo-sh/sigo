import type { StoreApi } from "zustand/vanilla";

import { createDisplayPublisher, type DisplaySnapshotSource } from "@sigla/shared-kernel";
import type { ChaseBbo } from "@sigla/trading-kernel";

import { projectSpotBbo } from "../../domain/entities/SpotOrderBookProjection";
import type { SpotBboState } from "../../infrastructure/spotMarketDataFeeds";

// 同一接收 store 的全部成品消费者共用投影与发布器；不持有底层行情需求。
const displays = new WeakMap<StoreApi<SpotBboState>, DisplaySnapshotSource<ChaseBbo | undefined>>();
export function spotBboDisplay(
  source: StoreApi<SpotBboState>,
): DisplaySnapshotSource<ChaseBbo | undefined> {
  const existing = displays.get(source);
  if (existing) return existing;
  let prices: readonly [string | undefined, string | undefined] | undefined;
  let value: ChaseBbo | undefined;
  const read = () => {
    const raw = source.getState().snapshot;
    const bid = raw?.bid?.px;
    const ask = raw?.ask?.px;
    if (!prices || prices[0] !== bid || prices[1] !== ask) {
      prices = [bid, ask];
      value = projectSpotBbo(
        bid === undefined ? [] : [{ px: bid }],
        ask === undefined ? [] : [{ px: ask }],
      );
    }
    return value;
  };
  const publisher = createDisplayPublisher(read());
  let consumers = 0;
  let release: (() => void) | undefined;
  const display = {
    getSnapshot: () => (consumers === 0 ? read() : publisher.getSnapshot()),
    subscribe: (listener: () => void) => {
      if (consumers++ === 0) {
        publisher.publish(read(), true);
        release = source.subscribe(() => publisher.publish(read()));
      }
      const off = publisher.subscribe(listener);
      return () => {
        off();
        if (--consumers === 0) {
          release?.();
          release = undefined;
          publisher.cancelPending();
        }
      };
    },
  };
  displays.set(source, display);
  return display;
}
