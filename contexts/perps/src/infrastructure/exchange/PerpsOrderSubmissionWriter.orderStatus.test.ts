/**
 * Characterization：钉住 PerpsOrderSubmissionWriter（下单主路径）对 HL `/exchange` order 回执的
 * 现有解读语义——逐腿 status → `DirectOrderResult | undefined`（undefined = 交 OrderSubmitter 走恢复），
 * 以及 SDK 把含 error 腿的 bulk ack 包成 `ApiRequestError` 时的逐腿回收。
 * 抛错三分归 kernel `classifyL1ActionFailure`（其单测已覆盖），此处只验 writer 透传 kind。
 *
 * statuses 形状以官方文档为准：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order
 */
import { ApiRequestError, type ExchangeClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import type { Address, Cloid, NetworkConfig } from "@sigla/shared-kernel";

import {
  OrderWriteError,
  type PreparedOrderSubmission,
} from "../../application/order/submit/OrderSubmitter";
import { PerpMarket } from "../../domain/entities/PerpMarket";
import { PerpsOrderSubmissionWriter } from "./PerpsOrderSubmissionWriter";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

const prepared: PreparedOrderSubmission = {
  action: "order",
  grouping: "na",
  entries: [
    {
      cloid: "0x00000000000000000000000000000001" as Cloid,
      role: "single",
      index: 0,
      market,
      side: "buy",
      size: "0.01",
      price: "1000",
      reduceOnly: false,
      type: { kind: "limit", tif: "Gtc" },
    },
  ],
};

function makeWriter(order: ReturnType<typeof vi.fn>) {
  return new PerpsOrderSubmissionWriter({
    client: { order } as unknown as ExchangeClient,
    network: {
      getBuilderAddress: () => "0x1111111111111111111111111111111111111111",
      getBuilderFeeTenthsOfBp: () => 10,
    } as unknown as NetworkConfig,
    dispatchL1: { dispatch: () => Promise.reject(new Error("unused")) },
    agentAddress: "0x2222222222222222222222222222222222222222" as Address,
  });
}

const STATUS_CASES: ReadonlyArray<{
  readonly name: string;
  readonly statuses: ReadonlyArray<unknown>;
  readonly result: unknown;
}> = [
  { name: "空 statuses", statuses: [], result: undefined },
  { name: "null", statuses: [null], result: undefined },
  { name: "resting", statuses: [{ resting: { oid: 77 } }], result: { status: "resting", oid: 77 } },
  {
    name: "filled",
    statuses: [{ filled: { oid: 78, totalSz: "0.01", avgPx: "1000" } }],
    result: { status: "filled", oid: 78, totalSz: "0.01", avgPx: "1000" },
  },
  {
    name: "error",
    statuses: [{ error: "Insufficient margin" }],
    result: { status: "rejected", reason: "Insufficient margin" },
  },
  { name: "字符串 success", statuses: ["success"], result: { status: "accepted" } },
  { name: "字符串 waitingForFill", statuses: ["waitingForFill"], result: { status: "accepted" } },
  {
    name: "字符串 waitingForTrigger",
    statuses: ["waitingForTrigger"],
    result: { status: "accepted" },
  },
  { name: "未知字符串", statuses: ["someFutureStatus"], result: undefined },
  { name: "resting 缺 oid", statuses: [{ resting: {} }], result: undefined },
  { name: "resting oid 非数", statuses: [{ resting: { oid: "77" } }], result: undefined },
  { name: "filled 缺 avgPx", statuses: [{ filled: { oid: 78, totalSz: "1" } }], result: undefined },
  { name: "error 非字符串", statuses: [{ error: 42 }], result: undefined },
  { name: "无已知键对象", statuses: [{}], result: undefined },
];

describe("PerpsOrderSubmissionWriter 回执解读（characterization）", () => {
  it.each(STATUS_CASES)("ack：$name", async ({ statuses, result }) => {
    const order = vi.fn().mockResolvedValue({ response: { data: { statuses } } });

    await expect(makeWriter(order).write(prepared)).resolves.toEqual({
      action: "order",
      results: [result],
    });
  });

  it.each(STATUS_CASES)(
    "ApiRequestError 内的逐腿 statuses：$name",
    async ({ statuses, result }) => {
      const order = vi
        .fn()
        .mockRejectedValue(new ApiRequestError({ response: { data: { statuses } } }, "rejected"));

      await expect(makeWriter(order).write(prepared)).resolves.toEqual({
        action: "order",
        results: [result],
      });
    },
  );

  it("normalTpsl 父单被拒：statuses 只有 1 条 error ⇒ results 为 [rejected, undefined, undefined]", async () => {
    const statuses = [{ error: "Order could not immediately match against any resting orders." }];
    const order = vi
      .fn()
      .mockRejectedValue(new ApiRequestError({ response: { data: { statuses } } }, "rejected"));
    const [parent] = prepared.action === "order" ? prepared.entries : [];
    const normalTpsl: PreparedOrderSubmission = {
      action: "order",
      grouping: "normalTpsl",
      entries: [
        { ...parent!, role: "parent" },
        { ...parent!, role: "tp", index: 1 },
        { ...parent!, role: "sl", index: 2 },
      ],
    };

    await expect(makeWriter(order).write(normalTpsl)).resolves.toEqual({
      action: "order",
      results: [
        {
          status: "rejected",
          reason: "Order could not immediately match against any resting orders.",
        },
        undefined,
        undefined,
      ],
    });
  });

  it.each([
    ["无 response", { status: "err", response: "Bad request" }],
    ["data 非对象", { response: { data: "x" } }],
    ["statuses 非数组", { response: { data: { statuses: {} } } }],
  ])("ApiRequestError 读不出 statuses（%s）→ OrderWriteError(rejected)", async (_l, body) => {
    const order = vi.fn().mockRejectedValue(new ApiRequestError(body, "Bad request"));

    const error = await makeWriter(order)
      .write(prepared)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OrderWriteError);
    expect(error).toMatchObject({ kind: "rejected", message: "Bad request" });
  });
});
