/**
 * SpotOrderTicketRuntime —— 逐侧呈现裁决、提交尝试、确认 VM 与 footer 值状态的 runtime 直测
 * （ADR-0107 Addendum B）。
 *
 * 测试面 = runtime 发布的 verdict 与成品写动作的 `run()`；门是放行桩，写出去那一步被替换。
 */
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SpotMarket } from "../../../domain/entities/SpotMarket";
import type { ResolveSpotOrderTicketInput, SpotSideVerdict } from "../resolveSpotOrderTicket";
import type { SpotOrderDraft } from "../SpotOrderAssessment";
import type { SpotOrderReceipt } from "../spotOrderFeedback";
import { seedSpotOrderTicketDraft, spotOrderTicketState } from "../spotOrderTicketState";
import type { SpotPlaceOrderConfirmPayload } from "../spotPlaceOrderAction";
import { SpotOrderTicketRuntime, type SpotOrderTicketRuntimeInput } from "./SpotOrderTicketRuntime";

const marketFields = {
  name: "HYPE",
  tokenIdx: 1,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: false,
};
const market = new SpotMarket(marketFields);

type TicketInput = ReturnType<SpotOrderTicketRuntimeInput["read"]>;
type TicketInputOverrides = { readonly [K in keyof TicketInput]?: TicketInput[K] | undefined };

function baseInput(overrides: TicketInputOverrides = {}): TicketInput {
  const merged: TicketInputOverrides = {
    market,
    availableBase: new BigNumber(100),
    availableQuote: new BigNumber(1000),
    maxSlippageBps: 800,
    mid: "20",
    ...overrides,
  };
  // 显式 undefined = 该输入缺席（exactOptionalPropertyTypes 下不能留 undefined 值）。
  return Object.fromEntries(
    Object.entries(merged).filter(([, value]) => value !== undefined),
  ) as TicketInput;
}

const accepted: SpotOrderReceipt = {
  status: "accepted",
  finality: "working",
  tone: "success",
  code: "spot.chasePlaced",
  params: {},
  errors: [],
};

let stops: Array<() => void> = [];
afterEach(() => {
  stops.forEach((stop) => stop());
  stops = [];
});

function harness(
  draft: Partial<SpotOrderDraft>,
  options: {
    readonly input?: TicketInputOverrides;
    readonly writerReady?: boolean;
    readonly execute?: SpotOrderTicketRuntimeInput["execute"];
  } = {},
) {
  const input = baseInput(options.input);
  const execute = vi.fn(options.execute ?? (async () => accepted));
  const runtime = new SpotOrderTicketRuntime({
    identity: `verdict-probe:${market.wsCoin}`,
    read: () => input,
    isWriterReady: () => options.writerReady ?? true,
    execute,
  });
  stops.push(runtime.activate());
  // 接管编辑器之后再落草稿：接管别的身份时 activate 会按市场重置草稿。
  seedSpotOrderTicketDraft(draft, market.wsCoin);
  // 摆设草稿即用户值：Limit 空价不被 mid 自动预填（SIGLA-1105）盖掉。
  spotOrderTicketState.setState({ priceSource: { kind: "user" } });
  const verdict = (side: "buy" | "sell" = "buy"): SpotSideVerdict => runtime.read()[side];
  const requestConfirmation = vi.fn(async (_pending: SpotPlaceOrderConfirmPayload) => true);
  const action = (side: "buy" | "sell" = "buy", confirmBeforeOrder = false) =>
    runtime.createAction(
      {
        side,
        confirmBeforeOrder,
        requestConfirmation,
      },
      { gateKind: "Ready", guard: () => true },
    );
  return { runtime, verdict, action, execute, requestConfirmation };
}

function feedbackCodes(verdict: SpotSideVerdict): Record<string, string> {
  return Object.fromEntries([...verdict.feedback].map(([field, issue]) => [field, issue.code]));
}

