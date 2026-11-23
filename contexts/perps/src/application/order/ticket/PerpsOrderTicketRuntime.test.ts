/**
 * PerpsOrderTicketRuntime —— 逐侧呈现裁决与提交尝试的 runtime 直测（ADR-0107 Addendum B）。
 *
 * 测试面 = runtime 发布的 verdict 与成品写动作的 `run()`；门是放行桩（门本身的分支由
 * `usePlaceOrderAction.test.tsx` 走真实 provider 覆盖），写出去那一步被替换。
 */
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { AccountSummary } from "../../../domain/entities/AccountSummary";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { OrderDraft, OrderSide } from "../../../domain/value-objects/orderDraftTypes";
import { resolveTradingMode } from "../../margin/tradingModePolicy";
import type { PerpsOrderReceipt } from "../submit/orderFeedback";
import {
  orderTicketState,
  seedOrderTicketDraft,
  synchronizeOrderTicketMarket,
} from "./orderTicketState";
import {
  PerpsOrderTicketRuntime,
  type PerpsOrderTicketRuntimeInput,
} from "./PerpsOrderTicketRuntime";
import type { ResolvePerpsOrderTicketInput } from "./resolveOrderTicket";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

const tierCappedCapacity = new TradeCapacity({
  tradingMode: { marginMode: "isolated", leverage: 20 },
  coin: "BTC",
  availableToTrade: ["1204.784133", "1204.784133"],
  maxTradeSzs: ["8.3591", "8.3591"],
  markPx: "2392.6",
});

const accepted: PerpsOrderReceipt = {
  status: "accepted",
  finality: "working",
  tone: "success",
  code: "open.accepted",
  params: {},
};

type TicketInput = Omit<ResolvePerpsOrderTicketInput, "draft" | "attempted">;

/** 覆写值为 undefined 表示该输入缺席（如行情未到）。 */
type TicketInputOverrides = { readonly [K in keyof TicketInput]?: TicketInput[K] | undefined };

function baseInput(overrides: TicketInputOverrides = {}): TicketInput {
  const merged: TicketInputOverrides = {
    market,
    leverage: 10,
    marginMode: "cross",
    isTradingModeAuthoritative: true,
    maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    accountReadState: { status: "unavailable" },
    mid: "50000",
    mark: "50000",
    ...overrides,
  };
  return Object.fromEntries(
    Object.entries(merged).filter(([, value]) => value !== undefined),
  ) as unknown as TicketInput;
}

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
});

function makeRuntime(
  draft: Partial<OrderDraft>,
  options: {
    readonly input?: TicketInputOverrides;
    readonly execute?: PerpsOrderTicketRuntimeInput["execute"];
  } = {},
) {
  let input = baseInput(options.input);
  const execute = options.execute ?? vi.fn(async () => accepted);
  const runtime = new PerpsOrderTicketRuntime({
    identity: "runtime-test:BTC",
    read: () => input,
    execute,
  });
  stop = runtime.activate();
  seedOrderTicketDraft(draft, market.coin);
  const action = (side: OrderSide) =>
    runtime.createAction(
      {
        side,
        confirmBeforeOrder: false,
        requestConfirmation: async () => true,
      },
      { gateKind: "Ready", guard: () => true, requestEnableTrading: vi.fn(), connect: vi.fn() },
    );
  const verdict = (side: OrderSide = "buy") => runtime.read()[side];
  return {
    runtime,
    action,
    verdict,
    execute,
    receive: (next: TicketInputOverrides) => {
      input = baseInput({ ...input, ...next });
    },
  };
}

async function attempt(ticket: ReturnType<typeof makeRuntime>, side: OrderSide = "buy") {
  const outcome = await ticket.action(side).run();
  if (outcome.ran || outcome.reason?.kind !== "action") {
    throw new Error("expected an action-blocked attempt");
  }
  return outcome.reason.reason;
}

