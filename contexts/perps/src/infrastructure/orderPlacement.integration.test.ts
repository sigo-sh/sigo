/**
 * 下单管线组合测试：draft/直参 → 下单票裁决（视用例）→ OrderSubmitter.submitBatch
 * → PerpsOrderSubmissionWriter → fake ExchangeClient（回放 HL /exchange 响应）→ 结果三分 + OrderSession 终态。
 *
 * 覆盖批量写路径：全部平仓（跨币 N 单）、持仓 TP/SL（positionTpsl）、WS 断线 reconcile、
 * application 层 blocker 短路；传输失败按 cloid 回读（不当拒绝）、部分腿被拒仍保留其余腿受理。
 * 直发 limit/market/trigger/attached-TP/SL 单（原 `usePlaceOrder.mutationFn` 镜像）的
 * 组合覆盖随 `usePlaceOrder` 一并退役——那条写路径已零消费者，活路径是
 * `useOrderTicket → OrderSubmitter → PerpsOrderSubmissionWriter`，其组合覆盖归各自测试。
 *
 * fixture 为手工构造，shape 以 HL 官方文档为准（协议回归基线，HL schema 变更时此处先红）：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order
 * （statuses: resting{oid} / filled{oid,totalSz,avgPx} / error:string）
 */
import { ApiRequestError, type ExchangeClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import {
  HyperliquidTransport,
  wireOpenOrdersReconcile,
  type Address,
  type Cloid,
  type CloidGenerator,
  type NetworkConfig,
} from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";
import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { SlidingWindowOrderRecoveryRateBudget } from "../application/order/submit/OrderRecoveryRateBudget";
import {
  OrderSubmitter,
  type OrderAuthority,
  type OrderBatchEntry,
} from "../application/order/submit/OrderSubmitter";
import { probeTicket } from "../application/order/ticket/__fixtures__/ticketProbe";
import { OrderSession } from "../domain/entities/OrderSession";
import { PerpMarket } from "../domain/entities/PerpMarket";
import type { OrderDraft } from "../domain/value-objects/orderDraftTypes";
import { PerpsOrderSubmissionWriter } from "./exchange/PerpsOrderSubmissionWriter";
import { PerpsSubscriptionRepository } from "./PerpsSubscriptionRepository";
import { systemOrderRecoveryScheduler } from "./SystemOrderRecoveryScheduler";

const BUILDER_ADDR = "0x1111111111111111111111111111111111111111";
const BUILDER_FEE_TENTHS_BP = 10;

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 3,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

/** 确定性 cloid 生成（128-bit hex，OrderSession 协议 VO 形态）。 */
function makeCloidGen(): CloidGenerator {
  let n = 0;
  return { next: () => `0x${String(++n).padStart(32, "0")}` as Cloid };
}

function makeHarness(
  orderResponse: unknown,
  read: (cloid: Cloid) => Promise<OrderAuthority> = async () => ({ status: "unknownOid" }),
) {
  const order =
    orderResponse instanceof Error
      ? vi.fn().mockRejectedValue(orderResponse)
      : vi.fn().mockResolvedValue(orderResponse);
  const client = { order } as unknown as ExchangeClient;
  const network = {
    getBuilderAddress: () => BUILDER_ADDR,
    getBuilderFeeTenthsOfBp: () => BUILDER_FEE_TENTHS_BP,
  } as unknown as NetworkConfig;
  const session = new OrderSession({ cloidGen: makeCloidGen() });
  const statusReader = { read: vi.fn(read) };
  const submitter = new OrderSubmitter({
    session,
    writer: new PerpsOrderSubmissionWriter({
      client,
      network,
      dispatchL1: { dispatch: () => Promise.reject(new Error("unused")) },
      agentAddress: "0x2222222222222222222222222222222222222222" as Address,
    }),
    statusReader,
    scheduler: systemOrderRecoveryScheduler,
    rateBudget: new SlidingWindowOrderRecoveryRateBudget({ maxWeight: 120, windowMs: 60_000 }),
    recovery: { queryScheduleMs: [0], maxConcurrency: 2, deadlineMs: 3_000, queryWeight: 2 },
  });
  return { submitter, session, order, statusReader };
}

function closeLeg(
  patch: Partial<OrderBatchEntry> & Pick<OrderBatchEntry, "market" | "side" | "size" | "price">,
): OrderBatchEntry {
  return { reduceOnly: true, type: { kind: "limit", tif: "FrontendMarket" }, ...patch };
}

/** 完整草稿模板（与 useOrderDraft INITIAL 同形），按用例 patch。 */
function draft(patch: Partial<OrderDraft>): OrderDraft {
  return {
    side: "buy",
    tab: "limit",
    orderBasis: "size",
    sizeInput: "",
    valueInput: "",
    marginInput: "",
    price: "",
    triggerPrice: "",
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
    scaleStartPrice: "",
    scaleEndPrice: "",
    scaleTotalOrders: "",
    scaleSizeSkew: "1",
    trailingRetracement: "",
    trailingRetracementUnit: "percent",
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
    ...patch,
  };
}

// —— HL /exchange 响应 fixture（doc 同文件头）——
const RESTING_RESPONSE = {
  response: { data: { statuses: [{ resting: { oid: 77 } }] } },
};

describe("持仓 TP/SL 下单流：whole-position market TP → positionTpsl trigger", () => {
  it("整仓 Market TP 提交为 reduceOnly trigger order，并注入 positionTpsl grouping / builder / cloid", async () => {
    const { submitter, session, order } = makeHarness(RESTING_RESPONSE);

    const outcome = await submitter.submitBatch({
      grouping: "positionTpsl",
      entries: [
        {
          market,
          side: "sell",
          size: "0",
          price: "59400",
          reduceOnly: true,
          type: { kind: "trigger", triggerPrice: "66000", isMarket: true, tpsl: "tp" },
        },
      ],
    });
    const [result] = outcome.attempts;
    if (result === undefined) throw new Error("Expected one TP/SL result");

    // TP/SL 触发单字段语义见 HL exchange endpoint；TP/SL 用 mark price 触发：
    // https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl
    expect(order).toHaveBeenCalledWith({
      orders: [
        {
          a: 3,
          b: false,
          p: "59400",
          s: "0",
          r: true,
          c: result.cloid,
          t: { trigger: { isMarket: true, triggerPx: "66000", tpsl: "tp" } },
        },
      ],
      grouping: "positionTpsl",
      builder: { b: BUILDER_ADDR, f: BUILDER_FEE_TENTHS_BP },
    });

    expect(outcome).toMatchObject({ status: "accepted", acceptance: "all" });
    expect(result).toMatchObject({ role: "tp", status: "accepted", orderStatus: "open", oid: 77 });
    expect(session.get(result.cloid)).toMatchObject({ coin: "BTC", status: "open", oid: 77 });
  });

  it("传输态不明 → 不当拒绝：按 cloid 回读，读到挂单即受理", async () => {
    const { submitter, session, statusReader } = makeHarness(
      new Error("Failed to fetch"),
      async () => ({ status: "existing", orderStatus: "open", oid: 91 }),
    );
    const outcome = await submitter.submitBatch({
      grouping: "positionTpsl",
      entries: [
        {
          market,
          side: "sell",
          size: "0",
          price: "59400",
          reduceOnly: true,
          type: { kind: "trigger", triggerPrice: "66000", isMarket: true, tpsl: "sl" },
        },
      ],
    });

    const cloid = `0x${"1".padStart(32, "0")}` as Cloid;
    expect(statusReader.read).toHaveBeenCalledWith(cloid);
    expect(outcome).toMatchObject({ status: "accepted", acceptance: "all" });
    expect(session.get(cloid)).toMatchObject({ status: "open", oid: 91 });
  });
});

describe("全部平仓流：跨币 N 单批量单签 → 逐单状态回填", () => {
  const ethMarket = new PerpMarket({
    coin: "ETH",
    assetIndex: 5,
    szDecimals: 2,
    maxLeverage: 25,
    onlyIsolated: false,
    isDelisted: false,
  });

  it("一个 order action 含 N 单（各自 assetIndex/tick·lot）、grouping na、builder；逐单落终态", async () => {
    const MULTI_RESPONSE = {
      response: {
        data: {
          statuses: [
            { filled: { oid: 88, totalSz: "1", avgPx: "47500" } },
            { error: "Order must have minimum value of $10." },
          ],
        },
      },
    };
    const { submitter, session, order } = makeHarness(MULTI_RESPONSE);

    const outcome = await submitter.submitBatch({
      grouping: "na",
      entries: [
        closeLeg({ market, side: "sell", size: "1", price: "47500" }),
        closeLeg({
          market: ethMarket,
          side: "buy",
          size: "2",
          price: "3150",
          type: { kind: "limit", tif: "Gtc" },
        }),
      ],
    });

    // 一次签名、N 单同 action：字段语义见 HL exchange endpoint（place-an-order）
    const sent = order.mock.calls[0]![0] as {
      orders: ReadonlyArray<Record<string, unknown>>;
      grouping: string;
      builder: unknown;
    };
    expect(sent.orders).toHaveLength(2);
    expect(sent.orders[0]).toMatchObject({
      a: 3,
      b: false,
      p: "47500",
      s: "1",
      r: true,
      t: { limit: { tif: "FrontendMarket" } },
    });
    expect(sent.orders[1]).toMatchObject({
      a: 5,
      b: true,
      p: "3150",
      s: "2",
      r: true,
      t: { limit: { tif: "Gtc" } },
    });
    expect(sent.grouping).toBe("na");
    expect(sent.builder).toEqual({ b: BUILDER_ADDR, f: BUILDER_FEE_TENTHS_BP });

    // 逐单独立成败：filled → 终态 filled；error → rejected（保留记录，不再 in-flight）
    expect(outcome).toMatchObject({ status: "accepted", acceptance: "partial" });
    const [filled, rejected] = outcome.attempts;
    expect(filled).toMatchObject({ status: "accepted", orderStatus: "filled", oid: 88 });
    expect(rejected).toMatchObject({ status: "rejected" });
    expect(session.get(filled!.cloid)?.status).toBe("filled");
    expect(session.get(rejected!.cloid)?.status).toBe("rejected");
    expect(session.inFlight()).toHaveLength(0);
  });

  it("SDK 因任一腿 error 抛 ApiRequestError 时仍按逐腿 statuses 落终态（已平的仓不报失败）", async () => {
    const error = new ApiRequestError(
      {
        status: "ok",
        response: {
          type: "order",
          data: {
            statuses: [
              { filled: { oid: 88, totalSz: "1", avgPx: "47500" } },
              { error: "Reduce only order would increase position." },
            ],
          },
        },
      } as never,
      "Order rejected",
    );
    const { submitter } = makeHarness(error);

    const outcome = await submitter.submitBatch({
      grouping: "na",
      entries: [
        closeLeg({ market, side: "sell", size: "1", price: "47500" }),
        closeLeg({ market: ethMarket, side: "buy", size: "2", price: "3150" }),
      ],
    });

    expect(outcome).toMatchObject({ status: "accepted", acceptance: "partial" });
    expect(outcome.attempts.map((attempt) => attempt.status)).toEqual(["accepted", "rejected"]);
  });

  it("空批 no-op（不碰 client、不登记 cloid）", async () => {
    const { submitter, session, order } = makeHarness(RESTING_RESPONSE);
    expect(await submitter.submitBatch({ grouping: "na", entries: [] })).toEqual({
      status: "rejected",
      attempts: [],
      requestSent: false,
    });
    expect(order).not.toHaveBeenCalled();
    expect(session.inFlight()).toHaveLength(0);
  });

  it("传输态不明且回读无结论 → unknown（不标 rejected，单子仍待对账）", async () => {
    const { submitter, session } = makeHarness(new Error("network down"));
    const outcome = await submitter.submitBatch({
      grouping: "na",
      entries: [closeLeg({ market, side: "sell", size: "1", price: "47500" })],
    });
    const cloid = `0x${"1".padStart(32, "0")}` as Cloid;
    expect(outcome.status).toBe("unknown");
    expect(session.get(cloid)?.status).toBe("unknown");
  });

  it("任一腿序列化非法 → 整批不发、不留残 cloid", async () => {
    const { submitter, session, order } = makeHarness(RESTING_RESPONSE);
    const outcome = submitter.submitBatch({
      grouping: "na",
      entries: [
        closeLeg({ market, side: "sell", size: "1", price: "47500" }),
        closeLeg({ market: ethMarket, side: "buy", size: "2", price: "3150.123456" }),
      ],
    });
    await expect(outcome).rejects.toMatchObject({ kind: "preDispatch" });
    expect(order).not.toHaveBeenCalled();
    expect(session.inFlight()).toHaveLength(0);
  });
});

describe("断线 reconcile 流：openOrders 原始帧 → decode → OrderSession", () => {
  const ADDR = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;

  /**
   * 最小 openOrders 帧条目（shape 对齐 HL frontendOpenOrders / WS openOrders channel）：
   * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-open-orders-with-additional-frontend-info
   */
  function sdkOpenOrder(cloid: Cloid, oid: number) {
    return {
      oid,
      cloid,
      coin: "BTC",
      side: "B",
      limitPx: "60000",
      sz: "0.5",
      origSz: "0.5",
      timestamp: 1700000000000,
      orderType: "Limit",
      triggerCondition: "N/A",
      triggerPx: "0",
    };
  }

  it("已 ack 单不在快照 → 出清；快照内 open 与未 ack 的 pending 保留", async () => {
    const { submitter, session } = makeHarness(RESTING_RESPONSE);

    // 两笔下单均 resting → open（走批量提交入口）
    const batch = {
      grouping: "na" as const,
      entries: [
        closeLeg({
          market,
          side: "buy",
          size: "0.5",
          price: "60000",
          reduceOnly: false,
          type: { kind: "limit", tif: "Gtc" },
        }),
      ],
    };
    const [r1] = (await submitter.submitBatch(batch)).attempts;
    const [r2] = (await submitter.submitBatch(batch)).attempts;
    if (!r1 || !r2) throw new Error("Expected two submit results");
    // 第三笔停在 register→响应窗口（pending，服务端尚无认知）
    const pending = session.register("BTC");
    expect(session.inFlight()).toHaveLength(3);

    // WS 侧走真 decode 管线：真 transport + 共享 FakeSubscriptionClient 灌原始帧
    const fake = new FakeSubscriptionClient();
    const sub = new PerpsSubscriptionRepository(new HyperliquidTransport(), fake.client);
    const unsub = wireOpenOrdersReconcile(sub, ADDR, session);

    // 服务端快照只含 r2（r1 在断线期间已成交/被撤）
    // dex: ALL_DEXS（SIGLA-1290）——不传就对不上 openOrdersChannel.open 注册的 channel key。
    fake.push(
      "openOrders",
      { user: ADDR, dex: "ALL_DEXS" },
      { orders: [sdkOpenOrder(r2.cloid, 88)] },
    );

    expect(session.get(r1.cloid)).toBeUndefined(); // open 不在快照 → 出清
    expect(session.get(r2.cloid)?.status).toBe("open"); // 在快照 → 保留
    expect(session.get(pending.cloid)?.status).toBe("pending"); // 快照对 pending 无权威 → 保留
    expect(session.inFlight()).toHaveLength(2);

    unsub();
  });
});

describe("下单流：blocker 在 application 层截停", () => {
  it("非法 lot（szDecimals=3 下 0.0001）→ canSubmit=false，流根本到不了 ExchangeClient", () => {
    const { order } = makeHarness(RESTING_RESPONSE);

    const { verdict } = probeTicket(draft({ sizeInput: "0.0001", price: "60000" }), {
      canUseTradingMode: true,
      market,
      leverage: 5,
      marginMode: "cross",
      maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    });

    expect(verdict.canSubmit).toBe(false);
    expect(verdict.reason).toEqual({ code: "invalidSizeLot", field: "size" });
    expect("vars" in verdict).toBe(false);
    expect(order).not.toHaveBeenCalled();
  });
});
