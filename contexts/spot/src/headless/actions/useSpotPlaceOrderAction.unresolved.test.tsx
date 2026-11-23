// @vitest-environment jsdom
/**
 * 现货下单动作 × 未决写尝试的解除控制（ADR-0204 决策 3，SIGLA-1668）：账本走 account 的真 store
 * （同一 session 恒同一份），关窗重开 = 卸载重挂 hook 后仍锁，壳调 `unresolved.resolve()` 即解锁。
 */
import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  useUnresolvedWriteAttemptStore,
  type AccountContextValue,
  type SessionState,
} from "@sigla/account";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress } from "@sigla/shared-kernel";

import {
  seedSpotOrderTicketDraft,
  spotOrderTicketState,
} from "../../application/order/spotOrderTicketState";
import { spotTicketWriteTarget } from "../../application/order/spotUnresolvedAttempt";
import { SpotOrderTicketRuntime } from "../../application/order/ticket/SpotOrderTicketRuntime";
import { SpotMarket } from "../../domain/entities/SpotMarket";
import { useSpotPlaceOrderAction } from "./useSpotWriteActions";

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");
const state: SessionState = {
  kind: "Ready",
  masterAddress,
  agentAddress,
  builderFeeApprovedTenthsOfBp: 5,
};
const auth = {
  state,
  session: { getSnapshot: () => ({ state }), subscribe: () => () => undefined },
  masterWallet: { address: masterAddress, custody: "local" },
  enable: { pending: false, step: null, phase: null, error: null },
  enableTrading: async () => true,
  connect: () => undefined,
} as unknown as AccountContextValue;

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <AccountSessionProvider value={auth}>
      <TradingWriteIntentProvider renderExplainer={() => null}>
        {children}
      </TradingWriteIntentProvider>
    </AccountSessionProvider>
  );
}

const market = new SpotMarket({
  name: "PURR",
  quote: "USDC",
  wsCoin: "PURR/USDC",
  assetIndex: 0,
  tokenIdx: 1,
  quoteTokenIdx: 0,
  szDecimals: 2,
  tokenId: "0xc4bf3f870c0e9465323c0b6ed28096c2",
  isCanonical: true,
  isStrict: false,
});

let stops: Array<() => void> = [];
afterEach(() => {
  cleanup();
  stops.forEach((stop) => stop());
  stops = [];
});

function ticketOn(ledger: ReturnType<typeof useUnresolvedWriteAttemptStore>) {
  const runtime = new SpotOrderTicketRuntime({
    identity: "unresolved-control:PURR",
    unresolved: ledger,
    subscribeInputs: (listener) => ledger.subscribe(listener),
    read: () => ({
      market,
      availableBase: new BigNumber(100),
      availableQuote: new BigNumber(1000),
      maxSlippageBps: 800,
      mid: "20",
      unresolved: {
        buy: ledger.isUnresolved(spotTicketWriteTarget(market, "buy")),
        sell: ledger.isUnresolved(spotTicketWriteTarget(market, "sell")),
      },
    }),
    isWriterReady: () => true,
    execute: () => Promise.reject(new Error("not under test")),
  });
  runtime.setDemand(ACTIVE_MARKET_DATA_DEMAND);
  stops.push(runtime.activate());
  seedSpotOrderTicketDraft({ orderType: "limit", price: "20", sizeInput: "1" }, market.wsCoin);
  spotOrderTicketState.setState({ priceSource: { kind: "user" } });
  return runtime.controller;
}

describe("useSpotPlaceOrderAction — 未决写尝试的解除控制", () => {
  it("登记 → 锁 → 卸载重挂仍锁 → 我已核实 → 解锁", async () => {
    const ledger = renderHook(() => useUnresolvedWriteAttemptStore(), { wrapper: Wrapper }).result
      .current;
    const ticket = ticketOn(ledger);
    const useBuy = () =>
      useSpotPlaceOrderAction({
        ticket,
        side: "buy",
        confirmBeforeOrder: false,
        requestConfirmation: async () => true,
      });

    const first = renderHook(useBuy, { wrapper: Wrapper });
    expect(first.result.current.unresolved.isUnresolved).toBe(false);
    act(() => ledger.register(spotTicketWriteTarget(market, "buy")));
    await waitFor(() => expect(first.result.current.unresolved.isUnresolved).toBe(true));
    expect(first.result.current.reason).toMatchObject({
      kind: "action",
      reason: { issue: { code: "unresolvedAttempt" } },
    });
    first.unmount();

    const reopened = renderHook(useBuy, { wrapper: Wrapper });
    expect(reopened.result.current.unresolved.isUnresolved).toBe(true);
    act(() => reopened.result.current.unresolved.resolve());
    await waitFor(() => expect(reopened.result.current.unresolved.isUnresolved).toBe(false));
    expect(reopened.result.current.reason).toBeUndefined();
  });
});
