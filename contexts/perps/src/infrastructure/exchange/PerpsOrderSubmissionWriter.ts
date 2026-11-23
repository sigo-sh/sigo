import { ApiRequestError, type ExchangeClient } from "@nktkas/hyperliquid";

import { builderFeeField } from "@sigla/account/server";
import {
  classifyL1ActionFailure,
  interpretHlOrderStatus,
  L1ActionError,
  parseTwapOrderResponse,
  readHlOrderStatuses,
  type Address,
  type L1ActionDispatcher,
  type NetworkConfig,
} from "@sigla/shared-kernel";
import { encodeTwapDetails } from "@sigla/trading-kernel";

import {
  OrderWriteError,
  type DirectOrderResult,
  type DirectSubmissionResult,
  type OrderSubmissionWriter,
  type PreparedOrderEntry,
  type PreparedOrderSubmission,
} from "../../application/order/submit/OrderSubmitter";
import { trailingRetracementWire } from "../../domain/calculators/trailingStop";

type SdkOrderParameters = Parameters<ExchangeClient["order"]>[0];
type SdkOrderItem = SdkOrderParameters["orders"][number];

export interface PerpsOrderSubmissionWriterDeps {
  /** TradingSigner 的 `exchange`（已装 nonce / 过期 / nonce 冲突重试）。 */
  readonly client: ExchangeClient;
  /** TradingSigner 的 `dispatchL1`：SDK 未覆盖的 action（`twapOrder` / `trailingStop`）直发出口（ADR-0154）。 */
  readonly dispatchL1: L1ActionDispatcher;
  /** builder 字段取当前网络配置（`builderFeeField`）。 */
  readonly network: Pick<NetworkConfig, "getBuilderAddress" | "getBuilderFeeTenthsOfBp">;
  /** 签名 agent 地址（ADR-0187：签名者身份是写口的事实，壳不传）。 */
  readonly agentAddress: Address;
}

/** prepared cloid → 单次 `/exchange` 写入的基础设施 adapter。 */
export class PerpsOrderSubmissionWriter implements OrderSubmissionWriter {
  private readonly client: ExchangeClient;
  private readonly network: PerpsOrderSubmissionWriterDeps["network"];
  /** SDK 未覆盖的 action（`twapOrder` / `trailingStop`）走 signer 的直发出口（ADR-0154）。 */
  private readonly rawActions: L1ActionDispatcher;
  private readonly agentAddress: Address;

  constructor(deps: PerpsOrderSubmissionWriterDeps) {
    this.client = deps.client;
    this.network = deps.network;
    this.rawActions = deps.dispatchL1;
    this.agentAddress = deps.agentAddress;
  }

  /** 本次签名的 agent 地址（同一 writer 绑定同一 signer）。 */
  signerAddress(): Promise<Address> {
    return Promise.resolve(this.agentAddress);
  }

  async write(submission: PreparedOrderSubmission): Promise<DirectSubmissionResult> {
    try {
      if (submission.action === "trailingStop") {
        // 契约判官 `.scratch/hl-trailing-stop/FINDINGS.md`（SIGLA-540 testnet 实测）：官方文档
        // 至今未发布该 action。字段集逐字对齐实测原文，**禁止**凭 CEX 经验补 `tif` / `px` 等键。
        // 协议无 builder 字段（同 `twapOrder`），故不注入 builder fee。
        // 🔴 **字段顺序即签名的一部分**：L1 action hash 按对象 insertion order msgpack 编码，
        // 顺序错了服务端恢复出的是另一个地址，恒报 `User or API Wallet 0x… does not exist`
        // ——请求体看起来完全正确却永远进不去（SIGLA-373 testnet 现场踩到）。
        // 顺序逐字取自官方 testnet bundle `assets/config-Bf0A5Ifp.js` 的构造器：
        //   `{type, asset, isBuy, sz, reduceOnly, retracement, activationPx}`
        // ⚠️ FINDINGS 里那份 JSON 是抓包探针**排过序**的（它记的 cancel 也是
        // `{cancels, type}`，而真实 wire 是 `{type, cancels}`），**不能拿来当键序真值**。
        // 不要按可读性重排本对象。
        const action = {
          type: "trailingStop" as const,
          asset: submission.market.assetIndex,
          isBuy: submission.side === "buy",
          sz: submission.size,
          reduceOnly: submission.reduceOnly,
          retracement: trailingRetracementWire(submission.retracement),
          activationPx: submission.activationPrice,
        };
        const response = await this.rawActions.dispatch(action);
        return { action: "trailingStop", oid: parseTrailingStopResponse(response) };
      }
      if (submission.action === "twap") {
        // SIGLA-141 官方 App encoder/testnet 证据：advanced 只允许 details.t/details.s；
        // 公开文档仍只发布基础六字段，禁止在此臆造 maxPrice/minPrice 等键。
        const details = encodeTwapDetails(submission);
        const action = {
          type: "twapOrder" as const,
          twap: {
            a: submission.market.assetIndex,
            b: submission.side === "buy",
            s: submission.size,
            r: submission.reduceOnly,
            m: submission.minutes,
            t: submission.randomize,
          },
          ...(details ? { details } : {}),
        };
        const response = await this.rawActions.dispatch(action);
        return { action: "twap", twapId: parseTwapOrderResponse(response) };
      }
      // nonce 冲突重试已装在 signer 的 client 上（ADR-0323 §4）；builder 字段单点 `builderFeeField`。
      const response = await this.client.order({
        orders: submission.entries.map(toSdkOrder),
        grouping: submission.grouping,
        builder: builderFeeField(this.network, { venue: "perp", side: orderSide(submission) }),
      });
      return toDirectSubmissionResult(submission, response.response.data.statuses);
    } catch (error) {
      if (error instanceof OrderWriteError) throw error;
      if (error instanceof ApiRequestError && submission.action === "order") {
        // SDK 会为含任一 error 的 bulk ack 抛错，但完整逐腿 statuses 仍保存在 error.response。
        const statuses = readHlOrderStatuses(error.response);
        if (statuses) return toDirectSubmissionResult(submission, statuses);
      }
      throw toOrderWriteError(error);
    }
  }
}