describe("PerpsOrderTicketRuntime — trading mode 权威帧（SIGLA-1163）", () => {
  const account = new AccountSummary({
    address: "0x1111111111111111111111111111111111111111" as Address,
    accountValue: "10000000",
    totalMarginUsed: "0",
    withdrawable: "10000000",
    positions: [],
  });
  const book = {
    bids: [{ px: "49999", sz: "1000" }],
    asks: [{ px: "50001", sz: "1000" }],
  };

  it.each([true, false])("缓存有无 %s：占位模式不估杠杆值，权威帧一到立即恢复", (cached) => {
    const mode = resolveTradingMode({
      market,
      ...(cached ? { cached: { marginMode: "isolated" as const, leverage: 2 } } : {}),
    });
    const { runtime, verdict, receive } = makeRuntime(
      { tab: "market", sizeInput: "400" },
      {
        input: {
          ...mode,
          isTradingModeAuthoritative: mode.isAuthoritative,
          accountReadState: { status: "loaded", account },
          book,
        },
      },
    );
    const before = verdict();
    expect(before.canSubmit).toBe(true);
    expect(before.footer.liquidationPrice).toEqual({ kind: "unknown" });
    expect(before.footer.marginRequired).toEqual({ kind: "unknown" });
    expect(before.footer.orderEstimate).toBeNull();
    expect(before.footer.orderValue).toMatchObject({ kind: "value" });
    expect(before.footer.slippage).toMatchObject({ kind: "value" });

    const capacity = new TradeCapacity({
      tradingMode: { marginMode: "cross", leverage: 8 },
      coin: market.coin,
      availableToTrade: ["10000000", "10000000"],
      maxTradeSzs: ["1000", "1000"],
      markPx: "50000",
    });
    receive({
      capacity,
      ...resolveTradingMode({ market, authoritative: capacity.tradingMode }),
      isTradingModeAuthoritative: true,
    });
    const after = runtime.read().buy;
    expect(after.footer.liquidationPrice.kind).toBe("value");
    expect(after.footer.marginRequired.kind).toBe("value");
    if (after.footer.marginRequired.kind === "value") {
      expect(after.footer.marginRequired.value.amount.toFixed()).toBe("2500000");
    }
  });

  it.each(["market", "scale"] as const)(
    "%s Margin 未权威时不换算、不确认、不提交，收到后恢复",
    async (tab) => {
      const { runtime, verdict, action, execute, receive } = makeRuntime(
        {
          tab,
          orderBasis: "margin",
          marginInput: "1000",
          scaleStartPrice: "49000",
          scaleEndPrice: "51000",
          scaleTotalOrders: "2",
        },
        {
          input: {
            leverage: 2,
            marginMode: "isolated",
            isTradingModeAuthoritative: false,
            accountReadState: { status: "loaded", account },
            book,
          },
        },
      );
      expect(verdict()).toMatchObject({
        canSubmit: false,
        button: "unavailable",
        reason: { code: "tradingModeNotReady" },
        confirmation: null,
      });
      expect(runtime.read().fields.size).toBe("0");
      expect(verdict().footer.marginRequired).toEqual({ kind: "unknown" });
      expect(verdict().footer.liquidationPrice).toEqual({ kind: "unknown" });
      await action("buy").run();
      expect(execute).not.toHaveBeenCalled();
      receive({ leverage: 8, marginMode: "cross", isTradingModeAuthoritative: true });
      expect(verdict()).toMatchObject({ canSubmit: true, button: "ready" });
      expect(runtime.read().fields.size).toBe("0.16");
    },
  );

  it.each(["size", "value"] as const)("%s 不受占位mode影响，确认页不含占位估算", (orderBasis) => {
    const { verdict } = makeRuntime(
      { tab: "market", orderBasis, sizeInput: "1", valueInput: "50000" },
      {
        input: {
          isTradingModeAuthoritative: false,
          accountReadState: { status: "loaded", account },
          book,
        },
      },
    );
    expect(verdict()).toMatchObject({
      canSubmit: true,
      button: "ready",
      confirmation: { size: expect.anything() },
    });
    expect(verdict().footer.orderEstimate).toBeNull();
  });

  it("断开钱包时仍允许Margin换算，并保留原footer口径", () => {
    const { runtime, verdict } = makeRuntime(
      { tab: "market", orderBasis: "margin", marginInput: "1000" },
      { input: { isTradingModeAuthoritative: false, book } },
    );
    expect(verdict().canSubmit).toBe(true);
    expect(runtime.read().fields.size).toBe("0.2");
    expect(verdict().footer.liquidationPrice).toEqual({ kind: "unknown" });
    expect(verdict().footer.marginRequired.kind).toBe("value");
  });

  it.each(["size", "value"] as const)(
    "Chase %s 确认的OrderValue在权威到达前后相同",
    (orderBasis) => {
      const { verdict, receive } = makeRuntime(
        { tab: "chase", orderBasis, sizeInput: "1", valueInput: "50000" },
        {
          input: {
            isTradingModeAuthoritative: false,
            accountReadState: { status: "loaded", account },
            book,
            chase: {
              activeCount: 0,
              hasActiveFor: () => false,
              boundaryFor: () => ({ boundaryPrice: null, distanceExceeded: false, valid: true }),
            },
          },
        },
      );
      const before = verdict();
      expect(before.canSubmit).toBe(true);
      expect(before.footer.orderEstimate).toBeNull();
      expect(before.confirmation?.orderValue?.toFixed()).toBe("50000");
      receive({ isTradingModeAuthoritative: true });
      expect(verdict().confirmation?.orderValue?.toFixed()).toBe("50000");
    },
  );

  it("权威mode与缓存同数值也恢复；Margin比例输入不把占位换算写进草稿", () => {
    const { runtime, verdict, receive } = makeRuntime(
      { tab: "market", orderBasis: "margin", marginInput: "1000", reduceOnly: true, side: "sell" },
      {
        input: {
          leverage: 2,
          marginMode: "isolated",
          isTradingModeAuthoritative: false,
          accountReadState: {
            status: "loaded",
            account: new AccountSummary({
              address: account.address,
              accountValue: "10000000",
              totalMarginUsed: "0",
              withdrawable: "10000000",
              positions: [
                new Position({
                  coin: market.coin,
                  signedSize: "1",
                  entryPrice: "50000",
                  leverage: 2,
                  marginMode: "isolated",
                  liquidationPrice: "25000",
                }),
              ],
            }),
          },
          book,
        },
      },
    );
    expect(runtime.dispatch({ type: "applySizeRatio", ratio: 100 })).toMatchObject({
      changed: false,
    });
    expect(runtime.read().fields.marginInput).toBe("1000");
    receive({ isTradingModeAuthoritative: true });
    expect(verdict("sell").canSubmit).toBe(true);
    expect(runtime.read().fields.size).toBe("0.04");
    expect(verdict("sell").footer.orderEstimate).not.toBeNull();
  });

  it.each(["size", "value", "margin"] as const)(
    "未知mode的 %s 已知zero与RO N/A；零单当前仓liq只回读position",
    (orderBasis) => {
      const position = new Position({
        coin: market.coin,
        signedSize: "1",
        entryPrice: "50000",
        leverage: 8,
        marginMode: "cross",
        liquidationPrice: "25000",
      });
      const loaded = new AccountSummary({
        address: account.address,
        accountValue: "10000000",
        totalMarginUsed: "0",
        withdrawable: "10000000",
        positions: [position],
      });
      const { verdict } = makeRuntime(
        { tab: "market", orderBasis, sizeInput: "0", valueInput: "0", marginInput: "0" },
        {
          input: {
            isTradingModeAuthoritative: false,
            accountReadState: { status: "loaded", account: loaded },
          },
        },
      );
      expect(verdict().footer.liquidationPrice).toEqual({
        kind: "value",
        value: position.liquidationPrice,
      });
      expect(verdict().footer.orderValue).toEqual({ kind: "notApplicable" });
      expect(verdict().footer.marginRequired).toEqual({ kind: "notApplicable" });
      const ro = makeRuntime(
        { tab: "market", reduceOnly: true, side: "sell", sizeInput: "0.1" },
        {
          input: {
            isTradingModeAuthoritative: false,
            accountReadState: { status: "loaded", account: loaded },
          },
        },
      );
      expect(ro.verdict().footer.marginRequired).toEqual({ kind: "notApplicable" });
      expect(ro.verdict().footer.liquidationPrice).toEqual({ kind: "unknown" });
    },
  );
});

