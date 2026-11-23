// @vitest-environment jsdom
import type { Context, ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TradingSigner } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { ChaseRunner } from "../../application/order/chase/ChaseRunner";
import { encodeChaseCloid } from "../../domain/calculators/chaseCloid";
import { Fill } from "../../domain/entities/Fill";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { useChaseSessions } from "../hooks/order/useChaseSessions";
import { ChaseRunnerProvider } from "./ChaseRunnerProvider";

const cancelOrder = vi.fn();
const { userFillsMock, marketsMock, signerContextRef } = vi.hoisted(() => ({
  userFillsMock: vi.fn<() => { data: Fill[] }>(() => ({ data: [] })),
  marketsMock: vi.fn<() => { markets: PerpMarket[] }>(() => ({ markets: [] })),
  signerContextRef: {
    current: undefined as Context<TradingSigner | undefined> | undefined,
  },
}));

vi.mock("@sigla/account", async (importOriginal) => {
  const { createContext, use } = await import("react");
  const context = createContext<TradingSigner | undefined>(undefined);
  signerContextRef.current = context;
  const unresolvedStore = { register: () => undefined, resolve: () => undefined };
  return {
    ...(await importOriginal<typeof import("@sigla/account")>()),
    useTradingSigner: () => use(context),
    useUnresolvedWriteAttemptStore: () => unresolvedStore,
  };
});
vi.mock("./perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ bbo: {}, info: {}, sub: {} }),
}));
vi.mock("../hooks/account/useAccountRead", () => ({
  useUserFills: () => userFillsMock(),
}));
vi.mock("../hooks/order/useChaseFillSync", () => ({
  useChaseFillSync: () => undefined,
}));
vi.mock("../hooks/order/useChaseOpenOrdersSync", () => ({
  useChaseOpenOrdersSync: () => undefined,
}));
vi.mock("../hooks/market-data/useMarketMid", () => ({ usePerpMarkets: () => marketsMock() }));
vi.mock("../hooks/order/useExchangeRepo", () => ({
  useExchangeBundle: (signer: TradingSigner | undefined) =>
    signer
      ? {
          accountAddress: signer.accountAddress,
          repo: { cancelOrder },
          session: {},
          writer: {},
        }
      : undefined,
}));

function signer(accountAddress: string): TradingSigner {
  return {
    accountAddress: accountAddress as Address,
    agentAddress: "0x0000000000000000000000000000000000000a9e" as Address,
    exchange: {} as TradingSigner["exchange"],
    dispatchL1: { dispatch: vi.fn() },
    isCurrent: () => true,
  };
}

function Harness({
  value,
  children,
}: {
  readonly value: TradingSigner | undefined;
  readonly children?: ReactNode;
}) {
  const SignerContext = signerContextRef.current;
  if (!SignerContext) throw new Error("Trading signer test context is not initialized");
  return (
    <RuntimeRegistryProvider
      create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
    >
      <SignerContext value={value}>
        <ChaseRunnerProvider>{children}</ChaseRunnerProvider>
      </SignerContext>
    </RuntimeRegistryProvider>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  cancelOrder.mockReset();
  userFillsMock.mockReturnValue({ data: [] });
  marketsMock.mockReturnValue({ markets: [] });
});

function HistoryProbe() {
  const sessions = useChaseSessions();
  return (
    <output data-testid="history-probe">
      {JSON.stringify(
        sessions.map(({ status, remainingSize, filledNotional }) => ({
          status,
          remainingSize,
          filledNotional,
        })),
      )}
    </output>
  );
}

describe("ChaseRunnerProvider 身份生命周期", () => {
  it("切账号与断连都会 stop 旧 runner，且不发撤单", () => {
    const stopAll = vi.spyOn(ChaseRunner.prototype, "stopAll");
    const view = render(<Harness value={signer("0x0000000000000000000000000000000000000001")} />);

    view.rerender(<Harness value={signer("0x0000000000000000000000000000000000000002")} />);
    expect(stopAll).toHaveBeenCalledTimes(1);
    expect(cancelOrder).not.toHaveBeenCalled();

    view.rerender(<Harness value={undefined} />);
    expect(stopAll).toHaveBeenCalledTimes(2);
    expect(cancelOrder).not.toHaveBeenCalled();
  });

  it("刷新后由 fills 重建结束会话并通过同一 sessions hook 发布", () => {
    const market = new PerpMarket({
      coin: "BTC",
      assetIndex: 0,
      szDecimals: 3,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    const metadata = {
      startedAt: 1_787_000_100_000,
      nonce: 1,
      totalSize: "0.25",
      szDecimals: 3,
      reduceOnly: true,
    } as const;
    marketsMock.mockReturnValue({ markets: [market] });
    userFillsMock.mockReturnValue({
      data: [
        new Fill({
          oid: 1,
          cloid: encodeChaseCloid({ ...metadata, legIndex: 0 }),
          tid: 1,
          coin: "BTC",
          side: "sell",
          price: "50000",
          size: "0.1",
          timestamp: 1_787_000_124_000,
          fee: "0",
          closedPnl: "0",
          hash: "0x1",
        }),
        new Fill({
          oid: 2,
          cloid: "0x00123456789abcdef0123456789abcde",
          tid: 2,
          coin: "BTC",
          side: "sell",
          price: "1",
          size: "1",
          timestamp: 1_787_000_124_500,
          fee: "0",
          closedPnl: "0",
          hash: "0x2",
        }),
        new Fill({
          oid: 3,
          cloid: encodeChaseCloid({ ...metadata, legIndex: 1 }),
          tid: 3,
          coin: "BTC",
          side: "sell",
          price: "51000",
          size: "0.15",
          timestamp: 1_787_000_125_000,
          fee: "0",
          closedPnl: "0",
          hash: "0x3",
        }),
      ],
    });

    render(
      <Harness value={undefined}>
        <HistoryProbe />
      </Harness>,
    );
    expect(screen.getByTestId("history-probe").textContent).toBe(
      '[{"status":"completed","remainingSize":"0","filledNotional":"12650"}]',
    );
  });
});
