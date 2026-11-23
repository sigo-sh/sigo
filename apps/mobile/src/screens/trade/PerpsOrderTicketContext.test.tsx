// 票据 Provider 跑真 `useOrderTicket`（fake perps runtime：ETH / BTC 两个市场，BTC 推一帧 mid 70001.4），
// 输入拒绝来自内核的价格精度裁决，换市场后的安全投影来自内核的市场切换规则。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, useOrderTicketSelection, type AssetCtx } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  PerpMarket,
  seedOrderDraft,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import {
  PerpsOrderTicketProvider,
  usePerpsOrderInputRejection,
  usePerpsOrderTicketContext,
} from "./PerpsOrderTicketContext";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});
const btcMarket = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

function InputRejectionProbe() {
  const ticket = usePerpsOrderTicketContext();
  const rejection = usePerpsOrderInputRejection();
  return createElement(
    "InputRejectionProbe",
    { code: rejection?.code, field: rejection?.field },
    createElement("RejectPrice", {
      onPress: () => ticket.dispatch({ type: "enterPrice", value: "100000.1" }),
    }),
    createElement("AcceptPrice", {
      onPress: () => ticket.dispatch({ type: "enterPrice", value: "100000" }),
    }),
  );
}

function MarketFieldsProbe() {
  const ticket = usePerpsOrderTicketContext();
  const fields = useOrderTicketSelection(ticket, (view) => ({
    price: view.fields.price,
    sizeInput: view.fields.sizeInput,
    tif: view.fields.tif,
    reduceOnly: view.fields.reduceOnly,
  }));
  return createElement("MarketFieldsProbe", {
    price: fields.price,
    sizeInput: fields.sizeInput,
    tif: fields.tif,
    reduceOnly: fields.reduceOnly,
  });
}

function findByType(container: TestInstance, type: string): TestInstance {
  const matches = container.queryAll((element) => element.type === type);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing test type: ${type}`);
  return match;
}

function ctx(midPx: string): AssetCtx {
  return {
    markPx: midPx,
    prevDayPx: midPx,
    funding: "0",
    openInterest: "0",
    dayNtlVlm: "0",
    oraclePx: midPx,
    midPx,
    premium: null,
  };
}

let runtime: TestPerpsRuntime;
let queryClient: QueryClient;
beforeEach(() => {
  runtime = createTestPerpsRuntime({
    markets: [btcMarket, market],
    assetCtxs: { ETH: ctx("2400"), BTC: ctx("70001.4") },
  });
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

/** 未登录（无账户 / signer）的票据：只验输入裁决与市场切换投影。 */
function Runtime({ children }: { readonly children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, runtime)]}>
        <TestAccountProvider account={null}>{children}</TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

function Provider({ children }: { readonly children: ReactNode }) {
  return (
    <Runtime>
      <PerpsOrderTicketProvider market={market} address={undefined}>
        {children}
      </PerpsOrderTicketProvider>
    </Runtime>
  );
}

/** 订阅在微任务里建立、ctx 帧走 rAF 合帧：等一拍宏任务再读。 */
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

// 数量单位偏好 → 草稿的恢复已归 ticket 的偏好 port（SIGLA-968，见 platform/trade-settings 的 adapter 测试）。
describe("PerpsOrderTicketProvider input rejection projection", () => {
  it("投影 typed input rejection，并在同字段合法输入后清除", async () => {
    const renderer = createRoot({ textComponentTypes: [] });
    await act(async () =>
      renderer.render(
        <Provider>
          <InputRejectionProbe />
        </Provider>,
      ),
    );

    await act(async () => findByType(renderer.container, "RejectPrice").props.onPress());
    expect(findByType(renderer.container, "InputRejectionProbe").props).toMatchObject({
      code: "invalidPricePrecision",
      field: "price",
    });

    await act(async () => findByType(renderer.container, "AcceptPrice").props.onPress());
    expect(findByType(renderer.container, "InputRejectionProbe").props.code).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});

describe("PerpsOrderTicketProvider shared market transition contract", () => {
  it("market rerender 后通过公开 context 消费 shared 安全投影", async () => {
    seedOrderDraft(
      { tab: "limit", price: "2400", sizeInput: "0.02", tif: "Alo", reduceOnly: true },
      market.coin,
    );
    const renderer = createRoot({ textComponentTypes: [] });

    await act(async () =>
      renderer.render(
        <Runtime>
          <PerpsOrderTicketProvider market={market} address={undefined}>
            <MarketFieldsProbe />
          </PerpsOrderTicketProvider>
        </Runtime>,
      ),
    );
    await flush();
    expect(findByType(renderer.container, "MarketFieldsProbe").props).toMatchObject({
      price: "2400",
      sizeInput: "0.02",
    });

    await act(async () =>
      renderer.render(
        <Runtime>
          <PerpsOrderTicketProvider market={btcMarket} address={undefined}>
            <MarketFieldsProbe />
          </PerpsOrderTicketProvider>
        </Runtime>,
      ),
    );
    await flush();
    expect(findByType(renderer.container, "MarketFieldsProbe").props).toMatchObject({
      price: "70001",
      sizeInput: "",
      tif: "Alo",
      reduceOnly: true,
    });
    await act(async () => renderer.unmount());
  });
});