describe("PerpsOrderTicketRuntime — 已知零与未知百分比反填（SIGLA-1162）", () => {
  const account = new AccountSummary({
    address: "0x1111111111111111111111111111111111111111" as Address,
    accountValue: "1000",
    totalMarginUsed: "100",
    withdrawable: "900",
    positions: [
      new Position({
        coin: "BTC",
        signedSize: "0.9",
        entryPrice: "50000",
        leverage: 10,
        marginMode: "cross",
      }),
    ],
    crossAccountValue: "1000",
    maintenanceMarginUsed: "50",
  });

  it.each([100, 50, 0])("RO 先反向填仓量，切同向保留旧输入，点比例 %s 才清空三档", (ratio) => {
    for (const [orderBasis, field, expected] of [
      ["size", "sizeInput", "0.9"],
      ["value", "valueInput", "45000"],
      ["margin", "marginInput", "4500"],
    ] as const) {
      const { runtime } = makeRuntime(
        { side: "sell", tab: "market", reduceOnly: true, orderBasis },
        { input: { accountReadState: { status: "loaded", account } } },
      );
      try {
        expect(runtime.dispatch({ type: "applySizeRatio", ratio: 100 })).toMatchObject({
          status: "accepted",
          changed: true,
        });
        const filled = runtime.read().fields[field];
        expect(filled).toBe(expected);
        expect(runtime.read().fields.sizeRatio).toBe(100);
        runtime.dispatch({ type: "chooseSide", side: "buy" });
        expect(runtime.read().fields[field]).toBe(filled);
        expect(runtime.dispatch({ type: "applySizeRatio", ratio })).toMatchObject({
          status: "accepted",
          changed: true,
        });
        expect(runtime.read().fields[field]).toBe("");
        expect(runtime.read().fields.sizeRatio).toBe(0);
      } finally {
        stop?.();
      }
    }
  });

  it.each([100, 50, 0])("Max 来源未到时，比例 %s 不改草稿、不发 changed", (ratio) => {
    for (const reduceOnly of [false, true]) {
      for (const [orderBasis, field] of [
        ["size", "sizeInput"],
        ["value", "valueInput"],
        ["margin", "marginInput"],
      ] as const) {
        const { runtime } = makeRuntime(
          {
            reduceOnly,
            orderBasis,
            sizeInput: "0.9",
            valueInput: "45000",
            marginInput: "4500",
          },
          {
            input: reduceOnly
              ? { capacity: tierCappedCapacity }
              : { accountReadState: { status: "loaded", account } },
          },
        );
        try {
          const original = runtime.read().fields[field];
          expect(runtime.dispatch({ type: "applySizeRatio", ratio })).toMatchObject({
            status: "accepted",
            changed: false,
          });
          expect(runtime.read().fields[field]).toBe(original);
        } finally {
          stop?.();
        }
      }
    }
  });
});