describe("提交尝试：每个订单类型的空必填尝试前不亮、尝试后亮", () => {
  it.each([
    {
      orderType: "limit",
      draft: { price: "", sizeInput: "1" },
      field: "price",
      code: "missingPrice",
    },
    { orderType: "market", draft: { sizeInput: "" }, field: "size", code: "missingSize" },
    {
      orderType: "scale",
      draft: { sizeInput: "3", scaleStartPrice: "" },
      field: "scaleStartPrice",
      code: "invalidScaleRange",
    },
    {
      orderType: "twap",
      draft: {
        sizeInput: "1",
        twapRunningDays: "",
        twapRunningHours: "",
        twapRunningMinutes: "",
      },
      field: "twapDuration",
      code: "missingTwapDuration",
    },
    { orderType: "chase", draft: { sizeInput: "" }, field: "size", code: "missingSize" },
  ] as const)("$orderType：$code", async ({ orderType, draft, field, code }) => {
    const probe = harness(
      { orderType, ...draft },
      orderType === "chase" ? { input: { chase: chaseInput() } } : {},
    );
    const before = probe.verdict();
    expect(before.button).toBe("attemptable");
    expect(before.reason?.code).toBe(code);
    expect(before.feedback.has(field)).toBe(false);

    const outcome = await probe.action().run();
    expect(outcome).toEqual({
      ran: false,
      reason: { kind: "action", reason: expect.objectContaining({ focus: field }) },
    });
    expect(feedbackCodes(probe.verdict())).toMatchObject({ [field]: code });
    // 另一侧没有被尝试，照旧不亮空必填。
    expect(probe.verdict("sell").feedback.has(field)).toBe(false);
  });

  it("填了但非法的输入不等尝试，立刻反馈", () => {
    const probe = harness({ orderType: "limit", price: "20.123456", sizeInput: "1.001" });
    expect(feedbackCodes(probe.verdict())).toEqual({
      price: "invalidPrice",
      size: "invalidSizeLot",
    });
  });

  it("TWAP 时长填了但越界报 invalidTwapDuration（与空时长区分）", () => {
    const probe = harness({ orderType: "twap", sizeInput: "1", twapRunningMinutes: "4" });
    expect(feedbackCodes(probe.verdict())).toEqual({ twapDuration: "invalidTwapDuration" });
  });
});

describe("提交尝试的 focus", () => {
  it("视觉顺序第一个空必填优先于主原因：Limit 空价 + 空量 ⇒ 聚焦价格", async () => {
    const probe = harness({ orderType: "limit", price: "", sizeInput: "" });
    const outcome = await probe.action().run();
    expect(outcome).toMatchObject({
      reason: { reason: { focus: "price", issue: { code: "missingPrice" } } },
    });
  });

  it("Scale 起止价分开聚焦：起始价合法 ⇒ 聚焦结束价", async () => {
    const probe = harness({
      orderType: "scale",
      sizeInput: "3",
      scaleStartPrice: "10",
      scaleEndPrice: "",
    });
    expect(await probe.action().run()).toMatchObject({
      reason: { reason: { focus: "scaleEndPrice" } },
    });
  });

  it("没有空必填时聚焦主原因所在字段：余额不足 ⇒ 数量", async () => {
    const probe = harness(
      { orderType: "limit", price: "20", sizeInput: "100" },
      { input: { availableQuote: new BigNumber(1) } },
    );
    const verdict = probe.verdict();
    expect(verdict.reason?.code).toBe("insufficientBalance");
    expect(verdict.feedback.get("size")?.code).toBe("insufficientBalance");
    expect(await probe.action().run()).toMatchObject({
      reason: { reason: { focus: "size", issue: { code: "insufficientBalance" } } },
    });
  });

  it("表单级问题聚焦 form：chase 同侧已有追价", async () => {
    const probe = harness(
      { orderType: "chase", sizeInput: "1" },
      {
        input: {
          chase: chaseInput({
            sessions: [
              {
                status: "active",
                side: "buy",
                market: { chaseKey: market.chaseKey, marketType: "spot" },
              },
            ],
          }),
        },
      },
    );
    const verdict = probe.verdict();
    expect(verdict.formFeedback.map((issue) => issue.code)).toEqual(["chaseDuplicateSide"]);
    expect(await probe.action().run()).toMatchObject({
      reason: { reason: { focus: "form", issue: { code: "chaseDuplicateSide" } } },
    });
  });

  // SIGLA-1315：距离留空按官方口径视为无上限，不再挡提交（`resolveChaseBoundary` 对空值判 valid:true）。
  it("chase 开了距离上限但没填 ⇒ 视为无上限，正常提交", async () => {
    const probe = harness(
      { orderType: "chase", sizeInput: "1" },
      { input: { chase: chaseInput({ boundary: { enabled: true, unit: "percent", value: "" } }) } },
    );
    expect(probe.verdict().canSubmit).toBe(true);
    expect(await probe.action().run()).toMatchObject({ ran: true });
  });
});

