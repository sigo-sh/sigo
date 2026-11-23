/**
 * PerpsOrderTicketRuntime —— 确认页 view model 与 `run()` 携带的冻结载荷（ADR-0107 Addendum B4）。
 *
 * 测试面 = runtime 发布的 `verdict.confirmation` 与成品写动作 `run()` 的结果；写出去那一步被替换。
 */
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { OrderDraft, OrderSide } from "../../../domain/value-objects/orderDraftTypes";
import type { PerpsOrderReceipt } from "../submit/orderFeedback";
import { seedOrderTicketDraft } from "./orderTicketState";
import {
  PerpsOrderTicketRuntime,
  type PerpsOrderTicketRuntimeInput,
} from "./PerpsOrderTicketRuntime";
import type { PerpsPlaceOrderConfirmPayload } from "./perpsPlaceOrderAction";
import type { ResolvePerpsOrderTicketInput } from "./resolveOrderTicket";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

/** HL 原始费率；带 builder 的单两档各加 0.05%。 */
const userFees = { makerRate: "0.00015", takerRate: "0.00045" };

type TicketInput = Omit<ResolvePerpsOrderTicketInput, "draft" | "attempted">;

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
});

function makeRuntime(
  draft: Partial<OrderDraft>,
  options: {
    readonly input?: Partial<TicketInput>;
    readonly execute?: PerpsOrderTicketRuntimeInput["execute"];
    readonly confirmBeforeOrder?: boolean;
  } = {},
) {
  const input: TicketInput = {
    market,
    leverage: 10,
    marginMode: "cross",
    isTradingModeAuthoritative: true,
    maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    accountReadState: { status: "unavailable" },
    mid: "50000",
    mark: "50000",
    feeRates: userFees,
    ...options.input,
  };
  const execute =
    options.execute ??
    vi.fn(async (): Promise<PerpsOrderReceipt> => ({
      status: "accepted",
      finality: "working",
      tone: "success",
      code: "open.accepted",
      params: {},
    }));
  const runtime = new PerpsOrderTicketRuntime({
    identity: "runtime-confirmation-test:BTC",
    read: () => input,
    execute,
  });
  stop = runtime.activate();
  seedOrderTicketDraft(draft, market.coin);
  const requestConfirmation = vi.fn(async (_: PerpsPlaceOrderConfirmPayload) => true);
  const action = (side: OrderSide) =>
    runtime.createAction(
      {
        side,
        confirmBeforeOrder: options.confirmBeforeOrder ?? false,
        requestConfirmation,
      },
      { gateKind: "Ready", guard: () => true, requestEnableTrading: vi.fn(), connect: vi.fn() },
    );
  const verdict = (side: OrderSide = "buy") => runtime.read()[side];
  const confirmation = (side: OrderSide = "buy") => {
    const current = verdict(side);
    if (!current.canSubmit)
      throw new Error(`expected a submittable ${side} verdict: ${JSON.stringify(current.reason)}`);
    if (current.confirmation === null) throw new Error("expected a confirmation");
    return current.confirmation;
  };
  return { runtime, action, verdict, confirmation, requestConfirmation, execute };
}

