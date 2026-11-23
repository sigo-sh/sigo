import { describe, expect, it } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import { seedOrderTicketDraft } from "../ticket/orderTicketState";
import { PerpsOrderTicketRuntime } from "../ticket/PerpsOrderTicketRuntime";
import {
  classifyOrderReceipt,
  classifyOrderSubmissionOutcome,
  type OrderFeedbackCode,
  type OrderIntent,
  type PerpsOrderReceipt,
} from "./orderFeedback";
import type { OrderSubmissionOutcome } from "./OrderSubmitter";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 0,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const marketOrder: PlaceOrderVars = {
  kind: "market",
  market,
  side: "buy",
  size: "0.01",
  mid: "1930",
  slippageBps: 800,
};

const identity = {
  cloid: "0x00000000000000000000000000000001" as const,
  role: "single" as const,
  index: 0,
};

describe("classifyOrderSubmissionOutcome", () => {
  it.each([
    ["open", "open.filled"],
    ["close", "close.filled"],
    ["reverse", "reverse.filled"],
  ] satisfies ReadonlyArray<readonly [OrderIntent, string]>)(
    "%s 全成使用 direct ack 的实际成交量与均价",
    (intent, code) => {
      const outcome: OrderSubmissionOutcome = {
        status: "accepted",
        acceptance: "all",
        attempts: [
          {
            ...identity,
            status: "accepted",
            orderStatus: "filled",
            filledSize: "0.01",
            averagePrice: "1933.8",
          },
        ],
      };

      expect(classifyOrderSubmissionOutcome(intent, marketOrder, outcome)).toEqual({
        status: "accepted",
        finality: "filled",
        tone: "success",
        code,
        params: {
          coin: "ETH",
          side: "buy",
          size: "0.01",
          reqSize: "0.01",
          avgPx: "1933.8",
        },
      });
    },
  );

  it.each([
    ["open", "open.partial"],
    ["close", "close.partial"],
    ["reverse", "reverse.partial"],
  ] satisfies ReadonlyArray<readonly [OrderIntent, string]>)(
    "%s 部成保留请求量与实际成交量",
    (intent, code) => {
      const outcome: OrderSubmissionOutcome = {
        status: "accepted",
        acceptance: "all",
        attempts: [
          {
            ...identity,
            status: "accepted",
            orderStatus: "filled",
            filledSize: "0.006",
            averagePrice: "1933.8",
          },
        ],
      };

      expect(classifyOrderSubmissionOutcome(intent, marketOrder, outcome)).toMatchObject({
        tone: "success",
        code,
        params: { size: "0.006", reqSize: "0.01", avgPx: "1933.8" },
      });
    },
  );

  it.each([
    ["open", "open.resting"],
    ["close", "close.resting"],
  ] satisfies ReadonlyArray<readonly [OrderIntent, string]>)(
    "%s 限价单挂出保留委托价",
    (intent, code) => {
      const request: PlaceOrderVars = {
        kind: "limit",
        market,
        side: "sell",
        size: "0.02",
        price: "2000",
        tif: "Gtc",
      };
      const outcome: OrderSubmissionOutcome = {
        status: "accepted",
        acceptance: "all",
        attempts: [{ ...identity, status: "accepted", orderStatus: "open", oid: 42 }],
      };

      expect(classifyOrderSubmissionOutcome(intent, request, outcome)).toEqual({
        status: "accepted",
        finality: "working",
        tone: "success",
        code,
        params: { coin: "ETH", side: "sell", size: "0.02", price: "2000" },
      });
    },
  );

  it("带 TP/SL 的限价单按 parent 腿报终态（官方取首个 status，SIGLA-1070）", () => {
    const request: PlaceOrderVars = {
      kind: "limit",
      market,
      side: "buy",
      size: "0.02",
      price: "2000",
      tif: "Gtc",
      attachedTpsl: [{ kind: "tp", triggerPrice: "2100", limitPrice: "2100", isMarket: true }],
    };
    const outcome: OrderSubmissionOutcome = {
      status: "accepted",
      acceptance: "all",
      attempts: [
        { ...identity, role: "parent", status: "accepted", orderStatus: "open", oid: 42 },
        { ...identity, role: "tp", index: 1, status: "accepted", orderStatus: "accepted" },
      ],
    };

    expect(classifyOrderSubmissionOutcome("open", request, outcome)).toEqual({
      status: "accepted",
      finality: "working",
      tone: "success",
      code: "open.resting",
      params: { coin: "ETH", side: "buy", size: "0.02", price: "2000" },
    });
  });

  it("部分受理但主单已成交：终局报 filled（ADR-0204 决策 2）", () => {
    const outcome: OrderSubmissionOutcome = {
      status: "accepted",
      acceptance: "partial",
      attempts: [{ ...identity, status: "accepted", orderStatus: "filled" }],
    };

    expect(classifyOrderSubmissionOutcome("open", marketOrder, outcome)).toMatchObject({
      code: "submission.partial",
      finality: "filled",
    });
  });

  it("恢复结果缺少成交明细时只表达已受理", () => {
    const outcome: OrderSubmissionOutcome = {
      status: "accepted",
      acceptance: "all",
      attempts: [{ ...identity, status: "accepted", orderStatus: "filled" }],
    };

    expect(classifyOrderSubmissionOutcome("open", marketOrder, outcome)).toEqual({
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "open.accepted",
      params: { coin: "ETH" },
    });
  });

  it.each([
    [
      { status: "accepted", acceptance: "partial", attempts: [] },
      {
        status: "accepted",
        finality: "working",
        tone: "warning",
        code: "submission.partial",
        params: {},
      },
    ],
    [
      { status: "rejected", attempts: [], reason: "insufficient margin" },
      {
        status: "rejected",
        finality: "failed",
        tone: "error",
        code: "error",
        params: { error: "insufficient margin" },
      },
    ],
    [
      { status: "unknown", attempts: [] },
      {
        status: "unknown",
        finality: "failed",
        tone: "warning",
        code: "submission.unknown",
        params: {},
      },
    ],
  ] satisfies ReadonlyArray<readonly [OrderSubmissionOutcome, object]>)(
    "accepted partial / rejected / unknown 都返回闭合描述符",
    (outcome, expected) => {
      expect(classifyOrderSubmissionOutcome("open", marketOrder, outcome)).toEqual(expected);
    },
  );

  it("保留 TWAP、scale 与 trigger 的专属反馈", () => {
    const twap = classifyOrderSubmissionOutcome(
      "open",
      {
        kind: "twap",
        market,
        side: "sell",
        size: "0.05",
        minutes: 30,
        randomize: false,
      },
      { status: "accepted", acceptance: "all", attempts: [], twapId: 7 },
    );
    const scale = classifyOrderSubmissionOutcome(
      "open",
      {
        kind: "scale",
        market,
        side: "sell",
        size: "0.01",
        totalOrders: "2",
        startPrice: "1900",
        endPrice: "2100",
        sizeSkew: "1",
        tif: "Gtc",
      },
      {
        status: "accepted",
        acceptance: "partial",
        attempts: [
          { ...identity, role: "scaleChild", status: "accepted" },
          { ...identity, role: "scaleChild", index: 1, status: "rejected" },
        ],
      },
    );
    const trigger = classifyOrderSubmissionOutcome(
      "open",
      {
        kind: "trigger",
        market,
        side: "sell",
        size: "0.01",
        triggerPrice: "1800",
        limitPrice: "1656",
        isMarket: true,
        tpsl: "sl",
      },
      { status: "accepted", acceptance: "all", attempts: [{ ...identity, status: "accepted" }] },
    );

    expect(twap).toMatchObject({ tone: "success", code: "twap.started", params: { twapId: "7" } });
    expect(scale).toMatchObject({
      tone: "warning",
      code: "scale.placed",
      params: { count: "1", total: "2" },
    });
    expect(trigger).toMatchObject({
      tone: "success",
      code: "trigger.placed",
      params: { triggerPrice: "1800", tpsl: "sl", execution: "market" },
    });
  });

  it("trailingStop 受理成功时返回专属 code（对齐官方 trailing.stop.order.sent）", () => {
    const trailing = classifyOrderSubmissionOutcome(
      "close",
      {
        kind: "trailingStop",
        market,
        side: "sell",
        size: "0.01",
        retracement: { kind: "percent", percent: "20.0000%" },
        activationPrice: null,
      },
      { status: "accepted", acceptance: "all", attempts: [], oid: 99 },
    );

    expect(trailing).toEqual({
      status: "accepted",
      finality: "working",
      tone: "success",
      code: "trailing.placed",
      params: { coin: "ETH", side: "sell", size: "0.01" },
    });
  });

  describe("Scale 首腿立即成交（SIGLA-1333：官方终态取 wire 顺序首个非 error 腿）", () => {
    const scaleRequest: Extract<PlaceOrderVars, { kind: "scale" }> = {
      kind: "scale",
      market,
      side: "buy",
      size: "0.3",
      totalOrders: "3",
      startPrice: "1900",
      endPrice: "2100",
      sizeSkew: "1",
      tif: "Gtc",
    };

    it("首腿 filled 带完整成交明细 → 按该腿自身成交量/均价出 open.filled（不合并其余腿）", () => {
      const outcome: OrderSubmissionOutcome = {
        status: "accepted",
        acceptance: "all",
        attempts: [
          {
            ...identity,
            role: "scaleChild",
            index: 0,
            status: "accepted",
            orderStatus: "filled",
            filledSize: "0.1",
            averagePrice: "1933.8",
          },
          { ...identity, role: "scaleChild", index: 1, status: "accepted", orderStatus: "open" },
          { ...identity, role: "scaleChild", index: 2, status: "accepted", orderStatus: "open" },
        ],
      };

      expect(classifyOrderSubmissionOutcome("open", scaleRequest, outcome)).toEqual({
        status: "accepted",
        finality: "filled",
        tone: "success",
        code: "open.filled",
        params: {
          coin: "ETH",
          side: "buy",
          size: "0.1",
          reqSize: "0.1",
          avgPx: "1933.8",
        },
      });
    });

    it("首个受理腿 resting（即使后面腿已 filled）→ 仍为 scale.placed", () => {
      const outcome: OrderSubmissionOutcome = {
        status: "accepted",
        acceptance: "all",
        attempts: [
          { ...identity, role: "scaleChild", index: 0, status: "accepted", orderStatus: "open" },
          {
            ...identity,
            role: "scaleChild",
            index: 1,
            status: "accepted",
            orderStatus: "filled",
            filledSize: "0.1",
            averagePrice: "1933.8",
          },
        ],
      };

      expect(classifyOrderSubmissionOutcome("open", scaleRequest, outcome)).toMatchObject({
        tone: "success",
        code: "scale.placed",
        params: { count: "2", total: "2" },
      });
    });

    it("首个受理腿是 index 靠后的那条（前面腿被拒）→ 仍按 wire 顺序首个受理腿判定", () => {
      const outcome: OrderSubmissionOutcome = {
        status: "accepted",
        acceptance: "partial",
        attempts: [
          { ...identity, role: "scaleChild", index: 0, status: "rejected", reason: "oops" },
          {
            ...identity,
            role: "scaleChild",
            index: 1,
            status: "accepted",
            orderStatus: "filled",
            filledSize: "0.1",
            averagePrice: "1933.8",
          },
        ],
      };

      expect(classifyOrderSubmissionOutcome("close", scaleRequest, outcome)).toEqual({
        status: "accepted",
        finality: "filled",
        tone: "success",
        code: "close.filled",
        params: {
          coin: "ETH",
          side: "buy",
          size: "0.1",
          reqSize: "0.1",
          avgPx: "1933.8",
        },
      });
    });

    it("首腿 filled 但缺成交明细（恢复路径未对账出）→ 不伪造成交，仍为 scale.placed", () => {
      const outcome: OrderSubmissionOutcome = {
        status: "accepted",
        acceptance: "all",
        attempts: [
          { ...identity, role: "scaleChild", index: 0, status: "accepted", orderStatus: "filled" },
        ],
      };

      expect(classifyOrderSubmissionOutcome("open", scaleRequest, outcome)).toMatchObject({
        code: "scale.placed",
        params: { count: "1", total: "1" },
      });
    });

    it("首腿部分成交（成交量 < 该腿请求量）→ open.partial，reqSize 取该腿量而非总量", () => {
      const outcome: OrderSubmissionOutcome = {
        status: "accepted",
        acceptance: "all",
        attempts: [
          {
            ...identity,
            role: "scaleChild",
            index: 0,
            status: "accepted",
            orderStatus: "filled",
            filledSize: "0.05",
            averagePrice: "1933.8",
          },
        ],
      };

      expect(classifyOrderSubmissionOutcome("open", scaleRequest, outcome)).toEqual({
        status: "accepted",
        finality: "filled",
        tone: "success",
        code: "open.partial",
        params: {
          coin: "ETH",
          side: "buy",
          size: "0.05",
          reqSize: "0.1",
          avgPx: "1933.8",
        },
      });
    });
  });
});