describe("尝试位清零", () => {
  async function attemptedLimit() {
    const probe = harness({ orderType: "limit", price: "", sizeInput: "1" });
    await probe.action().run();
    expect(spotOrderTicketState.getState().attempted.buy).toBe(true);
    return probe;
  }

  it("切订单类型清零", async () => {
    const probe = await attemptedLimit();
    probe.runtime.dispatch({ type: "switchOrderType", orderType: "market" });
    expect(spotOrderTicketState.getState().attempted).toEqual({ buy: false, sell: false });
    probe.runtime.dispatch({ type: "switchOrderType", orderType: "limit" });
    expect(probe.verdict().feedback.has("price")).toBe(false);
  });

  it("提交成功清零", async () => {
    const probe = await attemptedLimit();
    probe.runtime.dispatch({ type: "enterPrice", value: "20" });
    expect(probe.verdict().canSubmit).toBe(true);
    expect(await probe.action().run()).toMatchObject({ ran: true });
    expect(spotOrderTicketState.getState().attempted).toEqual({ buy: false, sell: false });
  });

  it("换市场（草稿重置）清零", async () => {
    await attemptedLimit();
    const other = new SpotMarket({ ...marketFields, wsCoin: "@2000", assetIndex: 2000 });
    const runtime = new SpotOrderTicketRuntime({
      identity: `verdict-probe:${other.wsCoin}`,
      read: () => baseInput({ market: other }),
      isWriterReady: () => true,
      execute: async () => accepted,
    });
    stops.push(runtime.activate());
    expect(spotOrderTicketState.getState().attempted).toEqual({ buy: false, sell: false });
  });

  it("controller.submit 对不可提交草稿同样置位", async () => {
    const probe = harness({ orderType: "limit", price: "", sizeInput: "1" });
    // 未发出请求：折成 notSent 回执（ADR-0187）。
    expect(await probe.runtime.controller.submit("buy")).toMatchObject({
      status: "notSent",
      code: "spot.blocked",
    });
    expect(probe.verdict().feedback.get("price")?.code).toBe("missingPrice");
  });
});

describe("按钮态", () => {
  it("行情未到（missingMid）⇒ unavailable，点击不可尝试", () => {
    const probe = harness({ orderType: "market", sizeInput: "1" }, { input: { mid: undefined } });
    const verdict = probe.verdict();
    expect(verdict.button).toBe("unavailable");
    expect(verdict.reason?.code).toBe("missingMid");
    expect(probe.action().disabled).toBe(true);
  });

  it("写口未就绪（writerNotReady）⇒ unavailable，压过其余问题", () => {
    const probe = harness({ orderType: "limit", price: "", sizeInput: "" }, { writerReady: false });
    const verdict = probe.verdict();
    expect(verdict.button).toBe("unavailable");
    expect(verdict.reason?.code).toBe("writerNotReady");
    // 装配态不是草稿问题，不进反馈面——即便该侧尝试位已置。
    expect(verdict.formFeedback).toEqual([]);
    expect(probe.action().disabled).toBe(true);
    spotOrderTicketState.setState({ attempted: { buy: true, sell: false } });
    const attempted = probe.verdict();
    expect(attempted.reason?.code).toBe("writerNotReady");
    expect(attempted.formFeedback).toEqual([]);
    expect(feedbackCodes(attempted)).toEqual({ price: "missingPrice", size: "missingSize" });
  });

  it("其余问题一律可尝试：按钮可点", () => {
    const probe = harness({ orderType: "limit", price: "", sizeInput: "" });
    expect(probe.verdict().button).toBe("attemptable");
    expect(probe.action().disabled).toBe(false);
  });

  it("chase 的 BBO 未到不是「去填价格」，而是行情未就绪", () => {
    const probe = harness(
      { orderType: "chase", sizeInput: "1" },
      { input: { chase: chaseInput({ bbo: undefined }) } },
    );
    expect(probe.verdict()).toMatchObject({
      button: "unavailable",
      reason: { code: "missingMid" },
    });
  });
});