describe("PerpsOrderTicketRuntime — % 意图与显示侧持仓同源（SIG-183）", () => {
  const btcLong = new Position({
    coin: "BTC",
    signedSize: "0.9",
    entryPrice: "50000",
    leverage: 10,
    marginMode: "cross",
  });
  const account = (positions: Position[]) =>
    new AccountSummary({
      address: "0x1111111111111111111111111111111111111111" as Address,
      accountValue: "1000",
      totalMarginUsed: "100",
      withdrawable: "900",
      positions,
      crossAccountValue: "1000",
      maintenanceMarginUsed: "50",
    });

  it.each(["stale", "lost"] as const)(
    "持仓 %s：RO 点满额比例不按陈旧仓位填量、不清用户输入",
    (positionFreshness) => {
      const { runtime } = makeRuntime(
        { side: "sell", tab: "market", reduceOnly: true, orderBasis: "size", sizeInput: "0.1" },
        {
          input: {
            accountReadState: { status: "loaded", account: account([btcLong]) },
            positionFreshness,
          },
        },
      );
      expect(runtime.read().fields.positionReadState.status).toBe("unknown");
      expect(runtime.dispatch({ type: "applySizeRatio", ratio: 100 })).toMatchObject({
        status: "accepted",
        changed: false,
      });
      expect(runtime.read().fields.sizeInput).toBe("0.1");
    },
  );

  it("持仓 fresh：RO 点 100% 照常按仓位填量（对照）", () => {
    const { runtime } = makeRuntime(
      { side: "sell", tab: "market", reduceOnly: true, orderBasis: "size" },
      {
        input: {
          accountReadState: { status: "loaded", account: account([btcLong]) },
          positionFreshness: "fresh",
        },
      },
    );
    runtime.dispatch({ type: "applySizeRatio", ratio: 100 });
    expect(runtime.read().fields.sizeInput).toBe("0.9");
  });

  it("HIP-3 市场：RO 点满额比例按 dexPosition 填量，与显示侧上限同源", () => {
    const xyzMarket = new PerpMarket({
      coin: "xyz:TSLA",
      assetIndex: 100001,
      perpDex: "xyz",
      szDecimals: 3,
      maxLeverage: 10,
      onlyIsolated: false,
      isDelisted: false,
    });
    const tsla = new Position({
      coin: "xyz:TSLA",
      signedSize: "0.04",
      entryPrice: "378.48",
      leverage: 10,
      marginMode: "cross",
    });
    const { runtime } = makeRuntime(
      { side: "sell", tab: "market", reduceOnly: true, orderBasis: "size" },
      {
        input: {
          market: xyzMarket,
          accountReadState: { status: "loaded", account: account([]) },
          dexPosition: tsla,
        },
      },
    );
    runtime.dispatch({ type: "applySizeRatio", ratio: 100 });
    expect(runtime.read().fields.sizeInput).toBe("0.04");
  });
});

