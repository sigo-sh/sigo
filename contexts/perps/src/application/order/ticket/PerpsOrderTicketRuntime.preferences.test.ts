/**
 * 下单偏好 port 的 runtime 直测（SIGLA-968）：偏好进出草稿只经 `perpsOrderTicketPreferencesPort`，
 * adapter 用内存版。覆盖「先换算后发布」「被拒 / 恢复被拒不回写」与 TP/SL 细粒度 intent。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";
import { createMemoryOrderTicketPreferencesAdapter } from "@sigla/trading-kernel/testing";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import {
  perpsOrderTicketPreferencesPort,
  readOrderTicketDraft,
  seedOrderTicketDraft,
} from "./orderTicketState";
import type { PerpsOrderTicketPreferences } from "./perpsOrderTicketReducer";
import { PerpsOrderTicketRuntime } from "./PerpsOrderTicketRuntime";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

const DEFAULT_PREFERENCES: PerpsOrderTicketPreferences = {
  orderType: "market",
  timeInForce: "Gtc",
  reduceOnly: false,
  sizeUnit: "base",
  attachedTpslEnabled: false,
  twapAdvancedEnabled: false,
  tpslAmountUnit: "%",
};

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function setup(
  draft: Partial<OrderDraft> = {},
  preferences: Partial<PerpsOrderTicketPreferences> = {},
) {
  const runtime = new PerpsOrderTicketRuntime({
    identity: "preferences-test:BTC",
    read: () => ({
      isTradingModeAuthoritative: true,
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "unavailable" },
      mid: "50000",
      mark: "50000",
    }),
    execute: vi.fn(),
  });
  const deactivate = runtime.activate();
  cleanups.push(deactivate);
  seedOrderTicketDraft({ tab: "market", ...draft }, market.coin);
  const adapter = createMemoryOrderTicketPreferencesAdapter({
    ...DEFAULT_PREFERENCES,
    ...preferences,
  });
  cleanups.push(perpsOrderTicketPreferencesPort.connect(adapter));
  return { runtime, adapter, deactivate };
}

describe("perpsOrderTicketPreferencesPort", () => {
  it("接上 adapter 即把持久化偏好恢复进草稿，恢复本身不回写", () => {
    const { adapter } = setup(
      {},
      { sizeUnit: "quote", attachedTpslEnabled: true, tpslAmountUnit: "$" },
    );
    expect(readOrderTicketDraft()).toMatchObject({
      orderBasis: "value",
      tpsl: { enabled: true, amountUnit: "$" },
    });
    expect(adapter.writes()).toEqual([]);
  });

  it("主动切单位：草稿先换算，再发布偏好；margin 档不进偏好", () => {
    const { runtime, adapter } = setup({ sizeInput: "1" });
    expect(runtime.dispatch({ type: "switchSizeBasis", basis: "value" })).toMatchObject({
      status: "accepted",
      changed: true,
    });
    expect(adapter.writes()).toEqual([{ sizeUnit: "quote" }]);

    runtime.dispatch({ type: "switchSizeBasis", basis: "margin" });
    expect(readOrderTicketDraft().orderBasis).toBe("margin");
    expect(adapter.writes()).toEqual([{ sizeUnit: "quote" }]);
  });

  it("主动切单位被拒（runtime 已离场）：偏好不动", () => {
    const { runtime, adapter, deactivate } = setup();
    deactivate();
    expect(runtime.dispatch({ type: "switchSizeBasis", basis: "value" })).toMatchObject({
      changed: false,
    });
    expect(readOrderTicketDraft().orderBasis).toBe("size");
    expect(adapter.writes()).toEqual([]);
    expect(adapter.current().sizeUnit).toBe("base");
  });

  it("外部改单位（如盘口切换）经 port 恢复进草稿", () => {
    const { adapter } = setup({ sizeInput: "1" });
    adapter.replace({ sizeUnit: "quote" });
    expect(readOrderTicketDraft()).toMatchObject({ orderBasis: "value", sizeInput: "" });
    expect(adapter.writes()).toEqual([]);
  });

  it("恢复被拒不回写：margin 档不吃单位偏好，草稿与偏好各自保持", () => {
    const { runtime, adapter } = setup();
    runtime.dispatch({ type: "switchSizeBasis", basis: "margin" });
    adapter.replace({ sizeUnit: "quote" });
    expect(readOrderTicketDraft().orderBasis).toBe("margin");
    expect(adapter.current().sizeUnit).toBe("quote");
    expect(adapter.writes()).toEqual([]);
  });

  it("恢复被拒不回写：无行情上下文换算不了已填 TP/SL 腿时金额单位保持原样", () => {
    const { runtime, adapter } = setup({}, { attachedTpslEnabled: true });
    runtime.dispatch({ type: "editTpslLeg", kind: "tp", field: "price", value: "55000" });
    const writesBefore = adapter.writes().length;
    adapter.replace({ tpslAmountUnit: "$" });
    expect(readOrderTicketDraft().tpsl).toMatchObject({ amountUnit: "%", tpGain: "100.00" });
    expect(adapter.current().tpslAmountUnit).toBe("$");
    expect(adapter.writes()).toHaveLength(writesBefore);
  });

  it("editTpslLeg：price ⇄ gain 双向绑定，入场参考价归 ticket（市价=标记价）", () => {
    const { runtime } = setup({}, { attachedTpslEnabled: true });
    runtime.dispatch({ type: "editTpslLeg", kind: "tp", field: "price", value: "55000" });
    expect(readOrderTicketDraft().tpsl).toMatchObject({
      tpTriggerPrice: "55000",
      tpGain: "100.00",
    });

    runtime.dispatch({ type: "editTpslLeg", kind: "sl", field: "amount", value: "50" });
    expect(readOrderTicketDraft().tpsl).toMatchObject({ slLoss: "50", slTriggerPrice: "47500" });
  });

  it("editTpslLeg 触发价精度非法：typed rejection，草稿与偏好都不动", () => {
    const { runtime, adapter } = setup({}, { attachedTpslEnabled: true });
    const before = readOrderTicketDraft();
    expect(
      runtime.dispatch({ type: "editTpslLeg", kind: "tp", field: "price", value: "55000.123" }),
    ).toEqual({
      status: "rejected",
      rejection: { code: "invalidPricePrecision", field: "attachedTpsl" },
    });
    expect(readOrderTicketDraft()).toBe(before);
    expect(adapter.writes()).toEqual([]);
  });

  it("setTpslUnit：按当前触发价重算金额后再发布单位偏好", () => {
    const { runtime, adapter } = setup({ sizeInput: "0.1" }, { attachedTpslEnabled: true });
    runtime.dispatch({ type: "editTpslLeg", kind: "tp", field: "price", value: "55000" });
    const draftAtWrite = vi.fn();
    const write = adapter.write;
    const spy = vi.spyOn(adapter, "write").mockImplementation((patch) => {
      draftAtWrite(readOrderTicketDraft().tpsl);
      write(patch);
    });
    runtime.dispatch({ type: "setTpslUnit", unit: "$" });
    expect(spy).toHaveBeenCalledWith({ tpslAmountUnit: "$" });
    expect(draftAtWrite).toHaveBeenCalledWith(
      expect.objectContaining({ amountUnit: "$", tpGain: "500" }),
    );
  });

  it("开 reduce-only 关 TP/SL（反之亦然），两项偏好在同一笔里发布", () => {
    const { runtime, adapter } = setup({}, { attachedTpslEnabled: true });
    runtime.dispatch({ type: "toggleReduceOnly", enabled: true });
    expect(readOrderTicketDraft()).toMatchObject({ reduceOnly: true, tpsl: { enabled: false } });
    expect(adapter.writes()).toEqual([{ reduceOnly: true, attachedTpslEnabled: false }]);

    runtime.dispatch({ type: "toggleAttachedTpsl", enabled: true });
    expect(readOrderTicketDraft()).toMatchObject({ reduceOnly: false, tpsl: { enabled: true } });
    expect(adapter.writes().at(-1)).toEqual({ reduceOnly: false, attachedTpslEnabled: true });
  });

  it("提交后清空不改偏好", () => {
    const { runtime, adapter } = setup({ sizeInput: "1" }, { attachedTpslEnabled: true });
    runtime.dispatch({ type: "clearAfterSubmit" });
    expect(readOrderTicketDraft().tpsl.enabled).toBe(true);
    expect(adapter.writes()).toEqual([]);
  });

  it("toggleTwapAdvanced 回写偏好（SIGLA-1134）", () => {
    const { runtime, adapter } = setup({ tab: "twap" });
    runtime.dispatch({ type: "toggleTwapAdvanced", enabled: true });
    expect(adapter.writes()).toEqual([{ twapAdvancedEnabled: true }]);
  });

  it("提交后清空与切 market 不改 twapAdvancedEnabled，三个价格清空", () => {
    const { runtime, adapter } = setup(
      { tab: "twap", twapTriggerPrice: "51000", twapMaxPrice: "52000" },
      { twapAdvancedEnabled: true },
    );
    runtime.dispatch({ type: "clearAfterSubmit" });
    expect(readOrderTicketDraft()).toMatchObject({
      twapAdvancedEnabled: true,
      twapTriggerPrice: "",
      twapMaxPrice: "",
    });
    expect(adapter.writes()).toEqual([]);
  });
});