describe("确认 VM：每个 kind 一条", () => {
  const feeRates = { takerRate: "0.0007", makerRate: "0.0004" };

  it("limit：用户限价 + 用户 TIF + taker 档", () => {
    const probe = harness({ orderType: "limit", price: "20", sizeInput: "1", tif: "Gtc" });
    probe.runtime.setConfirmationFeeRates(feeRates);
    expect(probe.verdict().confirmation).toMatchObject({
      side: "buy",
      market,
      order: { kind: "limit", price: "20" },
      size: "1",
      tif: "Gtc",
      fee: { tier: "taker", rate: "0.0007" },
    });
    expect(probe.verdict().confirmation?.orderValue?.toFixed()).toBe("20");
    expect(probe.verdict().confirmation?.fee.estimated?.toFixed()).toBe("0.014");
  });

  it("limit ALO 走 maker 档", () => {
    const probe = harness({ orderType: "limit", price: "20", sizeInput: "1", tif: "Alo" });
    probe.runtime.setConfirmationFeeRates(feeRates);
    expect(probe.verdict().confirmation?.fee).toMatchObject({ tier: "maker", rate: "0.0004" });
  });

  it("market：参考价 = mid，生效 TIF 恒 Ioc", () => {
    const probe = harness({ orderType: "market", sizeInput: "1" });
    expect(probe.verdict().confirmation).toMatchObject({
      order: { kind: "market", referencePrice: "20" },
      tif: "Ioc",
    });
  });

  it("scale：区间 + 子单数 + skew，数量取逐腿 floor 后的真实合计", () => {
    const probe = harness({
      orderType: "scale",
      sizeInput: "3.01",
      scaleStartPrice: "10",
      scaleEndPrice: "12",
      scaleTotalOrders: "3",
      scaleSizeSkew: "1",
      scaleTif: "Alo",
    });
    const verdict = probe.verdict();
    if (!verdict.canSubmit || verdict.vars.kind !== "scale") throw new Error("expected scale");
    expect(verdict.confirmation).toMatchObject({
      order: { kind: "scale", startPrice: "10", endPrice: "12", totalOrders: "3", sizeSkew: "1" },
      size: verdict.vars.totalChildSize,
      tif: "Alo",
    });
  });

  it("twap：时长 + 随机化，无母单 TIF", () => {
    const probe = harness({
      orderType: "twap",
      // mid 20 × 6 = 120 USDC ≥ TWAP 最小名义额 100（SIGLA-1131）
      sizeInput: "6",
      twapRunningMinutes: "30",
      twapRandomize: true,
    });
    expect(probe.verdict().confirmation).toMatchObject({
      order: { kind: "twap", minutes: 30, randomize: true },
      tif: null,
    });
  });

  it("chase：边界价 + 恒 Alo（maker 档）", () => {
    const probe = harness(
      { orderType: "chase", sizeInput: "1" },
      { input: { chase: chaseInput() } },
    );
    expect(probe.verdict().confirmation).toMatchObject({
      order: { kind: "chase", boundaryPrice: null },
      tif: "Alo",
      fee: { tier: "maker" },
    });
  });

  it("不可提交时 confirmation 为 null", () => {
    expect(harness({ orderType: "limit", price: "" }).verdict().confirmation).toBeNull();
  });

  // 🔴 回归（设备实测发现）：费率异步晚到，首帧必然无费率；记忆化必须随费率重算。
  it("费率晚到时重算而不是复用首帧结果", () => {
    const probe = harness({ orderType: "market", sizeInput: "1" });
    expect(probe.verdict().confirmation?.fee.rate).toBeUndefined();
    probe.runtime.setConfirmationFeeRates(feeRates);
    expect(probe.verdict().confirmation?.fee.rate).toBe("0.0007");
    // 市价档的展示订单价值按 mid（对齐官方下单面），费用 = 1 × 20 × taker 0.07%。
    expect(probe.verdict().confirmation?.fee.estimated?.toFixed()).toBe("0.014");
  });

  // testnet PURR/USDC 实测（2026-09-28）：卖出实扣 0.12% = 0.07% + 0.05% builder fee，买入实扣 0.07%。
  it("卖单叠加 builder fee，买单保持 HL 现货费率", () => {
    const probe = harness({ orderType: "limit", sizeInput: "1", price: "20" });
    probe.runtime.setConfirmationFeeRates(feeRates);
    expect(probe.verdict("buy").confirmation?.fee.estimated?.toFixed()).toBe("0.014");
    expect(probe.verdict("sell").confirmation?.fee).toMatchObject({ rate: "0.0012" });
    expect(probe.verdict("sell").confirmation?.fee.estimated?.toFixed()).toBe("0.024");
  });
});

