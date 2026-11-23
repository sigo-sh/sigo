import { beforeEach, describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { orderDraftTestDriver, seedOrderDraft } from "../../../testing";
import {
  createPerpsOrderTicketTransitionContext,
  type PerpsOrderTicketIntent,
} from "./perpsOrderTicketReducer";

// SIGLA-1146：附带 TP/SL 的 Gain/Loss 键入串接纳门——允许前导负号；% ≤ 2 位小数、$ 只收整数。
const sol = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

const context = createPerpsOrderTicketTransitionContext({
  market: sol,
  leverage: 10,
  marginMode: "cross",
  canUseTradingMode: true,
  mid: "100",
  mark: "100",
});

const edit = (
  kind: "tp" | "sl",
  value: string,
): Extract<PerpsOrderTicketIntent, { type: "editTpslLeg" }> => ({
  type: "editTpslLeg",
  kind,
  field: "amount",
  value,
});

const setup = (side: "buy" | "sell", unit: "%" | "$") => {
  seedOrderDraft({ tab: "limit", side, price: "100", sizeInput: "1" });
  orderDraftTestDriver.dispatch({ type: "toggleAttachedTpsl", enabled: true }, context);
  orderDraftTestDriver.dispatch({ type: "setTpslUnit", unit }, context);
};

const typeKeys = (kind: "tp" | "sl", keys: string) =>
  [...keys].reduce((value, key) => {
    const next = `${value}${key}`;
    return orderDraftTestDriver.dispatch(edit(kind, next), context).status === "accepted"
      ? next
      : value;
  }, "");

describe("editTpslLeg amount 接纳门（SIGLA-1146）", () => {
  beforeEach(() => setup("buy", "%"));

  it.each(["", "-", "-.", "-0.", "-5", "-5.12", "5.", "12.34"])("% 接纳 %j", (value) => {
    expect(orderDraftTestDriver.dispatch(edit("tp", value), context).status).toBe("accepted");
  });

  it.each(["5-", "--5", "12.345", "-12.345"])("% 拒收 %j 且草稿不变", (value) => {
    const before = orderDraftTestDriver.read();
    expect(orderDraftTestDriver.dispatch(edit("tp", value), context)).toEqual({
      status: "rejected",
      rejection: { code: "invalidTpslAmount", field: "attachedTpsl" },
    });
    expect(orderDraftTestDriver.read()).toEqual(before);
  });

  it("逐键 `12.345` 停在 `12.34`，`-5` 得 `-5`", () => {
    expect(typeKeys("tp", "12.345")).toBe("12.34");
    setup("buy", "%");
    expect(typeKeys("sl", "-10")).toBe("-10");
  });
});

describe("editTpslLeg amount 接纳门 — $ 单位（SIGLA-1146）", () => {
  beforeEach(() => setup("buy", "$"));

  it.each(["", "-", "12", "-12"])("$ 接纳 %j", (value) => {
    expect(orderDraftTestDriver.dispatch(edit("tp", value), context).status).toBe("accepted");
  });

  it.each(["12.", "1.5", "-.", "5-"])("$ 拒收 %j", (value) => {
    expect(orderDraftTestDriver.dispatch(edit("tp", value), context).status).toBe("rejected");
  });

  it("逐键 `12.345` 得 `12345`（同官方吞小数点）", () => {
    expect(typeKeys("tp", "12.345")).toBe("12345");
  });
});

describe("负 Gain/Loss 反算触发价（SOL Limit@100 size 1 10x）", () => {
  it.each([
    ["buy", "%", "tp", "-5", "99.5"],
    ["buy", "%", "sl", "-10", "101"],
    ["buy", "$", "tp", "-5", "95"],
    ["buy", "$", "sl", "-5", "105"],
    ["sell", "%", "tp", "-5", "100.5"],
    ["sell", "%", "sl", "-10", "99"],
    ["sell", "$", "tp", "-5", "105"],
    ["sell", "$", "sl", "-5", "95"],
  ] as const)("%s %s %s %s → %s", (side, unit, kind, amount, expected) => {
    setup(side, unit);
    orderDraftTestDriver.dispatch(edit(kind, amount), context);
    const tpsl = orderDraftTestDriver.read().tpsl;
    expect(kind === "tp" ? tpsl.tpTriggerPrice : tpsl.slTriggerPrice).toBe(expected);
  });

  it("中间态 `-` 清空对端触发价", () => {
    setup("buy", "%");
    orderDraftTestDriver.dispatch(edit("tp", "-5"), context);
    orderDraftTestDriver.dispatch(edit("tp", "-"), context);
    expect(orderDraftTestDriver.read().tpsl.tpTriggerPrice).toBe("");
  });
});