describe("PerpsOrderTicketRuntime — 按钮态", () => {
  it("可提交 ⇒ ready、无主原因", () => {
    const { verdict } = makeRuntime({ sizeInput: "1", price: "50000" });
    expect(verdict()).toMatchObject({ canSubmit: true, button: "ready", reason: null });
  });

  it("空必填与非空非法输入都可尝试（不置灰）", () => {
    expect(makeRuntime({ sizeInput: "", price: "" }).verdict().button).toBe("attemptable");
    expect(makeRuntime({ sizeInput: "1", price: "50000.1" }).verdict().button).toBe("attemptable");
    expect(
      makeRuntime({ tab: "twap", sizeInput: "1", twapRunningMinutes: "4" }).verdict().button,
    ).toBe("attemptable");
  });

  it("只有行情未就绪 / tab 不支持让按钮 unavailable", () => {
    const missingMid = makeRuntime(
      { tab: "market", sizeInput: "1" },
      { input: { mid: undefined } },
    );
    expect(missingMid.verdict()).toMatchObject({
      button: "unavailable",
      reason: { code: "missingMid", field: "form" },
    });
    expect(missingMid.action("buy").disabled).toBe(true);
  });

  it("不可提交但可尝试的按钮不 disabled", () => {
    const { action } = makeRuntime({ sizeInput: "", price: "" });
    expect(action("buy").disabled).toBe(false);
  });

  it("超当前杠杆档位上限：主原因落 size 并带调杠杆补救", () => {
    // SIGLA-724 实测口径：服务端 Max 被 tier 封在 8.3591，可用额 × 杠杆可开 ≈ 10.07。
    const { verdict } = makeRuntime(
      { tab: "market", sizeInput: "10", price: "" },
      { input: { capacity: tierCappedCapacity, mid: "2392.6", mark: "2392.6", leverage: 20 } },
    );
    expect(verdict().reason).toEqual({
      code: "exceedsMaxPosition",
      field: "size",
      remedy: "adjustLeverage",
    });
  });
});

