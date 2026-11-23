import BigNumber from "bignumber.js";
import { expect, it, vi } from "vitest";

import { DATA_ONLY_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { SpotMarket } from "../../../domain/entities/SpotMarket";
import type { SpotOrderReceipt } from "../../../index";
import {
  seedSpotOrderDraft,
  spotOrderDraftTestDriver,
  SpotOrderTicketRuntime,
} from "../../../testing";

const ACCEPTED: SpotOrderReceipt = {
  status: "accepted",
  finality: "working",
  tone: "success",
  code: "spot.chasePlaced",
  params: {},
  errors: [],
};

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x01",
  isCanonical: false,
  isStrict: false,
});

it("旧实例的卸载及确认完成不能释放新实例 pending", async () => {
  seedSpotOrderDraft();
  const execute = vi.fn(async () => ACCEPTED);
  const input = {
    identity: "same-account-market",
    read: () => ({
      market,
      availableBase: new BigNumber(10),
      availableQuote: new BigNumber(1000),
      maxSlippageBps: 50,
    }),
    isWriterReady: () => true,
    execute,
  };
  const first = new SpotOrderTicketRuntime(input);
  const offFirst = first.activate();
  first.dispatch({ type: "switchOrderType", orderType: "limit" });
  first.dispatch({ type: "enterPrice", value: "25" });
  first.dispatch({ type: "enterSize", value: "1" });
  let oldConfirm: (value: boolean) => void = () => undefined;
  let newConfirm: (value: boolean) => void = () => undefined;
  const gate = { gateKind: "Ready" as const, guard: () => true };
  const oldAction = first.createAction(
    {
      side: "buy",
      confirmBeforeOrder: true,
      requestConfirmation: () =>
        new Promise((resolve) => {
          oldConfirm = resolve;
        }),
    },
    gate,
  );
  const oldRequest = oldAction.run();
  const second = new SpotOrderTicketRuntime(input);
  const offSecond = second.activate();
  const next = second.createAction(
    {
      side: "buy",
      confirmBeforeOrder: true,
      requestConfirmation: () =>
        new Promise((resolve) => {
          newConfirm = resolve;
        }),
    },
    gate,
  );
  const newRequest = next.run();
  offFirst();
  oldConfirm(true);
  expect(await oldRequest).toEqual({ ran: false, reason: { kind: "superseded" } });
  const duplicate = second.createAction(
    { side: "sell", confirmBeforeOrder: false, requestConfirmation: async () => true },
    gate,
  );
  expect(await duplicate.run()).toEqual({ ran: false });
  expect(execute).not.toHaveBeenCalled();
  newConfirm(true);
  expect(await newRequest).toMatchObject({ ran: true });
  expect(execute).toHaveBeenCalledOnce();
  offSecond();
});

it("展示隐藏时内部提交清稿不发布", async () => {
  seedSpotOrderDraft();
  const runtime = new SpotOrderTicketRuntime({
    identity: "hidden-clear-after-submit",
    read: () => ({
      market,
      availableBase: new BigNumber(10),
      availableQuote: new BigNumber(1000),
      maxSlippageBps: 50,
    }),
    isWriterReady: () => true,
    execute: async () => ACCEPTED,
  });
  const off = runtime.activate();
  runtime.dispatch({ type: "switchOrderType", orderType: "limit" });
  runtime.dispatch({ type: "enterPrice", value: "25" });
  runtime.dispatch({ type: "enterSize", value: "1" });
  const visible = runtime.display.getSnapshot();
  const seen = vi.fn();
  const unsubscribe = runtime.display.subscribe(seen);

  runtime.setDemand(DATA_ONLY_MARKET_DATA_DEMAND);
  await runtime.controller.submit("buy");

  expect(spotOrderDraftTestDriver.read().sizeInput).toBe("");
  expect(runtime.display.getSnapshot()).toBe(visible);
  expect(seen).not.toHaveBeenCalled();
  unsubscribe();
  off();
});
