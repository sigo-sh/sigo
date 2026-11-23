/**
 * PerpsOrderTicketRuntime —— footer 每格值状态（ADR-0107 Addendum B4，SIGLA-964）。
 *
 * 测试面 = runtime 发布的 `verdict.footer`。零数量金额不适用、强平价按连接与当前仓裁决；
 * 正数量保留净仓归零、reduce-only、不可预览与滑点规则。
 */
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";
import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { AccountSummary } from "../../../domain/entities/AccountSummary";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import type { OrderDraft, OrderSide } from "../../../domain/value-objects/orderDraftTypes";
import { orderTicketState, seedOrderTicketDraft } from "./orderTicketState";
import { PerpsOrderTicketRuntime } from "./PerpsOrderTicketRuntime";
import type { ResolvePerpsOrderTicketInput } from "./resolveOrderTicket";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

const sides: ReadonlyArray<OrderSide> = ["buy", "sell"];

type TicketInput = Omit<ResolvePerpsOrderTicketInput, "draft" | "attempted">;

/** 覆写值为 undefined 表示该输入缺席（如盘口未到）。 */
type TicketInputOverrides = { readonly [K in keyof TicketInput]?: TicketInput[K] | undefined };

function account(positions: ReadonlyArray<Position> = [], accountValue = "10000"): AccountSummary {
  return new AccountSummary({
    address: asAddress("0x1111111111111111111111111111111111111111"),
    accountValue,
    totalMarginUsed: "0",
    withdrawable: accountValue,
    positions,
  });
}

/** 0.01 BTC 多仓，HL 快照给出的强平价 41000。 */
function longPosition(liquidationPrice: string | null = "41000"): Position {
  return new Position({
    coin: "BTC",
    signedSize: "0.01",
    entryPrice: "50000",
    leverage: 10,
    marginMode: "cross",
    ...(liquidationPrice === null ? {} : { liquidationPrice }),
  });
}

const book = {
  bids: [{ px: "49990", sz: "10" }],
  asks: [{ px: "50010", sz: "10" }],
};

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
});

function footerOf(draft: Partial<OrderDraft>, input: TicketInputOverrides = {}) {
  const merged: TicketInputOverrides = {
    market,
    leverage: 10,
    marginMode: "cross",
    isTradingModeAuthoritative: true,
    maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    accountReadState: { status: "loaded", account: account() },
    mid: "50000",
    mark: "50000",
    book,
    ...input,
  };
  const resolved = Object.fromEntries(
    Object.entries(merged).filter(([, value]) => value !== undefined),
  ) as unknown as TicketInput;
  const runtime = new PerpsOrderTicketRuntime({
    identity: "runtime-footer-test:BTC",
    read: () => resolved,
    execute: () => Promise.reject(new Error("footer test never submits")),
  });
  stop = runtime.activate();
  seedOrderTicketDraft({ tab: "limit", price: "50000", sizeInput: "0.01", ...draft }, market.coin);
  orderTicketState.setState({ priceSource: { kind: "user" } });
  const current = runtime.read();
  return (side: OrderSide) => current[side].footer;
}