describe("PerpsOrderTicketRuntime — 提交尝试", () => {
  it("尝试前空必填不亮红；尝试后亮；非空非法输入立刻反馈", async () => {
    const ticket = makeRuntime({ sizeInput: "", price: "50000.1" });
    expect([...ticket.verdict().feedback.keys()]).toEqual(["price"]);
    await attempt(ticket);
    expect(ticket.verdict().feedback.get("size")?.code).toBe("missingSize");
    expect(ticket.verdict().feedback.get("price")?.code).toBe("invalidPrice");
  });

  it("尝试位逐侧独立", async () => {
    const ticket = makeRuntime({ sizeInput: "" });
    await attempt(ticket, "sell");
    expect(ticket.verdict("sell").feedback.has("size")).toBe(true);
    expect(ticket.verdict("buy").feedback.has("size")).toBe(false);
  });

  it("切 tab 清零", async () => {
    const ticket = makeRuntime({ sizeInput: "" });
    await attempt(ticket);
    ticket.runtime.dispatch({ type: "switchOrderType", orderType: "market" });
    expect(ticket.verdict().feedback.has("size")).toBe(false);
  });

  it("换市场（草稿重置）清零", async () => {
    const ticket = makeRuntime({ sizeInput: "" });
    await attempt(ticket);
    synchronizeOrderTicketMarket({
      market: new PerpMarket({
        coin: "ETH",
        assetIndex: 1,
        szDecimals: 4,
        maxLeverage: 50,
        onlyIsolated: false,
        isDelisted: false,
      }),
    });
    expect(orderTicketState.getState().attempted).toEqual({ buy: false, sell: false });
  });

  it("改字段不清零", async () => {
    const ticket = makeRuntime({ sizeInput: "", price: "" });
    await attempt(ticket);
    ticket.runtime.dispatch({ type: "enterPrice", value: "50000" });
    expect(ticket.verdict().feedback.has("size")).toBe(true);
  });

  it("提交成功清零", async () => {
    const ticket = makeRuntime({ sizeInput: "" });
    await attempt(ticket);
    ticket.runtime.dispatch({ type: "enterSize", value: "1" });
    const outcome = await ticket.action("buy").run();
    expect(outcome).toMatchObject({ ran: true, result: accepted });
    ticket.runtime.dispatch({ type: "enterSize", value: "" });
    expect(ticket.verdict().feedback.has("size")).toBe(false);
  });

  it("草稿重置（提交后清空）清零", async () => {
    const ticket = makeRuntime({ sizeInput: "" });
    await attempt(ticket);
    ticket.runtime.dispatch({ type: "clearAfterSubmit" });
    expect(ticket.verdict().feedback.has("size")).toBe(false);
  });

  it("被尝试拦下时不调用写出去那一步", async () => {
    const ticket = makeRuntime({ sizeInput: "" });
    await attempt(ticket);
    expect(ticket.execute).not.toHaveBeenCalled();
  });
});

