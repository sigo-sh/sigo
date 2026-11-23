import { describe, expect, it } from "vitest";

import type { Cloid, CloidGenerator } from "@sigla/shared-kernel";

import { OrderSession } from "../../../domain/entities/OrderSession";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import { prepareOrderSubmission } from "./OrderSubmitter";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function cloidAt(index: number): Cloid {
  return `0x${index.toString(16).padStart(32, "0")}` as Cloid;
}

function makeSession(): OrderSession {
  let index = 1;
  const cloidGen: CloidGenerator = {
    next: () => {
      const cloid = cloidAt(index);
      index += 1;
      return cloid;
    },
  };
  return new OrderSession({ cloidGen });
}

const limitVars: PlaceOrderVars = {
  kind: "limit",
  market,
  side: "buy",
  size: "0.01",
  price: "1000",
  tif: "Gtc",
};

const triggerVars: PlaceOrderVars = {
  kind: "trigger",
  market,
  side: "buy",
  size: "0.01",
  triggerPrice: "1100",
  limitPrice: "1110",
  isMarket: false,
  tpsl: "sl",
  reduceOnly: true,
};

describe("prepareOrderSubmission", () => {
  it("TWAP prepared submission 保留 trigger、当前 side bound、randomize 与 reduce-only", () => {
    const prepared = prepareOrderSubmission(
      {
        kind: "twap",
        market,
        side: "buy",
        size: "0.0100",
        minutes: 30,
        randomize: true,
        reduceOnly: true,
        trigger: { price: "1100.0", above: true },
        priceBound: "1200.0",
      },
      makeSession(),
    );

    expect(prepared).toEqual({
      action: "twap",
      market,
      side: "buy",
      size: "0.01",
      minutes: 30,
      randomize: true,
      reduceOnly: true,
      trigger: { price: "1100", above: true },
      priceBound: "1200",
    });
  });

  it("单笔 limit 在写入前固定 cloid 并格式化为唯一 prepared entry", () => {
    const session = makeSession();
    const prepared = prepareOrderSubmission(limitVars, session);
    expect(prepared).toMatchObject({
      action: "order",
      grouping: "na",
      entries: [
        {
          cloid: cloidAt(1),
          role: "single",
          index: 0,
          price: "1000",
          size: "0.01",
          type: { kind: "limit", tif: "Gtc" },
        },
      ],
    });
    expect(session.get(cloidAt(1))?.status).toBe("pending");
  });

  // SIGLA-1029：下单区 Market / 行内 Market Close（reduceOnly）/ Reverse（非 reduceOnly）共用
  // kind:"market"，wire tif 对齐官方前端与 Close All 的 FrontendMarket（Ioc 在历史里会记成 Limit）。
  it.each([
    ["下单区 Market", false],
    ["行内 Market Close", true],
    ["Reverse", false],
  ] as const)(
    "%s 的 wire tif 为 FrontendMarket，保护价仍是 mid×(1±slippage)",
    (_label, reduceOnly) => {
      const prepared = prepareOrderSubmission(
        {
          kind: "market",
          market,
          side: "buy",
          size: "0.01",
          mid: "1000",
          slippageBps: 800,
          reduceOnly,
        },
        makeSession(),
      );
      expect(prepared).toMatchObject({
        action: "order",
        grouping: "na",
        entries: [
          {
            role: "single",
            price: "1080",
            reduceOnly,
            type: { kind: "limit", tif: "FrontendMarket" },
          },
        ],
      });
    },
  );

  it("Market + 附带 TP/SL：父单 tif 为 FrontendMarket，子单仍是 trigger", () => {
    const prepared = prepareOrderSubmission(
      {
        kind: "market",
        market,
        side: "buy",
        size: "0.01",
        mid: "1000",
        slippageBps: 800,
        attachedTpsl: [{ kind: "tp", triggerPrice: "1200", limitPrice: "1190", isMarket: true }],
      },
      makeSession(),
    );
    expect(prepared).toMatchObject({
      grouping: "normalTpsl",
      entries: [
        { role: "parent", type: { kind: "limit", tif: "FrontendMarket" } },
        { role: "tp", type: { kind: "trigger", tpsl: "tp" } },
      ],
    });
  });

  it("用户在 Limit 下单区选 TIF=IOC 仍发 Ioc（回归）", () => {
    const prepared = prepareOrderSubmission({ ...limitVars, tif: "Ioc" }, makeSession());
    expect(prepared).toMatchObject({ entries: [{ type: { kind: "limit", tif: "Ioc" } }] });
  });

  it("调用方提供的 Chase cloid 原样登记并进入 prepared entry", () => {
    const session = makeSession();
    const requested = cloidAt(99);
    const prepared = prepareOrderSubmission({ ...limitVars, cloid: requested }, session);
    expect(prepared).toMatchObject({ entries: [{ cloid: requested }] });
    expect(session.get(requested)).toMatchObject({ coin: "ETH", status: "pending" });
    expect(session.get(cloidAt(1))).toBeUndefined();
  });

  it("attached parent 与每条 TP/SL leg 各有唯一 cloid，方向和 grouping 保持不串写", () => {
    const prepared = prepareOrderSubmission(
      {
        ...limitVars,
        size: "0.02",
        attachedTpsl: [
          { kind: "tp", triggerPrice: "1200", limitPrice: "1190", isMarket: true },
          { kind: "sl", triggerPrice: "900", limitPrice: "890", isMarket: false },
        ],
      },
      makeSession(),
    );
    expect(prepared).toMatchObject({
      action: "order",
      grouping: "normalTpsl",
      entries: [
        { cloid: cloidAt(1), role: "parent", side: "buy", size: "0.02" },
        {
          cloid: cloidAt(2),
          role: "tp",
          side: "sell",
          size: "0.02",
          type: { kind: "trigger", triggerPrice: "1200", tpsl: "tp" },
        },
        {
          cloid: cloidAt(3),
          role: "sl",
          side: "sell",
          size: "0.02",
          type: { kind: "trigger", triggerPrice: "900", tpsl: "sl" },
        },
      ],
    });
  });

  it("派生 TP/SL 展示尾零不会进入 prepared payload", () => {
    const prepared = prepareOrderSubmission(
      {
        ...limitVars,
        price: "1900.0",
        attachedTpsl: [
          { kind: "tp", triggerPrice: "2280.0", limitPrice: "2270.0", isMarket: true },
        ],
      },
      makeSession(),
    );

    expect(prepared).toMatchObject({
      entries: [
        { price: "1900" },
        { price: "2270", type: { kind: "trigger", triggerPrice: "2280", tpsl: "tp" } },
      ],
    });
  });

  it.each([
    ["Stop Limit", false, "sl"],
    ["Stop Market", true, "sl"],
    ["Take Profit Limit", false, "tp"],
    ["Take Profit Market", true, "tp"],
  ] as const)("%s 写前固定原 cloid 并保留 trigger 语义", (_label, isMarket, tpsl) => {
    const prepared = prepareOrderSubmission({ ...triggerVars, isMarket, tpsl }, makeSession());
    expect(prepared).toMatchObject({
      action: "order",
      grouping: "na",
      entries: [
        {
          cloid: cloidAt(1),
          role: "single",
          reduceOnly: true,
          type: { kind: "trigger", triggerPrice: "1100", isMarket, tpsl },
        },
      ],
    });
  });

  it("Scale 每个 placeable child 获得唯一 cloid 并保留阶梯映射", () => {
    const prepared = prepareOrderSubmission(
      {
        kind: "scale",
        market,
        side: "sell",
        size: "0.05",
        totalOrders: "5",
        startPrice: "1000",
        endPrice: "1200",
        sizeSkew: "1",
        tif: "Alo",
      },
      makeSession(),
    );
    expect(prepared.action).toBe("order");
    if (prepared.action !== "order") throw new Error("expected order action");
    expect(prepared.entries).toHaveLength(5);
    expect(prepared.entries.map((entry) => entry.cloid)).toEqual([
      cloidAt(1),
      cloidAt(2),
      cloidAt(3),
      cloidAt(4),
      cloidAt(5),
    ]);
    expect(prepared.entries.map((entry) => entry.price)).toEqual([
      "1000",
      "1050",
      "1100",
      "1150",
      "1200",
    ]);
    expect(prepared.entries.every((entry) => entry.size === "0.01")).toBe(true);
  });
});
