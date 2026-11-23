// @vitest-environment jsdom
// 挂载首帧即给出租约早已持有的权威帧（内核 feed 视图：无展示消费者时读接收层）。
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { PerpsSubscriptionRepository } from "../../../infrastructure/PerpsSubscriptionRepository";
import {
  createTradeCapacityFeed,
  tradeCapacityKey,
} from "../../../infrastructure/realtime/tradeCapacityFeed";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useTradeCapacity } from "./useTradeCapacity";

vi.mock("../../providers/perpsRuntimeSlot", () => ({ usePerpsRuntime: vi.fn() }));

const ADDR = "0x1111111111111111111111111111111111111111" as Address;

afterEach(() => {
  vi.clearAllMocks();
});

describe("useTradeCapacity", () => {
  it("租约（display:false）已持有帧：挂载首帧就返回它，不先渲一帧未就绪", () => {
    let push: ((capacity: TradeCapacity) => void) | undefined;
    const sub = {
      subscribeTradeCapacity: (_user: Address, _coin: string, cb: (c: TradeCapacity) => void) => {
        push = cb;
        return () => undefined;
      },
    } as unknown as PerpsSubscriptionRepository;
    const feed = createTradeCapacityFeed(sub);
    feed.retain(tradeCapacityKey(ADDR, "ETH"), { display: false });
    const frame = new TradeCapacity({
      coin: "ETH",
      availableToTrade: ["100", "100"],
      maxTradeSzs: ["1", "1"],
      markPx: "2500",
      tradingMode: { leverage: 20, marginMode: "cross" },
    });
    push?.(frame);
    vi.mocked(usePerpsRuntime).mockReturnValue({
      tradeCapacity: feed,
    } as unknown as ReturnType<typeof usePerpsRuntime>);

    const renders: Array<TradeCapacity | undefined> = [];
    renderHook(() => {
      const capacity = useTradeCapacity(ADDR, "ETH");
      renders.push(capacity);
      return capacity;
    });

    expect(renders[0]).toBe(frame);
  });
});