describe("PerpsOrderTicketRuntime — run() 尝试结果的 focus", () => {
  it("Limit：视觉顺序第一个空必填（价格先于数量），issue 取该字段的问题", async () => {
    // 行情未到：限价框不会被自动填 mid。
    const result = await attempt(
      makeRuntime({ sizeInput: "", price: "" }, { input: { mid: undefined } }),
    );
    expect(result).toEqual({ focus: "price", issue: { code: "missingPrice", field: "price" } });
  });

  it("Limit：无空必填 ⇒ 主原因字段", async () => {
    const result = await attempt(makeRuntime({ sizeInput: "1", price: "50000.1" }));
    expect(result.focus).toBe("price");
    expect(result.issue.code).toBe("invalidPrice");
  });

  it("Market：空数量聚焦 size", async () => {
    const result = await attempt(makeRuntime({ tab: "market", sizeInput: "", price: "" }));
    expect(result.focus).toBe("size");
  });

  it("Market 超保证金：聚焦 size，主原因 insufficientMargin", async () => {
    const result = await attempt(
      makeRuntime(
        { tab: "market", sizeInput: "10.1", price: "" },
        { input: { capacity: tierCappedCapacity, mid: "2392.6", mark: "2392.6", leverage: 20 } },
      ),
    );
    expect(result).toEqual({
      focus: "size",
      issue: { code: "insufficientMargin", field: "size" },
    });
  });

  it("Stop Limit：触发价先于价格", async () => {
    const result = await attempt(
      makeRuntime({ tab: "stopLimit", triggerPrice: "", price: "", sizeInput: "1" }),
    );
    expect(result.focus).toBe("triggerPrice");
  });

  it("Stop Market 错方向：无空必填 ⇒ 触发价，并带修正要求参数", async () => {
    const result = await attempt(
      makeRuntime({ tab: "stopMarket", triggerPrice: "40000", sizeInput: "1", price: "" }),
    );
    expect(result).toEqual({
      focus: "triggerPrice",
      issue: {
        code: "invalidTriggerDirection",
        field: "triggerPrice",
        params: { requirement: "stopBuyAboveMark" },
      },
    });
  });

  it("TWAP：空时长聚焦 twapDuration", async () => {
    const result = await attempt(
      makeRuntime({
        tab: "twap",
        sizeInput: "1",
        price: "",
        twapRunningDays: "",
        twapRunningHours: "",
        twapRunningMinutes: "",
      }),
    );
    expect(result.focus).toBe("twapDuration");
  });

  it("TWAP Advanced：上限随方向落 twapMaxPrice / twapMinPrice", async () => {
    const twap = {
      tab: "twap" as const,
      sizeInput: "1",
      price: "",
      twapAdvancedEnabled: true,
      twapTriggerPrice: "50000",
      twapMaxPrice: "-1",
      twapMinPrice: "-1",
    };
    expect((await attempt(makeRuntime(twap), "buy")).focus).toBe("twapMaxPrice");
    expect((await attempt(makeRuntime(twap), "sell")).focus).toBe("twapMinPrice");
  });

  it("Scale：起止价分别聚焦", async () => {
    const scale = {
      tab: "scale" as const,
      sizeInput: "1",
      price: "",
      scaleTotalOrders: "5",
      scaleSizeSkew: "1",
    };
    expect(
      (await attempt(makeRuntime({ ...scale, scaleStartPrice: "", scaleEndPrice: "" }))).focus,
    ).toBe("scaleStartPrice");
    expect(
      (await attempt(makeRuntime({ ...scale, scaleStartPrice: "49000", scaleEndPrice: "" }))).focus,
    ).toBe("scaleEndPrice");
    const endInvalid = await attempt(
      makeRuntime({ ...scale, scaleStartPrice: "49000", scaleEndPrice: "48000.1" }),
    );
    expect(endInvalid).toEqual({
      focus: "scaleEndPrice",
      issue: { code: "invalidScaleRange", field: "scaleEndPrice" },
    });
    const startInvalid = await attempt(
      makeRuntime({ ...scale, scaleStartPrice: "-1", scaleEndPrice: "48000" }),
    );
    expect(startInvalid.focus).toBe("scaleStartPrice");
  });

  it("Trailing Stop：空回撤先于空数量", async () => {
    const result = await attempt(
      makeRuntime({ tab: "trailingStop", sizeInput: "", price: "", trailingRetracement: "" }),
    );
    expect(result).toEqual({
      focus: "trailingRetracement",
      issue: { code: "missingTrailingRetracement", field: "trailingRetracement" },
    });
  });

  it("随单 TP/SL 没填腿 ⇒ 聚焦 attachedTpsl", async () => {
    const result = await attempt(
      makeRuntime({ sizeInput: "1", price: "50000", tpsl: { ...emptyTpsl(), enabled: true } }),
    );
    expect(result).toEqual({
      focus: "attachedTpsl",
      issue: { code: "missingAttachedTpsl", field: "attachedTpsl" },
    });
  });

  it("随单 TP/SL 填了但方向错 ⇒ 报该腿的 invalidAttachedTp，不被「没填」盖住", async () => {
    const ticket = makeRuntime({
      sizeInput: "1",
      price: "50000",
      tpsl: { ...emptyTpsl(), enabled: true, tpTriggerPrice: "40000" },
    });
    expect(ticket.verdict().feedback.get("attachedTp")?.code).toBe("invalidAttachedTp");
    expect(ticket.verdict().feedback.has("attachedTpsl")).toBe(false);
    const result = await attempt(ticket);
    expect(result.issue.code).toBe("invalidAttachedTp");
    expect(result.focus).toBe("attachedTp");
  });

  it("Chase：同侧已有追价单 ⇒ 表单级原因，focus 落 form", async () => {
    const result = await attempt(
      makeRuntime(
        { tab: "chase", sizeInput: "1", price: "" },
        {
          input: {
            chase: {
              activeCount: 1,
              hasActiveFor: () => true,
              boundaryFor: () => ({ boundaryPrice: null, distanceExceeded: false, valid: true }),
            },
          },
        },
      ),
    );
    expect(result).toEqual({ focus: "form", issue: { code: "chaseDuplicateSide", field: "form" } });
  });

  // SIGLA-1315：距离留空按官方口径视为无上限（`resolveChaseBoundary` 对空值判 valid:true），
  // 不再是「空必填」——数量仍走正常必填顺序。
  it("Chase：距离留空 ⇒ 视为无上限，仍按数量必填挡单", async () => {
    const result = await attempt(
      makeRuntime(
        { tab: "chase", sizeInput: "", price: "" },
        {
          input: {
            chase: {
              activeCount: 0,
              hasActiveFor: () => false,
              boundaryFor: () => ({ boundaryPrice: null, distanceExceeded: false, valid: true }),
            },
          },
        },
      ),
    );
    expect(result).toEqual({
      focus: "size",
      issue: { code: "missingSize", field: "size" },
    });
  });
});