describe("PerpsOrderTicketRuntime — 确认页 view model 覆盖全部 vars.kind", () => {
  it("limit：限价行 + GTC + taker 档（含 builder）+ 名义价值与预估费用", () => {
    const c = makeRuntime({ sizeInput: "1", price: "50000" }).confirmation();
    expect(c).toMatchObject({
      side: "buy",
      order: { kind: "limit", price: "50000" },
      tif: "Gtc",
      reduceOnly: false,
      fee: { tier: "taker", rate: "0.00095" },
    });
    expect(c.size.toFixed()).toBe("1");
    expect(c.orderValue?.toFixed()).toBe("50000");
    // 1 BTC × 50,000 × 0.095% = 47.5 USDC。
    expect(c.fee.estimated?.toFixed()).toBe("47.5");
  });

  it("market：预估成交参考价 = mark，无用户可选 TIF，走 taker", () => {
    const c = makeRuntime({ tab: "market", sizeInput: "1", price: "" }).confirmation();
    expect(c).toMatchObject({
      order: { kind: "market", referencePrice: "50000" },
      tif: null,
      fee: { tier: "taker" },
    });
  });

  it("trigger-market：触发方向内核定稿；Order Value 不可展示、无预估费用", () => {
    const c = makeRuntime({
      tab: "stopMarket",
      sizeInput: "1",
      price: "",
      triggerPrice: "51000",
    }).confirmation();
    expect(c.order).toMatchObject({
      kind: "trigger",
      tpsl: "sl",
      isMarket: true,
      triggerPrice: "51000",
      // buy 侧 SL 向上触发。
      triggerAbove: true,
    });
    expect(c.tif).toBeNull();
    expect(c.orderValue).toBeUndefined();
    expect(c.fee.estimated).toBeUndefined();
  });

  it("trailingStop：回撤 + 立即激活；协议无 builder ⇒ taker 原费率", () => {
    const c = makeRuntime({
      tab: "trailingStop",
      sizeInput: "1",
      price: "",
      trailingRetracement: "1",
    }).confirmation();
    expect(c.order).toMatchObject({ kind: "trailingStop", activationPrice: null });
    expect(c.fee).toMatchObject({ tier: "taker", rate: "0.00045" });
  });

  it("twap：时长 / Randomize 进 VM，壳不再读草稿", () => {
    const c = makeRuntime({
      tab: "twap",
      sizeInput: "1",
      price: "",
      twapRunningMinutes: "30",
      twapRandomize: true,
    }).confirmation();
    // 每子单量与 footer 同一份调度：1 BTC 均分 61 笔（30m ⇒ 30×60÷30+1），均分量高于 $10 抬档线。
    expect(c.order.kind === "twap" && c.order.sizePerSuborder?.toFixed()).toBe(
      new BigNumber(1).div(61).toFixed(),
    );
    expect(c.order).toEqual({
      kind: "twap",
      minutes: 30,
      sizePerSuborder: expect.any(BigNumber),
      randomize: true,
      trigger: null,
      priceBound: null,
    });
    expect(c.tif).toBeNull();
    // 1 BTC × 50,000（mark 锚点）× 0.045% = 22.5 USDC。
    expect(c.fee.estimated?.toFixed()).toBe("22.5");
  });

  it("scale：阶梯首末腿 + 逐腿舍回总量 + Size Skew", () => {
    const c = makeRuntime({
      tab: "scale",
      sizeInput: "1",
      price: "",
      scaleStartPrice: "49000",
      scaleEndPrice: "48000",
      scaleTotalOrders: "2",
      scaleSizeSkew: "1",
    }).confirmation();
    if (c.order.kind !== "scale" || c.order.ladder === null) throw new Error("expected a ladder");
    expect(c.order.ladder.numberOfOrders).toBe(2);
    expect(c.order.ladder.start.price.toFixed()).toBe("49000");
    expect(c.order.ladder.end.price.toFixed()).toBe("48000");
    expect(c.order.sizeSkew).toBe("1");
    expect(c.size.toFixed()).toBe("1");
    expect(c.tif).toBe("Gtc");
  });

  it("chase：边界价 + maker 档；预估费用缺席；Order Value 与 footer 同源（mid × size）", () => {
    const { runtime, confirmation, verdict } = makeRuntime(
      { tab: "chase", sizeInput: "1", price: "" },
      {
        input: {
          bbo: { bid: new BigNumber("49990"), ask: new BigNumber("50010") },
          chase: {
            activeCount: 0,
            hasActiveFor: () => false,
            boundaryFor: () => ({ boundaryPrice: "49500", distanceExceeded: false, valid: true }),
          },
        },
      },
    );
    const c = confirmation();
    expect(c).toMatchObject({
      order: { kind: "chase", boundaryPrice: "49500" },
      tif: null,
      reduceOnly: false,
      fee: { tier: "maker", estimated: undefined },
      aggressiveLimitPriceSide: null,
      attachedTpsl: [],
    });
    // 展示用首腿价 = min(bid 上抬一 tick, 边界) = 49500；估值不跟它走，锚 mid 50000。
    expect(runtime.read().fields.chasePrice).toBe("49500");
    const footerValue = verdict().footer.orderValue;
    expect(footerValue.kind).toBe("value");
    if (footerValue.kind === "value") expect(c.orderValue).toBe(footerValue.value);
    expect(c.orderValue?.toFixed()).toBe("50000");
  });
});

describe("PerpsOrderTicketRuntime — run() 结果携带本次尝试的确认载荷", () => {
  it("unknown 结果带与确认框同一份冻结载荷", async () => {
    const ticket = makeRuntime(
      { sizeInput: "1", price: "50000" },
      {
        confirmBeforeOrder: true,
        execute: vi.fn(async (): Promise<PerpsOrderReceipt> => ({
          status: "unknown",
          finality: "failed",
          tone: "warning",
          code: "submission.unknown",
          params: {},
        })),
      },
    );
    const outcome = await ticket.action("buy").run();

    expect(ticket.requestConfirmation).toHaveBeenCalledTimes(1);
    const shown = ticket.requestConfirmation.mock.calls[0]?.[0];
    if (!outcome.ran || outcome.result === undefined) throw new Error("expected a ran result");
    expect(outcome.result.status).toBe("unknown");
    expect(outcome.result.attempt).toBe(shown);
    expect(outcome.result.attempt).toMatchObject({
      side: "buy",
      market,
      confirmation: { order: { kind: "limit", price: "50000" } },
    });
  });

  it("不开确认也带载荷（直下单落 unknown 时壳复用确认框展示）", async () => {
    const ticket = makeRuntime(
      { tab: "market", sizeInput: "1", price: "" },
      {
        execute: vi.fn(async (): Promise<PerpsOrderReceipt> => ({
          status: "unknown",
          finality: "failed",
          tone: "warning",
          code: "submission.unknown",
          params: {},
        })),
      },
    );
    const outcome = await ticket.action("sell").run();

    expect(ticket.requestConfirmation).not.toHaveBeenCalled();
    if (!outcome.ran || outcome.result === undefined) throw new Error("expected a ran result");
    expect(outcome.result.attempt.side).toBe("sell");
    expect(outcome.result.attempt.confirmation.order.kind).toBe("market");
  });
});