describe("PerpsOrderTicketRuntime footer 值状态", () => {
  describe.each(["size", "value", "margin"] as const)("零数量（%s basis）", (orderBasis) => {
    describe.each([
      ["无仓", { status: "loaded", account: account() }, "notApplicable"],
      [
        "flat 仓",
        {
          status: "loaded",
          account: account([
            new Position({
              coin: "BTC",
              signedSize: "0",
              entryPrice: "50000",
              leverage: 10,
              marginMode: "cross",
            }),
          ]),
        },
        "notApplicable",
      ],
      ["有仓", { status: "loaded", account: account([longPosition()]) }, "value"],
      ["未连接", { status: "unavailable" }, "unknown"],
    ] as const)("%s", (_label, accountReadState, liquidationKind) => {
      it.each(["", ".", "0", "-", "abc", "Infinity", "-1", "0.0001"])(
        '输入 "%s" 坍缩为零 ⇒ 金额不适用，强平价保留账户语义',
        (value) => {
          const footer = footerOf(
            { orderBasis, sizeInput: value, valueInput: value, marginInput: value },
            { accountReadState },
          );
          for (const side of sides) {
            const liquidation = footer(side).liquidationPrice;
            expect(liquidation.kind).toBe(liquidationKind);
            if (liquidation.kind === "value") expect(liquidation.value.toFixed()).toBe("41000");
            expect(footer(side).orderValue.kind).toBe("notApplicable");
            expect(footer(side).marginRequired.kind).toBe("notApplicable");
          }
        },
      );
    });
  });

  it.each(["value", "margin"] as const)("%s basis 缺价格坍缩为零 ⇒ 三格不适用", (orderBasis) => {
    const footer = footerOf({ orderBasis, price: "", valueInput: "500", marginInput: "50" });
    for (const side of sides) {
      expect(footer(side).liquidationPrice.kind).toBe("notApplicable");
      expect(footer(side).orderValue.kind).toBe("notApplicable");
      expect(footer(side).marginRequired.kind).toBe("notApplicable");
    }
  });

  describe("强平价", () => {
    it.each(["limit", "market"] as const)(
      "%s：数量为空且有仓 ⇒ 两侧均为当前仓强平价（comment-374）",
      (tab) => {
        const footer = footerOf(
          { tab, sizeInput: "" },
          { accountReadState: { status: "loaded", account: account([longPosition()]) } },
        );
        for (const side of sides) {
          const cell = footer(side).liquidationPrice;
          expect(cell.kind).toBe("value");
          if (cell.kind === "value") expect(cell.value.toFixed()).toBe("41000");
        }
      },
    );

    it("数量为空且当前仓无强平价 ⇒ notApplicable", () => {
      const footer = footerOf(
        { sizeInput: "" },
        { accountReadState: { status: "loaded", account: account([longPosition(null)]) } },
      );
      for (const side of sides) expect(footer(side).liquidationPrice.kind).toBe("notApplicable");
    });

    it("isolated 1x 多头数学强平价为零 ⇒ notApplicable", () => {
      const footer = footerOf({ sizeInput: "0.5" }, { marginMode: "isolated", leverage: 1 });
      // 官方实测 0.0 被 triage 推断为 float 正残差；不复刻，BigNumber 精确零仍无解。
      expect(footer("buy").liquidationPrice.kind).toBe("notApplicable");
      expect(footer("sell").liquidationPrice.kind).toBe("value");
    });

    it("数量为空且无仓 ⇒ footer 三格 notApplicable", () => {
      const footer = footerOf({ sizeInput: "" });
      for (const side of sides) {
        expect(footer(side).liquidationPrice.kind).toBe("notApplicable");
        expect(footer(side).orderValue.kind).toBe("notApplicable");
        expect(footer(side).marginRequired.kind).toBe("notApplicable");
      }
    });

    it("账户未读到时数量为空 ⇒ unknown", () => {
      const footer = footerOf({ sizeInput: "" }, { accountReadState: { status: "loading" } });
      for (const side of sides) {
        expect(footer(side).liquidationPrice.kind).toBe("unknown");
        expect(footer(side).orderValue.kind).toBe("notApplicable");
        expect(footer(side).marginRequired.kind).toBe("notApplicable");
      }
    });

    it("账户读取失败且无缓存，非法数量 ⇒ 强平价 unknown，金额不适用", () => {
      const footer = footerOf({ sizeInput: "." }, { accountReadState: { status: "error" } });
      for (const side of sides) {
        expect(footer(side).liquidationPrice.kind).toBe("unknown");
        expect(footer(side).orderValue.kind).toBe("notApplicable");
        expect(footer(side).marginRequired.kind).toBe("notApplicable");
      }
    });

    it.each([
      ["无仓", account(), "notApplicable"],
      ["有仓", account([longPosition()]), "value"],
    ] as const)("账户读取失败但缓存%s，零数量仍按缓存仓位裁决", (_label, cachedAccount, kind) => {
      const footer = footerOf(
        { sizeInput: "0" },
        { accountReadState: { status: "error", cachedAccount } },
      );
      for (const side of sides) {
        const liquidation = footer(side).liquidationPrice;
        expect(liquidation.kind).toBe(kind);
        if (liquidation.kind === "value") expect(liquidation.value.toFixed()).toBe("41000");
        expect(footer(side).orderValue.kind).toBe("notApplicable");
        expect(footer(side).marginRequired.kind).toBe("notApplicable");
      }
    });

    it.each([
      ["sell", "buy"],
      ["buy", "sell"],
    ] as const)("下单后净仓归零 ⇒ %s 侧 notApplicable，%s 侧仍有值", (closingSide, otherSide) => {
      const position = new Position({
        coin: "BTC",
        signedSize: closingSide === "sell" ? "0.01" : "-0.01",
        entryPrice: "50000",
        leverage: 10,
        marginMode: "cross",
      });
      const footer = footerOf(
        { sizeInput: "0.01" },
        // 净值压低让加仓侧真有强平价（低风险时 HL 口径同样无强平价）。
        { accountReadState: { status: "loaded", account: account([position], "150") } },
      );
      expect(footer(closingSide).liquidationPrice.kind).toBe("notApplicable");
      expect(footer(otherSide).liquidationPrice.kind).toBe("value");
    });

    it("市价单无盘口 ⇒ 两侧 notApplicable（SIGLA-97：无 clearing price 不算强平价）", () => {
      const footer = footerOf({ tab: "market" }, { book: undefined });
      for (const side of sides) expect(footer(side).liquidationPrice.kind).toBe("notApplicable");
    });

    it("未连接 ⇒ 两侧 unknown（即使数量为空且有估算可用）", () => {
      const footer = footerOf(
        { sizeInput: "0.01" },
        { accountReadState: { status: "unavailable" } },
      );
      for (const side of sides) expect(footer(side).liquidationPrice.kind).toBe("unknown");
    });
  });

  describe("不可预览", () => {
    it("size basis 缺价格但数量为正 ⇒ 三格仍 unknown", () => {
      const footer = footerOf({ price: "" });
      for (const side of sides) {
        expect(footer(side).liquidationPrice.kind).toBe("unknown");
        expect(footer(side).orderValue.kind).toBe("unknown");
        expect(footer(side).marginRequired.kind).toBe("unknown");
      }
    });

    it("missingTrigger 不挡预览（footer 不读 trigger，SIGLA-1117）⇒ stopLimit 按限价出值", () => {
      const footer = footerOf({ tab: "stopLimit", price: "50000", triggerPrice: "" });
      for (const side of sides) {
        const { orderValue, marginRequired } = footer(side);
        expect(orderValue.kind === "value" ? orderValue.value.toFixed() : orderValue.kind).toBe(
          "500",
        );
        expect(
          marginRequired.kind === "value"
            ? marginRequired.value.amount.toFixed()
            : marginRequired.kind,
        ).toBe("50");
      }
    });

    it.each(["size", "value", "margin"] as const)("%s basis 正数量保留金额值", (orderBasis) => {
      const footer = footerOf({ orderBasis, valueInput: "500", marginInput: "50" });
      for (const side of sides) {
        const orderValue = footer(side).orderValue;
        const margin = footer(side).marginRequired;
        expect(orderValue.kind).toBe("value");
        if (orderValue.kind === "value") expect(orderValue.value.toFixed()).toBe("500");
        expect(margin.kind).toBe("value");
        if (margin.kind === "value") {
          expect(margin.value.basis).toBe("cost");
          expect(margin.value.amount.toFixed()).toBe("50");
        }
      }
    });
  });

  describe("Margin Required", () => {
    it("reduce-only ⇒ 两侧 notApplicable", () => {
      const footer = footerOf(
        { reduceOnly: true },
        { accountReadState: { status: "loaded", account: account([longPosition()]) } },
      );
      for (const side of sides) expect(footer(side).marginRequired.kind).toBe("notApplicable");
    });

    it("条件单发布「触发后估算」档位语义", () => {
      const footer = footerOf({ tab: "stopMarket", triggerPrice: "51000" });
      for (const side of sides) {
        const margin = footer(side).marginRequired;
        expect(margin.kind).toBe("value");
        if (margin.kind === "value") expect(margin.value.basis).toBe("estimatedMarginRequired");
      }
    });

    // SIGLA-1117：条件市价单 Margin = size × mark ÷ 杠杆，footer 与确认页（orderEstimate）同值，
    // trigger 远离 mark 或未填都不变。
    it.each([
      ["stopMarket", "57500"],
      ["stopMarket", "42500"],
      ["stopMarket", ""],
      ["takeMarket", "57500"],
      ["takeMarket", ""],
    ] as const)("%s trigger=%s ⇒ Order Value 500 / Margin 50（锚 mark）", (tab, triggerPrice) => {
      const footer = footerOf({ tab, triggerPrice, price: "" });
      for (const side of sides) {
        const { orderValue, marginRequired, orderEstimate } = footer(side);
        expect(orderValue.kind === "value" ? orderValue.value.toFixed() : orderValue.kind).toBe(
          "500",
        );
        expect(
          marginRequired.kind === "value"
            ? marginRequired.value.amount.toFixed()
            : marginRequired.kind,
        ).toBe("50");
        expect(orderEstimate?.initialMargin.toFixed()).toBe("50");
      }
    });

    it("条件市价单缺 mark ⇒ Order Value / Margin 两侧 unknown，不拿 trigger 顶替", () => {
      const footer = footerOf(
        { tab: "stopMarket", triggerPrice: "51000", price: "" },
        { mark: undefined },
      );
      for (const side of sides) {
        expect(footer(side).orderValue.kind).toBe("unknown");
        expect(footer(side).marginRequired.kind).toBe("unknown");
      }
    });

    it("未连接不影响 Margin Required", () => {
      const footer = footerOf({}, { accountReadState: { status: "unavailable" } });
      for (const side of sides) expect(footer(side).marginRequired.kind).toBe("value");
    });
  });

  describe("Chase：Order Value / Margin Required 锚 mid（SIGLA-1123）", () => {
    // mark 与 mid 故意拉开，BBO 让首腿价（buy 49991 / sell 50009）也与 mid 不同：三者可区分。
    const input = {
      mid: "50100",
      mark: "50000",
      bbo: { bid: new BigNumber("49990"), ask: new BigNumber("50010") },
      chase: {
        activeCount: 0,
        hasActiveFor: () => false,
        boundaryFor: () => ({ boundaryPrice: null, distanceExceeded: false, valid: true }),
      },
    } as const;

    it.each(sides)("%s：Order Value = mid × size，Margin = 同一名义值 ÷ 杠杆", (side) => {
      const footer = footerOf({ tab: "chase", side, price: "" }, input);
      const orderValue = footer(side).orderValue;
      const marginRequired = footer(side).marginRequired;
      expect(orderValue.kind === "value" ? orderValue.value.toFixed() : orderValue.kind).toBe(
        "501",
      );
      expect(
        marginRequired.kind === "value"
          ? marginRequired.value.amount.toFixed()
          : marginRequired.kind,
      ).toBe("50.1");
    });

    it("mid 未到 ⇒ Order Value 与 Margin Required 两侧 unknown，不回落 mark", () => {
      const footer = footerOf({ tab: "chase", price: "" }, { ...input, mid: undefined });
      for (const side of sides) {
        expect(footer(side).orderValue.kind).toBe("unknown");
        expect(footer(side).marginRequired.kind).toBe("unknown");
      }
    });
  });

  describe("滑点", () => {
    it("市价单有盘口 ⇒ 两侧 value（buy 吃 asks、sell 吃 bids）", () => {
      const footer = footerOf({ tab: "market" });
      for (const side of sides) {
        const cell = footer(side).slippage;
        expect(cell.kind).toBe("value");
        if (cell.kind === "value")
          expect(cell.value.toFixed()).toBe(new BigNumber("0.0002").toFixed());
      }
    });

    it("市价单无盘口 ⇒ unknown", () => {
      const footer = footerOf({ tab: "market" }, { book: undefined });
      for (const side of sides) expect(footer(side).slippage.kind).toBe("unknown");
    });

    it.each(["limit", "stopMarket", "chase"] as const)("%s ⇒ notApplicable", (tab) => {
      const footer = footerOf({ tab, triggerPrice: "51000" });
      for (const side of sides) expect(footer(side).slippage.kind).toBe("notApplicable");
    });
  });
});

