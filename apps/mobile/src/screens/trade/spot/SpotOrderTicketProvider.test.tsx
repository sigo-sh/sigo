import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AccountSessionProvider, type AccountContextValue } from "@sigla/account";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import {
  createTestSpotRuntime,
  seedSpotOrderDraft,
  SpotMarket,
  spotOrderDraftTestDriver,
} from "@sigla/spot/testing";

import { SpotOrderTicketProvider } from "./SpotOrderTicketProvider";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  visible: vi.fn(),
}));

vi.mock("@sigla/trade-settings", () => ({ useMaxSlippageBps: () => 50 }));

const market = new SpotMarket({
  name: "HYPE",
  quote: "USDC",
  tokenIdx: 150,
  quoteTokenIdx: 0,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  tokenId: "0x01",
  isCanonical: false,
  isStrict: true,
});

function VisibleChild() {
  mocks.visible();
  return createElement("VisibleChild");
}

// 真票据（`useSpotOrderTicket`）跑在 fake spot runtime 上；未登录（无签名者），只验装配语义。
const noop = async () => undefined;
const auth: AccountContextValue = {
  state: { kind: "SignedOut" },
  masterWallet: null,
  agentWallet: null,
  refreshError: null,
  enable: { pending: false, step: null, phase: null, error: null },
  builderFee: { pending: false, error: null },
  logout: noop,
  canClearLocalAgent: false,
  disconnectAndClearLocalAgent: noop,
  refresh: noop,
  invalidateAgent: noop,
  enableTrading: async () => true,
  cancelEnableTrading: () => undefined,
  approveBuilderFee: noop,
  revokeBuilderFee: noop,
  nextMasterNonce: () => 1788900000000,
  connect: () => undefined,
};

describe("SpotOrderTicketProvider", () => {
  beforeEach(() => {
    // 草稿在 market + value 档（非壳曾钉死的 limit / size），用来证明挂载不改写它。
    seedSpotOrderDraft({ orderType: "market", orderBasis: "value" }, market.wsCoin);
    mocks.visible.mockClear();
  });

  // SIGLA-594 / ADR-0117：订单类型与数量口径不再被壳钉死——五档下拉与两档单位键要落地，
  // 挂载时改写草稿就是把它们钉回 limit/size。子树也不再等草稿「收敛」，第一帧即可交互。
  it("不改写草稿的订单类型与数量口径，子树第一帧即挂载", async () => {
    const seeded = spotOrderDraftTestDriver.read();
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <QueryClientProvider client={new QueryClient()}>
          <RuntimeRegistryProvider
            create={() => [
              bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
              bindRuntime(spotRuntimeSlot, createTestSpotRuntime({ markets: [market] })),
              // 费率读的是 perps 的 `userFees`（HL 一个账户一套费率，现货两档在同一份里），
              // 追价活跃计数也读 perps：本用例只管装配语义，绑一份空 fake runtime 跑真 hook。
              bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime()),
            ]}
          >
            <AccountSessionProvider value={auth}>
              <SpotOrderTicketProvider market={market} address={undefined}>
                <VisibleChild />
              </SpotOrderTicketProvider>
            </AccountSessionProvider>
          </RuntimeRegistryProvider>
        </QueryClientProvider>,
      ),
    );

    const draft = spotOrderDraftTestDriver.read();
    expect(draft.orderType).toBe("market");
    expect(draft.orderBasis).toBe("value");
    // 草稿对象身份不变 = 挂载期没有任何改写草稿的 dispatch。
    expect(draft).toBe(seeded);
    expect(mocks.visible).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});