describe("run() 结果携带冻结的确认载荷", () => {
  it("确认框与执行结果共用 prepare 时冻结的同一份", async () => {
    const probe = harness({ orderType: "limit", price: "20", sizeInput: "1" });
    const outcome = await probe.action("buy", true).run();
    const pending = probe.requestConfirmation.mock.calls[0]?.[0];
    expect(pending).toMatchObject({
      side: "buy",
      market,
      confirmation: { order: { kind: "limit" } },
    });
    expect(outcome).toEqual({ ran: true, result: { ...accepted, attempt: pending } });
  });

  it("不弹确认时同样带载荷", async () => {
    const probe = harness({ orderType: "market", sizeInput: "1" });
    const outcome = await probe.action().run();
    expect(outcome).toMatchObject({
      ran: true,
      result: { attempt: { confirmation: { order: { kind: "market" } } } },
    });
    expect(probe.requestConfirmation).not.toHaveBeenCalled();
  });
});

describe("footer 值状态", () => {
  it("订单价值算不出 ⇒ unknown；算得出 ⇒ value", () => {
    expect(harness({ orderType: "limit", price: "" }).verdict().footer.orderValue).toEqual({
      kind: "unknown",
    });
    const value = harness({ orderType: "limit", price: "20", sizeInput: "1" }).verdict().footer
      .orderValue;
    expect(value.kind === "value" && value.value.toFixed()).toBe("20");
  });

  // testnet 2026-09-28 对拍：官方现货市价 3 PURR 买卖同印 3 × mid；保护价只管上链与 $10 校验。
  it("市价单展示订单价值按 mid，$10 下限仍按保护价判", () => {
    // 0.52 × mid 20 = 10.4 ≥ 10，但卖单保护价 20 × 0.92 = 18.4 ⇒ 0.52 × 18.4 = 9.568 < 10。
    const probe = harness({ orderType: "market", sizeInput: "0.52" });
    const sell = probe.verdict("sell");
    expect(sell.footer.orderValue.kind === "value" && sell.footer.orderValue.value.toFixed()).toBe(
      "10.4",
    );
    expect(sell.reason?.code).toBe("belowMinNotional");
    expect(probe.verdict("buy").canSubmit).toBe(true);
  });

  it("滑点只对市价单适用", () => {
    expect(
      harness({ orderType: "limit", price: "20", sizeInput: "1" }).verdict().footer.slippage,
    ).toEqual({
      kind: "notApplicable",
    });
  });

  it("市价单无盘口 ⇒ unknown；有盘口 ⇒ 按吃档均价相对 mid", () => {
    expect(harness({ orderType: "market", sizeInput: "1" }).verdict().footer.slippage).toEqual({
      kind: "unknown",
    });
    const probe = harness(
      { orderType: "market", sizeInput: "2" },
      {
        input: {
          book: {
            bids: [{ px: "19.9", sz: "5" }],
            asks: [
              { px: "20", sz: "1" },
              { px: "20.2", sz: "1" },
            ],
          },
        },
      },
    );
    // 买 2：均价 (20 + 20.2) / 2 = 20.1 ⇒ |20.1 - 20| / 20 = 0.005。
    const buy = probe.verdict("buy").footer.slippage;
    expect(buy.kind === "value" && buy.value.toFixed()).toBe("0.005");
    const sell = probe.verdict("sell").footer.slippage;
    expect(sell.kind === "value" && sell.value.toFixed()).toBe("0.005");
  });
});