describe("下单前净仓投影（SIGLA-600）", () => {
  it.each([
    ["增仓", "buy", "0.005", "0.015", "long"],
    ["减仓", "sell", "0.005", "0.005", "long"],
    ["平仓", "sell", "0.01", "0", "flat"],
    ["翻仓", "sell", "0.02", "0.01", "short"],
  ] as const)("%s复用量化估算，绝对量与方向分离", (_label, side, sizeInput, size, direction) => {
    const footer = footerOf(
      { tab: "market", side, sizeInput },
      {
        accountReadState: { status: "loaded", account: account([longPosition()]) },
      },
    )(side);
    expect(footer.netPosition.timing).toBe("fill");
    expect(footer.netPosition.result.kind).toBe("value");
    if (footer.netPosition.result.kind !== "value") throw new Error("应为已知净仓");
    expect(footer.netPosition.result.value.absSize.toFixed()).toBe(size);
    expect(footer.netPosition.result.value.direction).toBe(direction);
  });
  it.each(["buy", "sell"] as const)("Reduce Only %s 只能保留或减至零，不翻仓", (side) => {
    const result = footerOf(
      { tab: "market", side, sizeInput: "0.02", reduceOnly: true },
      {
        accountReadState: { status: "loaded", account: account([longPosition()]) },
      },
    )(side).netPosition.result;
    expect(result.kind).toBe("value");
    if (result.kind !== "value") throw new Error("应为已知净仓");
    expect(result.value.direction).toBe(side === "buy" ? "long" : "flat");
    expect(result.value.absSize.toFixed()).toBe(side === "buy" ? "0.01" : "0");
  });

  it.each(["value", "margin"] as const)("%s 单位直接复用提交量化后的估算", (orderBasis) => {
    const result = footerOf({ orderBasis, valueInput: "750", marginInput: "75" })("buy").netPosition
      .result;
    expect(result.kind).toBe("value");
    if (result.kind !== "value") throw new Error("应为已知净仓");
    expect(result.value.absSize.toFixed()).toBe("0.015");
    expect(result.value.direction).toBe("long");
  });

  it("loaded 空仓可知；Scale 逐腿舍入后 0.009 而非草稿 0.01", () => {
    const result = footerOf({
      tab: "scale",
      sizeInput: "0.01",
      scaleStartPrice: "49000",
      scaleEndPrice: "51000",
      scaleTotalOrders: "3",
      scaleSizeSkew: "1",
    })("buy").netPosition;
    expect(result.timing).toBe("allFills");
    expect(result.result.kind).toBe("value");
    if (result.result.kind !== "value") throw new Error("应为已知净仓");
    expect(result.result.value.absSize.toFixed()).toBe("0.009");
    expect(result.result.value.direction).toBe("long");
  });

  it.each([
    ["unavailable", { status: "unavailable" }],
    ["loading", { status: "loading" }],
    ["error", { status: "error" }],
    ["cached error", { status: "error", cachedAccount: account([longPosition()]) }],
  ] as const)("账户 %s 不把估算当已知仓位", (_label, accountReadState) => {
    const footer = footerOf({ sizeInput: "0.01" }, { accountReadState })("buy");
    expect(footer.netPosition.result.kind).toBe("unknown");
  });

  it.each(["", ".", "0", "abc", "Infinity", "-1", "0.0001"])(
    "数量 %s 未形成有效正提交量时未知",
    (sizeInput) => {
      expect(footerOf({ sizeInput })("buy").netPosition.result.kind).toBe("unknown");
    },
  );

  it("交易模式未就绪或缺估算不发布数字；旧确认估算合同不变", () => {
    expect(footerOf({}, { isTradingModeAuthoritative: false })("buy").netPosition.result.kind).toBe(
      "unknown",
    );
    expect(footerOf({ price: "" })("buy").netPosition.result.kind).toBe("unknown");
    const cached = footerOf(
      {},
      { accountReadState: { status: "error", cachedAccount: account([longPosition()]) } },
    )("sell");
    expect(cached.orderEstimate?.netSignedSize.toFixed()).toBe("0");
    expect(cached.netPosition.result.kind).toBe("unknown");
  });

  it.each([
    ["stopMarket", "trigger"],
    ["takeLimit", "trigger"],
    ["trailingStop", "trigger"],
    ["twap", "allFills"],
    ["scale", "allFills"],
    ["limit", "fill"],
  ] as const)("%s 明确估算时点 %s", (tab, timing) => {
    expect(footerOf({ tab })("buy").netPosition.timing).toBe(timing);
  });
  it.each([
    ["sell", "0.005", "0.015", "short"],
    ["buy", "0.005", "0.005", "short"],
    ["buy", "0.01", "0", "flat"],
    ["buy", "0.02", "0.01", "long"],
  ] as const)("原空仓 %s %s 的净仓方向由估算决定", (side, sizeInput, size, direction) => {
    const short = new Position({
      coin: "BTC",
      signedSize: "-0.01",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
    const result = footerOf(
      { tab: "market", side, sizeInput },
      { accountReadState: { status: "loaded", account: account([short]) } },
    )(side).netPosition.result;
    expect(result.kind).toBe("value");
    if (result.kind !== "value") throw new Error("应为已知净仓");
    expect(result.value.absSize.toFixed()).toBe(size);
    expect(result.value.direction).toBe(direction);
  });
});