/** builder 策略按单向判；perps 买卖同费率，多腿取首腿方向即可。 */
function orderSide(submission: Extract<PreparedOrderSubmission, { action: "order" }>) {
  return submission.entries[0]?.side ?? "buy";
}

/** 失败分类统一走 kernel `classifyL1ActionFailure`（与共享直发出口同一语义）。 */
function toOrderWriteError(error: unknown): OrderWriteError {
  const kind = classifyL1ActionFailure(error);
  if (error instanceof L1ActionError) {
    return new OrderWriteError(kind, error.message, { cause: error.cause ?? error });
  }
  const fallback =
    kind === "preDispatch" ? "Order request was not sent" : "Unknown order transport failure";
  return new OrderWriteError(kind, error instanceof Error ? error.message : fallback, {
    cause: error,
  });
}

function toDirectSubmissionResult(
  submission: Extract<PreparedOrderSubmission, { action: "order" }>,
  statuses: ReadonlyArray<unknown>,
): DirectSubmissionResult {
  return {
    action: "order",
    results: submission.entries.map((_, index) => toDirectResult(statuses[index])),
  };
}

function toSdkOrder(entry: PreparedOrderEntry): SdkOrderItem {
  const base = {
    a: entry.market.assetIndex,
    b: entry.side === "buy",
    p: entry.price,
    s: entry.size,
    r: entry.reduceOnly,
    c: entry.cloid,
  };
  return entry.type.kind === "limit"
    ? { ...base, t: { limit: { tif: entry.type.tif } } }
    : {
        ...base,
        t: {
          trigger: {
            isMarket: entry.type.isMarket,
            triggerPx: entry.type.triggerPrice,
            tpsl: entry.type.tpsl,
          },
        },
      };
}

/** kernel 回执 tag → direct 结果；`undefined` = 读不出权威结论，交 OrderSubmitter 按原 cloid 恢复。 */
function toDirectResult(wire: unknown): DirectOrderResult | undefined {
  const status = interpretHlOrderStatus(wire);
  switch (status.kind) {
    case "resting":
      return { status: "resting", oid: status.oid };
    case "filled":
      return { status: "filled", oid: status.oid, totalSz: status.totalSz, avgPx: status.avgPx };
    case "error":
      return { status: "rejected", reason: status.message };
    case "acknowledged":
      return status.documented ? { status: "accepted" } : undefined;
    case "empty":
    case "malformed":
      return undefined;
  }
}

/**
 * `trailingStop` 的受理 ack（实测原文）：
 * `{"status":"ok","response":{"type":"trailingStop","data":{"oid":59387856263}}}`。
 * 低阶 transport 不做 runtime schema 校验，在 ACL 边界完整区分明确拒绝与畸形响应。
 */
function parseTrailingStopResponse(value: unknown): number {
  if (!isRecord(value)) throw malformedTrailingStopResponse();
  if (value["status"] === "err" && typeof value["response"] === "string") {
    throw new OrderWriteError("rejected", value["response"]);
  }
  if (value["status"] !== "ok" || !isRecord(value["response"])) {
    throw malformedTrailingStopResponse();
  }
  const data = value["response"]["data"];
  if (!isRecord(data)) throw malformedTrailingStopResponse();
  // 受理 ack 只实测到 `data: {oid}`；`status:"ok"` 信封内的**拒绝**形状 SIGLA-540 未观察到，
  // 故三种既有形状全认（`data.error` / `data.status.error` 同 twapOrder / `data.statuses[].error`
  // 同 order），认不出的才落 ambiguous——否则一条本可读的拒绝原因会被报成「结果未知」。
  const rejection = trailingStopRejectionReason(data);
  if (rejection !== undefined) throw new OrderWriteError("rejected", rejection);
  if (typeof data["oid"] !== "number") throw malformedTrailingStopResponse();
  return data["oid"];
}

function trailingStopRejectionReason(data: Record<string, unknown>): string | undefined {
  if (typeof data["error"] === "string") return data["error"];
  const status = data["status"];
  if (isRecord(status) && typeof status["error"] === "string") return status["error"];
  const statuses = data["statuses"];
  if (Array.isArray(statuses)) {
    for (const entry of statuses) {
      if (isRecord(entry) && typeof entry["error"] === "string") return entry["error"];
    }
  }
  return undefined;
}

function malformedTrailingStopResponse(): OrderWriteError {
  return new OrderWriteError("ambiguous", "Malformed trailing stop response");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
