import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { OrderBookProps } from "@sigla/widgets";

import { OrderBook } from "./OrderBook";

const mocks = vi.hoisted(() => ({
  widget: vi.fn((_props: OrderBookProps) => null),
}));

vi.mock("@sigla/widgets", () => ({ OrderBookWidget: mocks.widget }));
vi.mock("../usePerpsOrderSizeUnit", () => ({
  usePerpsOrderSizeUnit: () => ({ sizeUnit: "base", selectSizeUnit: vi.fn() }),
}));
vi.mock("../usePerpsOrderBookQuote", () => ({
  usePerpsOrderBookQuote: () => ({ quoteCoin: "USDC", supportsQuoteUnit: true }),
}));
vi.mock("../PerpsOrderTicketContext", () => ({
  useOptionalPerpsOrderTicketContext: () => ({
    ticket: {
      display: {
        getSnapshot: () => ({ fields: { mid: "2000", bbo: undefined } }),
        subscribe: () => () => undefined,
      },
      dispatch: vi.fn(),
    },
  }),
}));
vi.mock("@sigla/trade-settings", () => ({ useAnimateOrderBook: () => false }));
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

describe("compact perps OrderBook（SIGLA-1114）", () => {
  it("下单表单不同屏：不向盘口注入 onLevelClick，档位只读", () => {
    // 盘口读模型走真 usePerpsOrderBook：fake perps runtime 不推 l2Book 帧 = 连接中的空盘口。
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime({ markets: [market] })),
          ]}
        >
          <OrderBook market={market} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    );

    const props = mocks.widget.mock.calls.at(-1)?.[0];
    expect(props).toBeDefined();
    expect(props?.onLevelClick).toBeUndefined();
  });
});
