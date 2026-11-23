import { describe, expect, it } from "vitest";

import { asAddress, safeBN } from "@sigla/shared-kernel";
import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { AccountSummary } from "../../../domain/entities/AccountSummary";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import type {
  OrderBasis,
  OrderDraft,
  OrderSide,
  OrderTypeTab,
} from "../../../domain/value-objects/orderDraftTypes";
import { createTicketCalculations } from "./createTicketCalculations";
import { resolveOrderTicket, type ResolvePerpsOrderTicketInput } from "./resolveOrderTicket";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function draft(tab: OrderTypeTab, basis: OrderBasis, side: OrderSide): OrderDraft {
  return {
    side,
    tab,
    orderBasis: basis,
    sizeInput: basis === "size" ? "1" : "",
    valueInput: basis === "value" ? "50000" : "",
    marginInput: basis === "margin" ? "1000" : "",
    price: tab === "market" || tab === "stopMarket" || tab === "twap" ? "" : "50000",
    triggerPrice: tab === "stopMarket" ? (side === "buy" ? "51000" : "49000") : "",
    tif: "Gtc",
    reduceOnly: false,
    tpsl: {
      enabled: false,
      tpTriggerPrice: "",
      slTriggerPrice: "",
      tpGain: "",
      slLoss: "",
      amountUnit: "%",
      tpInputSource: "trigger",
      slInputSource: "trigger",
    },
    twapRunningDays: "",
    twapRunningHours: "",
    twapRunningMinutes: "30",
    twapRandomize: false,
    twapAdvancedEnabled: false,
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
    scaleStartPrice: tab === "scale" ? "49000" : "",
    scaleEndPrice: tab === "scale" ? "51000" : "",
    scaleTotalOrders: tab === "scale" ? "2" : "",
    scaleSizeSkew: "1",
    trailingRetracement: "",
    trailingRetracementUnit: "percent",
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
  };
}

const tabs = ["limit", "market", "stopMarket", "scale", "twap", "chase"] as const;
const bases = ["size", "value", "margin"] as const;
const sides = ["buy", "sell"] as const;

function account(positions: ReadonlyArray<Position>): AccountSummary {
  return new AccountSummary({
    address: asAddress("0x1111111111111111111111111111111111111111"),
    accountValue: "1000",
    totalMarginUsed: "0",
    withdrawable: "1000",
    positions,
  });
}