describe("字段派生", () => {
  it("fields.feeRates 跟随所选方向；TWAP 卖单协议上无 builder fee", () => {
    const feeRates = { takerRate: "0.0007", makerRate: "0.0004" };
    const sell = harness({ side: "sell" });
    sell.runtime.setConfirmationFeeRates(feeRates);
    expect(sell.runtime.read().fields.feeRates).toEqual({
      takerRate: "0.0012",
      makerRate: "0.0009",
    });
    const twap = harness({ side: "sell", orderType: "twap" });
    twap.runtime.setConfirmationFeeRates(feeRates);
    expect(twap.runtime.read().fields.feeRates).toEqual(feeRates);
  });

  // SIGLA-594：两个壳的摘要行读同一个锚点，不各自在渲染层重挑价源。
  it("referencePrice：Chase 取当前追价价", () => {
    const chase = harness({ orderType: "chase" }, { input: { chase: chaseInput() } });
    const fields = chase.runtime.read().fields;
    expect(fields.chasePrice).not.toBe("");
    expect(fields.referencePrice).toBe(fields.chasePrice);
  });

  it("referencePrice：限价档取限价、其余取 mid；缺 mid 诚实留空", () => {
    expect(harness({ orderType: "limit", price: "21" }).runtime.read().fields.referencePrice).toBe(
      "21",
    );
    expect(harness({ orderType: "twap" }).runtime.read().fields.referencePrice).toBe("20");
    expect(
      harness({ orderType: "market" }, { input: { mid: undefined } }).runtime.read().fields
        .referencePrice,
    ).toBe("");
  });

  // SIGLA-1139：Buy 的 % 反填分母——Market / TWAP 用 markPx，Limit 用限价，缺 markPx 为 0。
  describe("Buy maxSize 价基", () => {
    const priced = { mid: "66.035", markPx: "66.557", availableQuote: new BigNumber("232.61") };
    const maxOf = (draft: Partial<SpotOrderDraft>, input: TicketInputOverrides = priced) =>
      harness(draft, { input: { market, ...input } })
        .verdict("buy")
        .maxSize.toFixed();

    it("market / twap 按 markPx（不是 mid）", () => {
      expect(maxOf({ orderType: "market" })).toBe("3.49");
      expect(maxOf({ orderType: "twap" })).toBe("3.49");
    });

    it("limit 按限价", () => {
      expect(maxOf({ orderType: "limit", price: "66.035" })).toBe("3.52");
    });

    it("markPx 缺席：market / twap 为 0，不回退 mid", () => {
      const absent = { ...priced, markPx: undefined };
      expect(maxOf({ orderType: "market" }, absent)).toBe("0");
      expect(maxOf({ orderType: "twap" }, absent)).toBe("0");
    });

    it("参考价 / Order Value 仍按 mid", () => {
      const probe = harness({ orderType: "market", sizeInput: "1" }, { input: priced });
      expect(probe.runtime.read().fields.referencePrice).toBe("66.035");
      expect(probe.verdict().confirmation).toMatchObject({
        order: { kind: "market", referencePrice: "66.035" },
      });
    });
  });

  it("Scale verdict 只读取 scaleTif", () => {
    const verdict = harness({
      orderType: "scale",
      sizeInput: "3",
      scaleStartPrice: "10",
      scaleEndPrice: "12",
      scaleTotalOrders: "3",
      tif: "Ioc",
      scaleTif: "Alo",
    }).verdict();
    if (!verdict.canSubmit) throw new Error("expected submittable scale");
    expect(verdict.vars).toMatchObject({ kind: "scale", tif: "Alo" });
  });
});

function chaseInput(
  overrides: Partial<NonNullable<ResolveSpotOrderTicketInput["chase"]>> = {},
): NonNullable<ResolveSpotOrderTicketInput["chase"]> {
  return {
    bbo: { bid: new BigNumber("19.9"), ask: new BigNumber("20.1") },
    boundary: { enabled: false, unit: "percent", value: "" },
    sessions: [],
    otherActiveCount: 0,
    ...overrides,
  };
}
