// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { AccountSummary } from "../domain/entities/AccountSummary";
import { Position } from "../domain/entities/Position";
import { usePerpsDexPositions } from "../headless/hooks/position/usePerpsDexPositions";
import { perpsRuntimeSlot } from "../headless/providers/perpsRuntimeSlot";
import { clearinghouseStateWireOf } from "./clearinghouseStateWire";
import { createTestPerpsRuntime } from "./createTestPerpsRuntime";

const USER = asAddress("0x1111111111111111111111111111111111111111");

afterEach(cleanup);

describe("clearinghouseStateWireOf", () => {
  it("实体 → wire → 真 mapper 读回同一份持仓字段（cross / isolated、cumFunding、marginUsed）", async () => {
    const account = new AccountSummary({
      address: USER,
      accountValue: "1000",
      totalMarginUsed: "40",
      withdrawable: "900",
      positions: [
        new Position({
          coin: "SOL",
          signedSize: "10",
          entryPrice: "200",
          leverage: 20,
          marginMode: "cross",
          marginUsed: "7.797796",
          liquidationPrice: "150",
          cumFunding: { allTime: "0.02", sinceOpen: "0.02", sinceChange: "0.01" },
        }),
        new Position({
          coin: "BTC",
          signedSize: "-0.1",
          entryPrice: "60000",
          leverage: 5,
          marginMode: "isolated",
          isolatedRawUsd: "1200",
        }),
      ],
    });
    const runtime = createTestPerpsRuntime({
      address: USER,
      clearinghouseStates: [["", clearinghouseStateWireOf(account)]],
    });
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(perpsRuntimeSlot, runtime),
          ]}
        >
          {children}
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    );
    const { result } = renderHook(() => usePerpsDexPositions(USER, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data?.length).toBe(1));
    const readBack = result.current.data?.[0]?.account;
    expect(readBack?.withdrawable.toFixed()).toBe("900");
    const [sol, btc] = readBack?.positions ?? [];
    expect(sol?.marginUsed.toFixed()).toBe("7.797796");
    expect(sol?.liquidationPrice?.toFixed()).toBe("150");
    expect(sol?.cumFunding.sinceChange.toFixed()).toBe("0.01");
    expect(btc?.marginMode).toBe("isolated");
    expect(btc?.signedSize.toFixed()).toBe("-0.1");
    expect(btc?.isolatedRawUsd?.toFixed()).toBe("1200");
  });
});