describe("resolveOrderTicket", () => {
  it.each(
    tabs.flatMap((tab) => bases.flatMap((basis) => sides.map((side) => ({ tab, basis, side })))),
  )("$tab × $basis × $side 在 account/capacity 缺失时仍发布完整裁决", ({ tab, basis, side }) => {
    const ticket = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: draft(tab, basis, side),
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "unavailable" },
      mid: "50000",
      mark: "50000",
      chase: {
        activeCount: 0,
        hasActiveFor: () => false,
        boundaryFor: () => ({ boundaryPrice: "50000", distanceExceeded: false, valid: true }),
      },
    });
    const verdict = ticket[side];

    expect(ticket.fields).toMatchObject({ tab, orderBasis: basis, side });
    expect(ticket.fields.size).not.toBe("0");
    expect(verdict.reason?.code).not.toBe("insufficientMargin");
    expect(verdict.maxSize.toFixed()).toBe("0");
    if (tab !== "stopMarket") expect(verdict.canSubmit).toBe(true);
  });

  it("不可提交分支发布主原因而非 blocker 集合，并只在成功分支发布 vars", () => {
    const blocked = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: { ...draft("limit", "size", "buy"), sizeInput: "" },
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "unavailable" },
    }).buy;

    expect(blocked.canSubmit).toBe(false);
    expect("blockers" in blocked).toBe(false);
    if (blocked.canSubmit) throw new Error("Expected a blocked verdict");
    expect(blocked.reason).toEqual({ code: "missingSize", field: "size" });
    expect(blocked.button).toBe("attemptable");
    // 空必填尝试前不亮。
    expect(blocked.feedback.has("size")).toBe(false);
    expect("vars" in blocked).toBe(false);
  });

  it("把 Scale / TWAP / confirmation 金融派生收进 Order Ticket 投影", () => {
    const scale = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: draft("scale", "size", "buy"),
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "unavailable" },
      mid: "50000",
      mark: "50000",
      feeRates: { makerRate: "0.0001", takerRate: "0.0004" },
    });
    const twap = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: draft("twap", "size", "buy"),
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "unavailable" },
      mid: "50000",
      mark: "50000",
      feeRates: { makerRate: "0.0001", takerRate: "0.0004" },
    });

    expect(scale.fields.capabilities).toMatchObject({ isScale: true, showsTimeInForce: true });
    expect(scale.fields.scalePreview?.ladder.numberOfOrders).toBe(2);
    // Margin Required 不再是 scalePreview 平行投影，改读内核唯一 footer cell（SIGLA-1334）。
    const scaleMarginRequired = scale.buy.footer.marginRequired;
    expect(
      scaleMarginRequired.kind === "value"
        ? scaleMarginRequired.value.amount.toFixed()
        : scaleMarginRequired.kind,
    ).toBe("5000");
    expect(scale.buy.confirmation?.order).toMatchObject({
      kind: "scale",
      ladder: { numberOfOrders: 2 },
    });
    expect(twap.fields.capabilities).toMatchObject({ isTwap: true, showsTimeInForce: false });
    expect(twap.fields.twapPreview?.schedule).toMatchObject({ valid: true, totalMinutes: 30 });
    expect(twap.buy.confirmation?.order).toMatchObject({
      kind: "twap",
      trigger: null,
      priceBound: null,
    });
  });

  // 确认页的 TWAP 预估费用投影（锚点 referencePrice = mark ?? mid、费率恒 taker、全程 BigNumber）。
  // ⚠️ SIGLA-496 那条「表单摘要与确认页同金额」的接缝锁**已随口径变更退役**：表单摘要现在与官方
  // 一样印费率档而不是金额（`twapPreview` 不再带 `estimatedFee`），两处不再存在可对拍的同一个数。
  describe("TWAP 预估费用投影", () => {
    /** `null` = 该输入**显式缺席**（exactOptionalPropertyTypes 下不能写 `x: undefined`）。 */
    interface TwapTicketOverrides {
      readonly draftPatch?: Partial<OrderDraft>;
      readonly mark?: string | null;
      readonly mid?: string | null;
      readonly feeRates?: ResolvePerpsOrderTicketInput["feeRates"] | null;
    }

    function twapTicket({
      draftPatch,
      mark = "50000",
      mid = "50000",
      feeRates = { makerRate: "0.0001", takerRate: "0.0004" },
    }: TwapTicketOverrides = {}) {
      return resolveOrderTicket({
        isTradingModeAuthoritative: true,
        attempted: { buy: false, sell: false },
        draft: { ...draft("twap", "size", "buy"), ...draftPatch },
        market,
        leverage: 10,
        marginMode: "cross",
        maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
        accountReadState: { status: "unavailable" },
        ...(mid === null ? {} : { mid }),
        ...(mark === null ? {} : { mark }),
        ...(feeRates === null ? {} : { feeRates }),
      });
    }

    it("确认页按 taker 档给出金额", () => {
      const twap = twapTicket();
      // 1 BTC × 50,000 × 0.04% = 20 USDC。
      expect(twap.buy.confirmation?.fee.estimated?.toFixed()).toBe("20");
    });

    it("只有 mid、mark 还没到时锚点回落 mid，不塌成占位", () => {
      const twap = twapTicket({ mark: null, mid: "40000" });

      expect(twap.buy.confirmation?.fee.estimated?.toFixed()).toBe("16");
    });

    it("费率档随用户实际档位走，金额跟着换值", () => {
      const twap = twapTicket({ feeRates: { makerRate: "0.00015", takerRate: "0.00045" } });

      expect(twap.buy.confirmation?.fee.estimated?.toFixed()).toBe("22.5");
    });

    it.each([
      { name: "费率档未到", overrides: { feeRates: null } },
      { name: "mark / mid 全缺", overrides: { mark: null, mid: null } },
      { name: "数量为空", overrides: { draftPatch: { sizeInput: "" } } },
    ])("$name 时不伪造金额，留 undefined 交给 UI 印占位", ({ overrides }) => {
      const twap = twapTicket(overrides);

      expect(twap.buy.confirmation?.fee.estimated).toBeUndefined();
    });

    it("duration 越界只让 schedule 失效，既有 blocker 不变", () => {
      const twap = twapTicket({ draftPatch: { twapRunningMinutes: "1" } });

      expect(twap.fields.twapPreview?.schedule).toMatchObject({ valid: false, totalMinutes: 1 });
      expect(twap.buy.canSubmit).toBe(false);
      if (twap.buy.canSubmit) throw new Error("Expected a blocked verdict");
      expect(twap.buy.feedback.get("twapDuration")?.code).toBe("invalidTwapDuration");
    });
  });

  // 本单实际适用费率 = HL userFees + builder fee（testnet 实测 2026-09-28：taker 0.095% / maker 0.065%）。
  describe("本单适用费率（含 builder fee）", () => {
    const userFees = { makerRate: "0.00015", takerRate: "0.00045" };

    function ticketFor(
      tab: OrderTypeTab,
      draftPatch: Partial<OrderDraft> = {},
      calculations = createTicketCalculations(),
    ) {
      return resolveOrderTicket(
        {
          isTradingModeAuthoritative: true,
          attempted: { buy: false, sell: false },
          draft: { ...draft(tab, "size", "buy"), ...draftPatch },
          market,
          leverage: 10,
          marginMode: "cross",
          maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
          accountReadState: { status: "unavailable" },
          mid: "50000",
          mark: "50000",
          feeRates: userFees,
        },
        calculations,
      );
    }

    it("走 order action 的单：费率与确认页预估手续费都叠加 0.05% builder fee", () => {
      const limit = ticketFor("limit");

      expect(limit.fields.feeRates).toEqual({ takerRate: "0.00095", makerRate: "0.00065" });
      // 1 BTC × 50,000 × 0.095%（GTC 按 taker 档）= 47.5 USDC。
      expect(limit.buy.confirmation?.fee.estimated?.toFixed()).toBe("47.5");
    });

    it("ALO 按 maker 档叠加 builder fee", () => {
      const alo = ticketFor("limit", { tif: "Alo" });

      // 1 BTC × 50,000 × 0.065% = 32.5 USDC。
      expect(alo.buy.confirmation?.fee.estimated?.toFixed()).toBe("32.5");
    });

    it("TWAP 协议无 builder 字段：费率与预估手续费保持 HL 原值", () => {
      const twap = ticketFor("twap");

      expect(twap.fields.feeRates).toEqual(userFees);
      expect(twap.buy.confirmation?.fee.estimated?.toFixed()).toBe("22.5");
    });

    it("同为带 builder 的 tab 间切换复用同一费率对象，selector 引用稳定", () => {
      const calculations = createTicketCalculations();
      const limit = ticketFor("limit", {}, calculations);
      const marketTicket = ticketFor("market", {}, calculations);

      expect(marketTicket.fields.feeRates).toBe(limit.fields.feeRates);
    });
  });

  // 🔒 SIGLA-495 接缝锁：Scale 的 footer estimate 必须按逐腿阶梯自估，不得回落到 mark。
  // scale 不是限价 tab，修好之前 resolveReferencePrices 会把 buy/sell/cost 三价全钉到 markPrice，
  // 于是同一笔订单印成票面记录的 31.41 / 3.14。现在阶梯被坍缩成等价单笔喂给同一个 MarginService，
  // 名义额逐腿精确、同时保住净持仓 / reduce-only 的抵扣语义。
  const scaleFixtureMarket = new PerpMarket({
    coin: "BTC",
    assetIndex: 0,
    szDecimals: 5,
    maxLeverage: 40,
    onlyIsolated: false,
    isDelisted: false,
  });
  const scaleFixtureDraft = (overrides: Partial<OrderDraft> = {}): OrderDraft => ({
    ...draft("scale", "size", "sell"),
    sizeInput: "0.0004",
    scaleStartPrice: "90000",
    scaleEndPrice: "91000",
    scaleTotalOrders: "2",
    scaleSizeSkew: "1",
    trailingRetracement: "",
    trailingRetracementUnit: "percent",
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
    ...overrides,
  });
  const resolveScaleFixture = (
    overrides: Partial<OrderDraft> = {},
    accountReadState: ResolvePerpsOrderTicketInput["accountReadState"] = { status: "unavailable" },
  ) =>
    resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: scaleFixtureDraft(overrides),
      market: scaleFixtureMarket,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState,
      mid: "78525",
      mark: "78525",
      feeRates: { makerRate: "0.00015", takerRate: "0.00045" },
    });

  it("Scale 的 scalePreview / confirmation / footer estimate 三者同为逐腿阶梯真值", () => {
    const ticket = resolveScaleFixture();

    const preview = ticket.fields.scalePreview;
    if (!preview) throw new Error("Expected a Scale preview");
    expect(preview.ladder.numberOfOrders).toBe(2);
    expect(preview.ladder.suborders.map(({ size }) => size.toFixed(5))).toEqual([
      "0.00020",
      "0.00020",
    ]);
    expect(preview.ladder.totalNotional.toFixed(2)).toBe("36.20");
    expect(ticket.sell.confirmation?.orderValue?.toFixed(2)).toBe("36.20");

    // 反例：mark 口径是 31.41 / 3.14，footer estimate 一格都不许再落回它。
    expect(safeBN("0.0004").times("78525").toFixed(2)).toBe("31.41");
    const estimate = ticket.sell.footer.orderEstimate;
    expect(estimate?.notional.toFixed(2)).toBe("36.20");
    expect(estimate?.initialMarginDelta.toFixed(2)).toBe("3.62");
    const orderValue = ticket.sell.footer.orderValue;
    expect(orderValue.kind === "value" ? orderValue.value.toFixed(2) : orderValue.kind).toBe(
      "36.20",
    );
  });

  it("Scale reduce-only 仍按净持仓抵扣：纯减仓阶梯的初始保证金增量为 0", () => {
    const position = new Position({
      coin: "BTC",
      signedSize: "0.01",
      entryPrice: "90000",
      leverage: 10,
      marginMode: "cross",
    });
    const reducing = resolveScaleFixture(
      { reduceOnly: true },
      {
        status: "loaded",
        account: account([position]),
      },
    );

    // 名义额仍是阶梯真值；但这笔纯减仓不吃新保证金，增量为负（释放 36.20 ÷ 10）。
    expect(reducing.sell.footer.orderEstimate?.notional.toFixed(2)).toBe("36.20");
    expect(reducing.sell.footer.orderEstimate?.initialMarginDelta.toFixed(2)).toBe("-3.62");
    // footer `Margin Required` 格对 reduceOnly 恒 N/A（SIGLA-1334：Scale 摘要曾另算整条阶梯的全额
    // 正保证金 3.62，把减仓单说成「需占用保证金」，与官方 N/A 矛盾）。
    expect(reducing.sell.footer.marginRequired).toEqual({ kind: "notApplicable" });
  });

  it("发布当前 market 的 loaded-position 与 loaded-empty 快照", () => {
    const position = new Position({
      coin: "BTC",
      signedSize: "0.0558",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
    const loaded = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: draft("market", "size", "buy"),
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "loaded", account: account([position]) },
    });
    const empty = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: draft("market", "size", "buy"),
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "loaded", account: account([]) },
    });

    expect(loaded.fields.positionReadState).toEqual({ status: "loaded", market, position });
    expect(empty.fields.positionReadState).toEqual({
      status: "loaded",
      market,
      position: undefined,
    });
  });

  describe("持仓「未知」与「无」（SIG-183）", () => {
    const longPosition = () =>
      new Position({
        coin: "BTC",
        signedSize: "0.0558",
        entryPrice: "50000",
        leverage: 10,
        marginMode: "cross",
      });
    const base = {
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    } as const;
    const reduceOnlyDraft = () => ({ ...draft("limit", "size", "sell"), reduceOnly: true });

    it("同一份无仓账户：fresh = 无持仓，stale / lost = 未知，两者 positionReadState 不同", () => {
      const read = (positionFreshness?: "fresh" | "stale" | "lost") =>
        resolveOrderTicket({
          ...base,
          draft: draft("market", "size", "buy"),
          accountReadState: { status: "loaded", account: account([]) },
          ...(positionFreshness ? { positionFreshness } : {}),
        }).fields.positionReadState;

      expect(read("fresh")).toEqual({ status: "loaded", market, position: undefined });
      expect(read()).toEqual({ status: "loaded", market, position: undefined });
      expect(read("stale")).toEqual({ status: "unknown", market });
      expect(read("lost")).toEqual({ status: "unknown", market });
    });

    it("账户读取失败但带缓存且非 fresh：同样是未知；无缓存的 error 仍是 error", () => {
      const read = (accountReadState: ResolvePerpsOrderTicketInput["accountReadState"]) =>
        resolveOrderTicket({
          ...base,
          draft: draft("market", "size", "buy"),
          accountReadState,
          positionFreshness: "stale",
        }).fields.positionReadState;

      expect(read({ status: "error", cachedAccount: account([longPosition()]) })).toEqual({
        status: "unknown",
        market,
      });
      expect(read({ status: "error" })).toEqual({ status: "error", market });
      expect(read({ status: "loading" })).toEqual({ status: "loading", market });
    });

    it("同一份有仓账户：stale 时 position 不外露、reduce-only 可减量按 0 不放行；fresh 照常", () => {
      const read = (positionFreshness: "fresh" | "stale") =>
        resolveOrderTicket({
          ...base,
          draft: reduceOnlyDraft(),
          accountReadState: { status: "loaded", account: account([longPosition()]) },
          positionFreshness,
        });
      const fresh = read("fresh");
      const stale = read("stale");

      expect(fresh.fields.position).toBeDefined();
      expect(fresh.sell.maxSize.gt(0)).toBe(true);
      expect(stale.fields.position).toBeUndefined();
      expect(stale.fields.positionReadState).toEqual({ status: "unknown", market });
      expect(stale.sell.maxSize.toFixed()).toBe("0");
      expect(stale.sell.canSubmit).toBe(false);
    });

    it("reduce-only 数量占比不沿用持仓未知前缓存的结果（同一 calculations 实例）", () => {
      const calculations = createTicketCalculations();
      const acct = account([longPosition()]);
      // 同一份 draft / account 引用：只有新鲜度变，缓存键里其余项都不动。
      const sharedDraft = { ...reduceOnlyDraft(), sizeInput: "0.0279" };
      const read = (positionFreshness: "fresh" | "stale") =>
        resolveOrderTicket(
          {
            ...base,
            draft: sharedDraft,
            accountReadState: { status: "loaded", account: acct },
            positionFreshness,
          },
          calculations,
        ).fields.sizeRatio;

      expect(read("fresh")).toBe(50);
      expect(read("stale")).toBe(0);
    });

    it("HIP-3 市场未传 dexPosition 且持仓读模型非 fresh：未知，不是「无」", () => {
      const xyzMarket = new PerpMarket({
        coin: "xyz:TSLA",
        assetIndex: 100001,
        perpDex: "xyz",
        szDecimals: 3,
        maxLeverage: 10,
        onlyIsolated: true,
        isDelisted: false,
      });
      const read = (positionFreshness: "fresh" | "stale") =>
        resolveOrderTicket({
          ...base,
          market: xyzMarket,
          draft: draft("market", "size", "buy"),
          accountReadState: { status: "loaded", account: account([]) },
          positionFreshness,
        }).fields.positionReadState;

      expect(read("fresh")).toEqual({ status: "loaded", market: xyzMarket, position: undefined });
      expect(read("stale")).toEqual({ status: "unknown", market: xyzMarket });
    });

    it("持仓未知时 footer 强平价落「未知」，不按空仓给 N/A", () => {
      const zero = { ...draft("market", "size", "buy"), sizeInput: "" };
      const read = (positionFreshness: "fresh" | "stale") =>
        resolveOrderTicket({
          ...base,
          draft: zero,
          accountReadState: { status: "loaded", account: account([]) },
          positionFreshness,
        }).buy.footer.liquidationPrice;

      expect(read("fresh")).toEqual({ kind: "notApplicable" });
      expect(read("stale")).toEqual({ kind: "unknown" });
    });
  });

  it.each(["loading", "error", "unavailable"] as const)("%s 不伪装成 loaded-empty", (status) => {
    const ticket = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: draft("market", "size", "buy"),
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status },
    });

    expect(ticket.fields.positionReadState).toEqual({ status, market });
  });

  it("HIP-3 市场（SIGLA-1310）：主 DEX 账户无仓，position 改从 input.dexPosition 取", () => {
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
    const ticket = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: { ...draft("market", "size", "sell"), reduceOnly: true },
      market: xyzMarket,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      // 主 DEX 账户对这个 HIP-3 coin 永远查不到仓——哪怕非空也不该被当作仓位来源。
      accountReadState: { status: "loaded", account: account([]) },
      dexPosition: tsla,
    });

    expect(ticket.fields.position).toBe(tsla);
    expect(ticket.fields.positionReadState).toEqual({
      status: "loaded",
      market: xyzMarket,
      position: tsla,
    });
    // Reduce Only 上限按该 HIP-3 仓位算，不再因「查无仓」把上限钳成 0。
    expect(ticket.sell.maxSize.toFixed()).toBe("0.04");
  });

  it("HIP-3 市场 Reduce Only 卖 ≤ 持仓量：不再误报 reduceOnlyTooLarge（SIGLA-1310 回归）", () => {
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
    const sellReduceOnly = {
      ...draft("market", "size", "sell"),
      sizeInput: "0.02",
      reduceOnly: true,
    };

    // 回归前：resolveOrderTicket 内部仍走 account.findPosition（主 DEX，查无 HIP-3 仓），
    // reduce-only 可减量钳成 0 ⇒ 0.02 > 0 ⇒ 误报 reduceOnlyTooLarge，提交被挡。
    const broken = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: sellReduceOnly,
      market: xyzMarket,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "loaded", account: account([]) },
      mid: "378.48",
      mark: "378.48",
    });
    expect(broken.sell.canSubmit).toBe(false);
    expect(broken.sell.reason?.code).toBe("reduceOnlyTooLarge");

    // 回归后：喂上 dexPosition，0.02 ≤ 0.04 应正常放行。
    const fixed = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: sellReduceOnly,
      market: xyzMarket,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "loaded", account: account([]) },
      mid: "378.48",
      mark: "378.48",
      dexPosition: tsla,
    });
    expect(fixed.sell.canSubmit).toBe(true);
    expect(fixed.sell.reason).toBeNull();
  });

  it("同名 base 不同 DEX（ETH vs xyz:ETH）不串：HIP-3 market 不借主 DEX 的同名仓位", () => {
    const xyzEthMarket = new PerpMarket({
      coin: "xyz:ETH",
      assetIndex: 100002,
      perpDex: "xyz",
      szDecimals: 4,
      maxLeverage: 10,
      onlyIsolated: false,
      isDelisted: false,
    });
    const mainEth = new Position({
      coin: "ETH",
      signedSize: "1",
      entryPrice: "2500",
      leverage: 10,
      marginMode: "cross",
    });
    const xyzEth = new Position({
      coin: "xyz:ETH",
      signedSize: "2",
      entryPrice: "2500",
      leverage: 10,
      marginMode: "cross",
    });
    const ticket = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: { ...draft("market", "size", "sell"), reduceOnly: true },
      market: xyzEthMarket,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "loaded", account: account([mainEth]) },
      dexPosition: xyzEth,
    });

    expect(ticket.fields.position).toBe(xyzEth);
    expect(ticket.fields.position).not.toBe(mainEth);
    expect(ticket.sell.maxSize.toFixed()).toBe("2");
  });

  it("主 DEX 市场忽略 input.dexPosition：行为不受这个新字段影响（回归）", () => {
    const mainEth = new Position({
      coin: "ETH",
      signedSize: "1",
      entryPrice: "2500",
      leverage: 10,
      marginMode: "cross",
    });
    const unrelatedDexPosition = new Position({
      coin: "xyz:ETH",
      signedSize: "99",
      entryPrice: "2500",
      leverage: 10,
      marginMode: "cross",
    });
    const ethMarket = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    const ticket = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: { ...draft("market", "size", "sell"), reduceOnly: true },
      market: ethMarket,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "loaded", account: account([mainEth]) },
      dexPosition: unrelatedDexPosition,
    });

    expect(ticket.fields.position).toBe(mainEth);
    expect(ticket.sell.maxSize.toFixed()).toBe("1");
  });

  it("refetch error 只影响仓位展示状态，既有 ticket 计算仍消费缓存账户", () => {
    const position = new Position({
      coin: "BTC",
      signedSize: "0.0558",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
    const ticket = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: draft("market", "size", "buy"),
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "error", cachedAccount: account([position]) },
    });

    expect(ticket.fields.position).toBe(position);
    expect(ticket.fields.positionReadState).toEqual({ status: "error", market });
  });

  it("market 切换时 coin、精度来源与 Position 同属新快照", () => {
    const eth = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 50,
      onlyIsolated: false,
      isDelisted: false,
    });
    const positions = [
      new Position({
        coin: "BTC",
        signedSize: "0.12345",
        entryPrice: "50000",
        leverage: 10,
        marginMode: "cross",
      }),
      new Position({
        coin: "ETH",
        signedSize: "-0.0558",
        entryPrice: "2500",
        leverage: 10,
        marginMode: "cross",
      }),
    ];
    const accountReadState = { status: "loaded", account: account(positions) } as const;

    const before = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: draft("market", "size", "buy"),
      market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState,
    });
    const after = resolveOrderTicket({
      isTradingModeAuthoritative: true,
      attempted: { buy: false, sell: false },
      draft: draft("market", "size", "buy"),
      market: eth,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState,
    });

    expect(before.fields.positionReadState).toMatchObject({
      status: "loaded",
      market: { coin: "BTC", szDecimals: 3 },
      position: { coin: "BTC" },
    });
    expect(after.fields.positionReadState).toMatchObject({
      status: "loaded",
      market: { coin: "ETH", szDecimals: 4 },
      position: { coin: "ETH" },
    });
  });

  describe("TWAP Advanced（SIGLA-1134）", () => {
    const twapInput = (
      overrides: Partial<OrderDraft>,
      attempted: boolean,
      mark: string | null = "50000",
    ) => ({
      isTradingModeAuthoritative: true,
      attempted: { buy: attempted, sell: attempted },
      draft: {
        ...draft("twap", "size", "buy"),
        twapAdvancedEnabled: true,
        ...overrides,
      },
      market,
      leverage: 10,
      marginMode: "cross" as const,
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
      accountReadState: { status: "unavailable" } as const,
      ...(mark === null ? {} : { mid: mark, mark }),
    });

    it.each([
      ["buy", { twapMaxPrice: "49000" }], // Max < mark
      ["buy", { twapTriggerPrice: "51000", twapMaxPrice: "51000" }], // Max = Trigger
      ["sell", { twapMinPrice: "51000" }], // Min > mark
    ] as const)("%s 价格边界 dead-on-arrival：尝试前不亮、尝试后亮、始终拦截", (side, bound) => {
      const input = (attempted: boolean) =>
        twapInput(
          { ...draft("twap", "size", side), ...bound, twapAdvancedEnabled: true },
          attempted,
        );
      const before = resolveOrderTicket(input(false))[side];
      const after = resolveOrderTicket(input(true))[side];
      const field = side === "buy" ? "twapMaxPrice" : "twapMinPrice";

      for (const verdict of [before, after]) {
        expect(verdict.canSubmit).toBe(false);
        if (verdict.canSubmit) throw new Error("Expected a blocked verdict");
        expect(verdict.reason?.code).toBe("invalidTwapPriceBound");
        expect(verdict.button).toBe("attemptable");
      }
      expect(before.feedback.has(field)).toBe(false);
      expect(after.feedback.get(field)).toMatchObject({ code: "invalidTwapPriceBound" });
    });

    it.each([
      ["高于 mark", "51000", "above"],
      ["低于 mark", "49000", "below"],
      ["空值", "", null],
      ["非法", "abc", null],
      ["恰等于 mark", "50000", null],
    ] as const)("Trigger %s → twapTriggerRelation=%s", (_label, trigger, relation) => {
      expect(
        resolveOrderTicket(twapInput({ twapTriggerPrice: trigger }, false)).fields
          .twapTriggerRelation,
      ).toBe(relation);
    });

    it("mark 不可靠或未勾选时为 null", () => {
      expect(
        resolveOrderTicket(twapInput({ twapTriggerPrice: "51000" }, false, null)).fields
          .twapTriggerRelation,
      ).toBeNull();
      expect(
        resolveOrderTicket(
          twapInput({ twapTriggerPrice: "51000", twapAdvancedEnabled: false }, false),
        ).fields.twapTriggerRelation,
      ).toBeNull();
    });

    it("切到 limit 后隐藏的 Advanced 值不进 blockers / 必填字段", () => {
      const verdict = resolveOrderTicket(
        twapInput(
          { ...draft("limit", "size", "buy"), twapTriggerPrice: "abc", twapMaxPrice: "1" },
          true,
        ),
      ).buy;
      expect(verdict.canSubmit).toBe(true);
      expect(verdict.canSubmit && verdict.vars).not.toHaveProperty("priceBound");
    });
  });
});