function emptyTpsl(): OrderDraft["tpsl"] {
  return {
    enabled: false,
    tpTriggerPrice: "",
    slTriggerPrice: "",
    tpGain: "",
    slLoss: "",
    amountUnit: "%",
    tpInputSource: "trigger",
    slInputSource: "trigger",
  };
}

describe("Scale % 反填走阶梯加权均价（SIGLA-1126）", () => {
  const capacity = new TradeCapacity({
    tradingMode: { marginMode: "cross", leverage: 10 },
    coin: "BTC",
    availableToTrade: ["1000", "1500"],
    maxTradeSzs: ["2", "3"],
    markPx: "50000",
  });
  const ladder = {
    tab: "scale" as const,
    price: "",
    scaleStartPrice: "40000",
    scaleEndPrice: "30000",
    scaleTotalOrders: "2",
    scaleSizeSkew: "1",
  };

  it("Buy 100% = maxTradeSzs × mark ÷ 阶梯均价；改 End 后随阶梯变化", () => {
    const t = makeRuntime(
      { ...ladder, orderBasis: "size", sizeInput: "" },
      {
        input: { capacity },
      },
    );
    t.runtime.dispatch({ type: "applySizeRatio", ratio: 100 });
    expect(t.runtime.read().fields.size).toBe("2.857");

    // End 30000→20000：均价 30000，Max = 2 × 50000/30000 = 3.333…
    const wider = makeRuntime(
      { ...ladder, scaleEndPrice: "20000", orderBasis: "size", sizeInput: "" },
      { input: { capacity } },
    );
    wider.runtime.dispatch({ type: "applySizeRatio", ratio: 100 });
    expect(wider.runtime.read().fields.size).toBe("3.333");
  });

  it("Sell 100% 的 Order Value 不超过 maxTradeSzs × mark（= 可开名义额）", () => {
    const t = makeRuntime(
      {
        ...ladder,
        side: "sell",
        scaleStartPrice: "60000",
        scaleEndPrice: "70000",
        orderBasis: "size",
        sizeInput: "",
      },
      { input: { capacity } },
    );
    t.runtime.dispatch({ type: "applySizeRatio", ratio: 100 });
    const size = new BigNumber(t.runtime.read().fields.size);
    expect(size.toFixed()).toBe("2.307");
    expect(size.times(65000).lte(new BigNumber(3).times(50000))).toBe(true);
  });

  it.each(["value", "margin"] as const)("%s basis 反填与 size 解析往返不漂移", (orderBasis) => {
    const t = makeRuntime({ ...ladder, orderBasis, sizeInput: "" }, { input: { capacity } });
    t.runtime.dispatch({ type: "applySizeRatio", ratio: 100 });
    expect(t.runtime.read().fields.size).toBe("2.857");
    expect(t.runtime.read().fields.sizeRatio).toBe(100);
  });
});