describe("classifyOrderReceipt", () => {
  const agent = asAddress("0x2222222222222222222222222222222222222222");
  const rejected = (reason: string): OrderSubmissionOutcome => ({
    status: "rejected",
    attempts: [],
    reason,
  });
  const outcomeOf = (outcome: OrderSubmissionOutcome, signedBy: typeof agent | null = agent) =>
    ({ kind: "outcome", outcome, signedBy }) as const;

  it("chase 草稿的回包 / chase 已启动 → accepted + chase.placed", () => {
    const chaseVars = {
      kind: "chase" as const,
      market,
      side: "buy" as const,
      size: "0.01",
      boundaryPrice: null,
    };
    expect(classifyOrderReceipt(chaseVars, { kind: "chaseStarted", chaseId: "c1" })).toEqual({
      status: "accepted",
      finality: "working",
      tone: "success",
      code: "chase.placed",
      params: {},
    });
    expect(
      classifyOrderReceipt(chaseVars, outcomeOf({ status: "unknown", attempts: [] })).code,
    ).toBe("chase.placed");
  });

  it("intent 缺省按 reduceOnly 取 close / open，显式 intent 优先", () => {
    const filled: OrderSubmissionOutcome = {
      status: "accepted",
      acceptance: "all",
      attempts: [
        {
          ...identity,
          status: "accepted",
          orderStatus: "filled",
          filledSize: "0.01",
          averagePrice: "1933.8",
        },
      ],
    };
    const reduceOnly = { ...marketOrder, reduceOnly: true };
    expect(classifyOrderReceipt(marketOrder, outcomeOf(filled)).code).toBe("open.filled");
    expect(classifyOrderReceipt(reduceOnly, outcomeOf(filled)).code).toBe("close.filled");
    expect(classifyOrderReceipt(marketOrder, outcomeOf(filled), { intent: "reverse" }).code).toBe(
      "reverse.filled",
    );
  });

  it("缺失钱包与本次签名 agent 同址 → agent.invalid + 自愈 effect，保留原文", () => {
    const reason = `User or API Wallet ${agent} does not exist.`;
    expect(classifyOrderReceipt(marketOrder, outcomeOf(rejected(reason)))).toEqual({
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "agent.invalid",
      params: { error: reason },
      effect: { kind: "invalidateAgent", agentAddress: agent },
    });
  });

  it("缺失钱包是别的地址（如主账户未激活）→ 普通拒单，不自愈", () => {
    const other = "0x3333333333333333333333333333333333333333";
    const receipt = classifyOrderReceipt(
      marketOrder,
      outcomeOf(rejected(`User or API Wallet ${other} does not exist.`)),
    );
    expect(receipt.code).toBe("error");
    expect(receipt.effect).toBeUndefined();
  });

  it("builder fee 授权被外部撤销 → builder.unapproved + 刷新授权 effect（与是否知道签名者无关）", () => {
    const reason = "order 0: Builder fee has not been approved.";
    for (const signedBy of [agent, null]) {
      expect(classifyOrderReceipt(marketOrder, outcomeOf(rejected(reason), signedBy))).toEqual({
        status: "rejected",
        finality: "failed",
        tone: "error",
        code: "builder.unapproved",
        params: { error: reason },
        effect: { kind: "refreshAuthorization" },
      });
    }
  });

  it("HL 明确 agent invalid → agent.invalid；签名者未知时不产出判定", () => {
    const outcome = rejected("Agent is invalid or expired");
    expect(classifyOrderReceipt(marketOrder, outcomeOf(outcome)).code).toBe("agent.invalid");
    expect(classifyOrderReceipt(marketOrder, outcomeOf(outcome, null))).toEqual({
      status: "rejected",
      finality: "failed",
      tone: "error",
      code: "error",
      params: { error: "Agent is invalid or expired" },
    });
  });

  it.each([
    [{ kind: "offline" }, { status: "notSent", code: "submission.offline" }],
    [{ kind: "unavailable" }, { status: "notSent", code: "submission.notSent" }],
    [
      { kind: "failed", failure: "preDispatch", message: "signing failed" },
      { status: "notSent", code: "submission.notSent", params: { error: "signing failed" } },
    ],
    [
      { kind: "failed", failure: "rejected", message: "Insufficient margin to place order." },
      { status: "rejected", code: "error" },
    ],
    [
      { kind: "failed", failure: "ambiguous", message: "Failed to fetch" },
      { status: "unknown", code: "submission.unknown" },
    ],
  ] as const)("提交路径结果 %o → %o", (result, expected) => {
    expect(classifyOrderReceipt(marketOrder, result)).toMatchObject(expected);
  });
});

describe("回执终局（finality）：全部 code 表驱动（ADR-0204 决策 2）", () => {
  const agent = asAddress("0x2222222222222222222222222222222222222222");
  const limitOrder: PlaceOrderVars = {
    kind: "limit",
    market,
    side: "buy",
    size: "0.02",
    price: "2000",
    tif: "Gtc",
  };
  const filledAttempt = (filledSize: string) => ({
    ...identity,
    status: "accepted" as const,
    orderStatus: "filled",
    filledSize,
    averagePrice: "1933.8",
  });
  const accepted = (
    attempts: OrderSubmissionOutcome["attempts"],
    extra: { readonly twapId?: number; readonly oid?: number } = {},
  ): OrderSubmissionOutcome => ({ status: "accepted", acceptance: "all", attempts, ...extra });
  const outcome = (vars: PlaceOrderVars, result: OrderSubmissionOutcome, intent?: OrderIntent) =>
    classifyOrderReceipt(
      vars,
      { kind: "outcome", outcome: result, signedBy: agent },
      intent === undefined ? {} : { intent },
    );
  const rejectedWith = (reason: string) =>
    outcome(marketOrder, { status: "rejected", attempts: [], reason });

  /** `submit(side)` 对不可提交草稿的答复由票据 runtime 发出（未发请求），不经分类器。 */
  async function blockedTicketReceipt(): Promise<PerpsOrderReceipt> {
    const runtime = new PerpsOrderTicketRuntime({
      identity: "finality-table:ETH",
      read: () => ({
        market,
        leverage: 10,
        marginMode: "cross",
        isTradingModeAuthoritative: true,
        maxSlippageBps: 800,
        accountReadState: { status: "unavailable" },
        mid: "1930",
        mark: "1930",
      }),
      execute: () => Promise.reject(new Error("blocked draft never executes")),
    });
    const stop = runtime.activate();
    try {
      seedOrderTicketDraft({ tab: "market", sizeInput: "" }, market.coin);
      const result = await runtime.controller.submit("buy");
      if (!("finality" in result)) throw new Error("expected a perps receipt");
      return result;
    } finally {
      stop();
    }
  }

  // Record 穷尽：新增 code 不补一行即编译失败。
  const table: Record<
    OrderFeedbackCode,
    {
      readonly status: PerpsOrderReceipt["status"];
      readonly finality: PerpsOrderReceipt["finality"];
      readonly receipt: () => PerpsOrderReceipt | Promise<PerpsOrderReceipt>;
    }
  > = {
    "open.filled": {
      status: "accepted",
      finality: "filled",
      receipt: () => outcome(marketOrder, accepted([filledAttempt("0.01")])),
    },
    "open.partial": {
      status: "accepted",
      finality: "filled",
      receipt: () => outcome(marketOrder, accepted([filledAttempt("0.006")])),
    },
    "open.resting": {
      status: "accepted",
      finality: "working",
      receipt: () =>
        outcome(
          limitOrder,
          accepted([{ ...identity, status: "accepted", orderStatus: "open", oid: 1 }]),
        ),
    },
    "open.accepted": {
      status: "accepted",
      finality: "working",
      receipt: () =>
        outcome(
          marketOrder,
          accepted([{ ...identity, status: "accepted", orderStatus: "accepted" }]),
        ),
    },
    "close.filled": {
      status: "accepted",
      finality: "filled",
      receipt: () => outcome(marketOrder, accepted([filledAttempt("0.01")]), "close"),
    },
    "close.partial": {
      status: "accepted",
      finality: "filled",
      receipt: () => outcome(marketOrder, accepted([filledAttempt("0.006")]), "close"),
    },
    "close.resting": {
      status: "accepted",
      finality: "working",
      receipt: () =>
        outcome(
          limitOrder,
          accepted([{ ...identity, status: "accepted", orderStatus: "open", oid: 1 }]),
          "close",
        ),
    },
    "reverse.filled": {
      status: "accepted",
      finality: "filled",
      receipt: () => outcome(marketOrder, accepted([filledAttempt("0.01")]), "reverse"),
    },
    "reverse.partial": {
      status: "accepted",
      finality: "filled",
      receipt: () => outcome(marketOrder, accepted([filledAttempt("0.006")]), "reverse"),
    },
    "twap.started": {
      status: "accepted",
      finality: "working",
      receipt: () =>
        outcome(
          { kind: "twap", market, side: "sell", size: "0.05", minutes: 30, randomize: false },
          accepted([], { twapId: 7 }),
        ),
    },
    "scale.placed": {
      status: "accepted",
      finality: "working",
      receipt: () =>
        outcome(
          {
            kind: "scale",
            market,
            side: "sell",
            size: "0.01",
            totalOrders: "2",
            startPrice: "1900",
            endPrice: "2100",
            sizeSkew: "1",
            tif: "Gtc",
          },
          accepted([
            { ...identity, role: "scaleChild", status: "accepted", orderStatus: "open", oid: 1 },
            {
              ...identity,
              role: "scaleChild",
              index: 1,
              status: "accepted",
              orderStatus: "open",
              oid: 2,
            },
          ]),
        ),
    },
    "trigger.placed": {
      status: "accepted",
      finality: "working",
      receipt: () =>
        outcome(
          {
            kind: "trigger",
            market,
            side: "sell",
            size: "0.01",
            triggerPrice: "1800",
            limitPrice: "1656",
            isMarket: true,
            tpsl: "sl",
          },
          accepted([{ ...identity, status: "accepted" }]),
        ),
    },
    "trailing.placed": {
      status: "accepted",
      finality: "working",
      receipt: () =>
        outcome(
          {
            kind: "trailingStop",
            market,
            side: "sell",
            size: "0.01",
            retracement: { kind: "percent", percent: "20.0000%" },
            activationPrice: null,
          },
          accepted([], { oid: 99 }),
          "close",
        ),
    },
    "submission.partial": {
      status: "accepted",
      finality: "working",
      receipt: () =>
        outcome(marketOrder, {
          status: "accepted",
          acceptance: "partial",
          attempts: [{ ...identity, status: "accepted", orderStatus: "accepted" }],
        }),
    },
    "submission.unknown": {
      status: "unknown",
      finality: "failed",
      receipt: () => outcome(marketOrder, { status: "unknown", attempts: [] }),
    },
    "submission.offline": {
      status: "notSent",
      finality: "failed",
      receipt: () => classifyOrderReceipt(marketOrder, { kind: "offline" }),
    },
    "submission.notSent": {
      status: "notSent",
      finality: "failed",
      receipt: () => classifyOrderReceipt(marketOrder, { kind: "unavailable" }),
    },
    "ticket.blocked": {
      status: "notSent",
      finality: "failed",
      receipt: blockedTicketReceipt,
    },
    "chase.placed": {
      status: "accepted",
      finality: "working",
      receipt: () =>
        classifyOrderReceipt(
          { kind: "chase", market, side: "buy", size: "0.01", boundaryPrice: null },
          { kind: "chaseStarted", chaseId: "c1" },
        ),
    },
    "agent.invalid": {
      status: "rejected",
      finality: "failed",
      receipt: () => rejectedWith(`User or API Wallet ${agent} does not exist.`),
    },
    "builder.unapproved": {
      status: "rejected",
      finality: "failed",
      receipt: () => rejectedWith("order 0: Builder fee has not been approved."),
    },
    error: {
      status: "rejected",
      finality: "failed",
      receipt: () => rejectedWith("Insufficient margin to place order."),
    },
  };

  it.each(Object.entries(table))("%s → %o", async (code, row) => {
    const receipt = await row.receipt();
    expect({ code: receipt.code, status: receipt.status, finality: receipt.finality }).toEqual({
      code,
      status: row.status,
      finality: row.finality,
    });
  });
});
