/**
 * SpotExchangeRepository — Spot context 的 `/exchange` 写 ACL。
 *
 * HL 协议：spot 订单的 `a` 字段 = `10000 + universe[i].index`（u.index）。
 * u.index 是 HL 内部 pair 标识符（即 universe[i].name "@N" 中的 N）；
 * 与 spotMetaAndAssetCtxs().universe[] 的数组下标不同——两者在 testnet 上有大量偏差。
 * perps 用裸 assetIndex，spot 需加偏移——SDK 不自动处理，此处显式换算。
 */
import { ApiRequestError, type ExchangeClient } from "@nktkas/hyperliquid";

import { builderFeeField } from "@sigla/account/server";
import {
  classifyL1ActionFailure,
  interpretHlOrderStatus,
  L1ActionError,
  parseTwapOrderResponse,
  readHlOrderStatuses,
  type Address,
  type Cloid,
  type L1ActionDispatcher,
  type NetworkConfig,
} from "@sigla/shared-kernel";
import { encodeTwapDetails, type TwapAdvancedTrigger } from "@sigla/trading-kernel";

import { computeSpotScaleLadder } from "../domain/calculators/spotScaleLadder";
import type { SpotMarket } from "../domain/entities/SpotMarket";
import type { SpotOrderSession } from "../domain/order/SpotOrderSession";

/** HL spot asset index 偏移（spot universe 从 10000 起）。 */
const SPOT_ASSET_OFFSET = 10000;

type SdkModifyParameters = Parameters<ExchangeClient["modify"]>[0];

export type Side = "buy" | "sell";
export type TimeInForce = "Gtc" | "Ioc" | "Alo";
/**
 * 写路径可发的 TIF：下单表单的三档之外再加 `FrontendMarket`（IOC 撮合语义，HL 历史标 `Market`；
 * Stablecoin Swap 照官方用它，SIGLA-1010 D4）。不并进 {@link TimeInForce}：那是表单可选档的闭集。
 */
export type SubmitTimeInForce = TimeInForce | "FrontendMarket";

export interface PlaceSpotOrderResult {
  readonly cloid: Cloid;
  readonly oid?: number;
  readonly status: "resting" | "filled" | "error" | "unknown";
  readonly avgPx?: string;
  readonly totalSz?: string;
  readonly error?: string;
}

export interface PlaceSpotScaleChildResult extends PlaceSpotOrderResult {
  readonly index: number;
  readonly price: string;
  readonly size: string;
}

/**
 * 现货 TWAP 下单结果：无 cloid / 无 oid，生命周期由权威 `twapId` 表示（运行中陆续发子单）。
 * `unknown` = 传输结果不明（既未确认成功也未拿到协议拒绝）——**调用方不得自动重发**，
 * 必须持久提示用户去权威 TWAP 状态里核实。
 */
export interface PlaceSpotTwapResult {
  readonly kind: "twap";
  readonly status: "running" | "error" | "unknown";
  readonly twapId?: number;
  readonly error?: string;
  /** `false` = 请求确定没发出（签名 / 本地校验失败），可安全重试（ADR-0187 `notSent`）；缺省即已发出。 */
  readonly requestSent?: false;
}

export interface PlaceSpotScaleResult {
  readonly kind: "scale";
  readonly outcome: "accepted" | "partial" | "rejected" | "unknown";
  readonly results: ReadonlyArray<PlaceSpotScaleChildResult>;
  /** `false` = 整批请求确定没发出（签名 / 本地校验失败），可安全重试（ADR-0187 `notSent`）。 */
  readonly requestSent?: false;
}

interface SdkOrderItem {
  readonly a: number;
  readonly b: boolean;
  readonly p: string;
  readonly s: string;
  readonly r: boolean;
  readonly c: Cloid;
  readonly t: { readonly limit: { readonly tif: SubmitTimeInForce } };
}

/** SDK order 响应（只取需要的字段）；逐腿形状由 kernel `interpretHlOrderStatus` 解读。 */
interface SdkOrderResponse {
  readonly response: {
    readonly data: { readonly statuses: ReadonlyArray<unknown> };
  };
}

export interface SpotExchangeRepositoryDeps {
  readonly client: ExchangeClient;
  readonly session: SpotOrderSession;
  readonly network: NetworkConfig;
  /** SDK schema 挡路的 action（`twapOrder` 的 `m` 被夹在 1440）走 signer 的直发出口（ADR-0154）。 */
  readonly rawActions: L1ActionDispatcher;
  /** 签名 agent 地址：报出本次签名者（ADR-0187：签名者身份是写口的事实，壳不传）。 */
  readonly agentAddress: Address;
}

export class SpotExchangeRepository {
  private readonly client: ExchangeClient;
  private readonly session: SpotOrderSession;
  private readonly network: NetworkConfig;
  private readonly rawActions: L1ActionDispatcher;
  private readonly agentAddress: Address;

  constructor(deps: SpotExchangeRepositoryDeps) {
    this.client = deps.client;
    this.session = deps.session;
    this.network = deps.network;
    this.rawActions = deps.rawActions;
    this.agentAddress = deps.agentAddress;
  }

  /** 本次签名的 agent 地址（同一 repo 绑定同一 signer）。 */
  signerAddress(): Promise<Address> {
    return Promise.resolve(this.agentAddress);
  }

  async submitOrder(
    market: SpotMarket,
    params: {
      readonly side: Side;
      readonly size: string;
      readonly price: string;
      readonly tif: SubmitTimeInForce;
      readonly cloid?: Cloid;
    },
  ): Promise<PlaceSpotOrderResult> {
    // 🔴 序列化必须先于 `session.register`：`toWirePrice` / `formatSize` 对非法输入抛错，
    // 先登记 cloid 再抛会把它永久留在 pending。此时还没签名、没发请求 ⇒ 抛 preDispatch，
    // 让编排层按「确定没发出」（`notSent`）归类，不落进「结果不明」。
    let p: string;
    let s: string;
    try {
      p = market.toWirePrice(params.price);
      s = market.formatSize(params.size);
    } catch (error) {
      throw new L1ActionError(
        "preDispatch",
        error instanceof Error ? error.message : "Spot order serialization failed",
        { cause: error },
      );
    }
    const { cloid } = this.session.register(market.wsCoin, params.cloid);
    const order: SdkOrderItem = {
      a: SPOT_ASSET_OFFSET + market.assetIndex,
      b: params.side === "buy",
      p,
      s,
      r: false,
      c: cloid,
      t: { limit: { tif: params.tif } },
    };

    let resp: SdkOrderResponse;
    try {
      // nonce 冲突重试已装在 signer 的 client 上（ADR-0323 §4）。
      resp = await this.client.order({
        orders: [order],
        grouping: "na",
        builder: builderFeeField(this.network, { venue: "spot", side: params.side }),
      });
    } catch (err) {
      const statuses = rejectedBulkStatuses(err);
      if (statuses) return this.applyStatus(statuses[0], cloid);
      // 失败分类统一走 kernel `classifyL1ActionFailure`（与 perps writer 同一语义，ADR-0187）：
      // 确定没发出 / HL 明确拒绝 → 抛出交编排层归类；传输态不明 → unknown（不得自动重发）。
      if (classifyL1ActionFailure(err) !== "ambiguous") {
        this.session.markRejected(cloid);
        throw err;
      }
      this.session.markUnknown(cloid);
      return { cloid, status: "unknown" };
    }

    return this.applyStatus(resp.response.data.statuses[0], cloid);
  }

  /** 一次签名提交 Spot Scale 的全部 limit children；`grouping:na` 下逐单独立成败。 */
  async submitScale(
    market: SpotMarket,
    params: {
      readonly side: Side;
      readonly size: string;
      readonly startPrice: string;
      readonly endPrice: string;
      readonly totalOrders: string;
      readonly sizeSkew: string;
      readonly tif: TimeInForce;
    },
  ): Promise<PlaceSpotScaleResult> {
    const ladder = computeSpotScaleLadder(
      {
        side: params.side,
        startPrice: params.startPrice,
        endPrice: params.endPrice,
        totalOrders: params.totalOrders,
        sizeSkew: params.sizeSkew,
        totalSize: params.size,
      },
      market,
    );
    if (!ladder.valid || ladder.suborders.some(({ size }) => size.lte(0))) {
      throw new Error("Invalid spot scale ladder");
    }

    // 序列化整批先于登记（pending 不变量，见 submitOrder）。
    const wires = ladder.suborders.map((child) => ({
      price: market.toWirePrice(child.price),
      size: market.formatSize(child.size),
    }));
    const entries = wires.map(({ price, size }, index) => {
      const { cloid } = this.session.register(market.wsCoin);
      return {
        index,
        cloid,
        price,
        size,
        order: {
          a: SPOT_ASSET_OFFSET + market.assetIndex,
          b: params.side === "buy",
          p: price,
          s: size,
          r: false,
          c: cloid,
          t: { limit: { tif: params.tif } },
        } satisfies SdkOrderItem,
      };
    });

    let response: SdkOrderResponse;
    try {
      response = await this.client.order({
        orders: entries.map(({ order }) => order),
        grouping: "na",
        builder: builderFeeField(this.network, { venue: "spot", side: params.side }),
      });
    } catch (error) {
      const rejectedStatuses = rejectedBulkStatuses(error);
      if (rejectedStatuses) {
        response = { response: { data: { statuses: rejectedStatuses } } };
      } else if (classifyL1ActionFailure(error) !== "ambiguous") {
        const reason = error instanceof Error ? error.message : "Order rejected before dispatch";
        const results = entries.map(({ index, cloid, price, size }) => {
          this.session.markRejected(cloid);
          return { index, cloid, price, size, status: "error" as const, error: reason };
        });
        // 确定没发出（签名 / 本地校验）与交易所拒单分开：前者可放心重试（ADR-0187 `notSent`）。
        const notSent =
          classifyL1ActionFailure(error) === "preDispatch" ? { requestSent: false as const } : {};
        return { kind: "scale", outcome: "rejected", results, ...notSent };
      } else {
        const diagnostic = error instanceof Error ? error.message : String(error);
        const results = entries.map(({ index, cloid, price, size }) => {
          this.session.markUnknown(cloid);
          return { index, cloid, price, size, status: "unknown" as const, error: diagnostic };
        });
        return { kind: "scale", outcome: "unknown", results };
      }
    }

    const responseStatuses = response.response.data.statuses;
    // HL 对整批都适用的 pre-validation failure 可能只返回一个 error；按官方建议
    // 复制到 N 个 child，避免其余腿被误判为传输状态 unknown。
    const statuses =
      responseStatuses.length === 1 &&
      entries.length > 1 &&
      typeof responseStatuses[0] === "object" &&
      responseStatuses[0] !== null &&
      "error" in responseStatuses[0]
        ? entries.map(() => responseStatuses[0])
        : responseStatuses;
    const results = entries.map(({ index, cloid, price, size }) => ({
      index,
      price,
      size,
      ...this.applyStatus(statuses[index], cloid),
    }));
    const accepted = results.filter(({ status }) => status !== "error" && status !== "unknown");
    const outcome = results.some(({ status }) => status === "unknown")
      ? "unknown"
      : accepted.length === 0
        ? "rejected"
        : accepted.length === results.length
          ? "accepted"
          : "partial";
    return { kind: "scale", outcome, results };
  }

  /**
   * 提一笔现货 TWAP 单（HL `twapOrder`，agent 签名）。
   *
   * 不走 SDK `client.twapOrder`：`@nktkas/hyperliquid@0.33.1` 的 schema 把 `m` 夹在 1440，
   * 而 HL 受理到 10080（SIGLA-141）。改由 kernel 共享直发出口自组 action →
   * `signL1Action` → POST `/exchange`（ADR-0154）。
   *
   * - `a` = `10000 + universe[i].index`（与限价/市价同一 spot asset identity）
   * - **无 cloid** → 不进 SpotOrderSession（生命周期是 `twapId`，终止走 `twapCancel`）
   * - **无 builder** → HL `twapOrder` action 协议层无 builder 字段，TWAP 单赚不到 builder fee
   * - **`r` 恒 false** → 现货无仓位语义，不存在 reduce-only
   * - `m`（分钟）由调用方经 kernel `computeTwapSchedule` 派生并校验 [5, 10080] 边界；本方法不夹取
   * - 🔴 action 键序即签名的一部分（msgpack 按 insertion order），`twap` 内逐字按文档 `a,b,s,r,m,t`，`details` 在 `twap` 之后
   * - Advanced（trigger / 价格边界）→ `details:{t,s}`，编码归 kernel `encodeTwapDetails`；spot asset 是否受理见 FINDINGS
   *
   * 失败分流走 kernel `classifyL1ActionFailure`：协议拒绝 / 429 / 签名失败 / 未发出 → `error`
   * （保留 HL 原句）；传输态不明 → `unknown`，**绝不自动重发**。唯一重放是 HL 明确的 nonce
   * 冲突拒绝，由 signer 的 `dispatchL1` 内置（ADR-0323 §4，重放时重新取 nonce 签名）。
   *
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-twap-order
   */
  async submitTwap(
    market: SpotMarket,
    params: {
      readonly side: Side;
      readonly size: string;
      readonly minutes: number;
      readonly randomize: boolean;
      readonly trigger?: TwapAdvancedTrigger;
      readonly priceBound?: string;
    },
  ): Promise<PlaceSpotTwapResult> {
    // Advanced → `details`（与 perps 同一编码，kernel 单一实现）；两槽都空不发。
    const details = encodeTwapDetails(params);
    const action = {
      type: "twapOrder" as const,
      twap: {
        a: SPOT_ASSET_OFFSET + market.assetIndex,
        b: params.side === "buy",
        s: market.formatSize(params.size),
        r: false,
        m: params.minutes,
        t: params.randomize,
      },
      ...(details ? { details } : {}),
    };
    try {
      const twapId = parseTwapOrderResponse(await this.rawActions.dispatch(action));
      return { kind: "twap", status: "running", twapId };
    } catch (error) {
      const failure = classifyL1ActionFailure(error);
      return {
        kind: "twap",
        status: failure === "ambiguous" ? "unknown" : "error",
        error: error instanceof Error ? error.message : String(error),
        ...(failure === "preDispatch" ? { requestSent: false as const } : {}),
      };
    }
  }

  /**
   * 终止一笔运行中的现货 TWAP（HL `twapCancel`，agent 签名）。
   * 按权威 `twapId`（非 oid）定位，asset identity 与提交时同源（`10000 + assetIndex`）。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#cancel-a-twap-order
   */
  async terminateTwap(market: SpotMarket, twapId: number): Promise<void> {
    await this.client.twapCancel({ a: SPOT_ASSET_OFFSET + market.assetIndex, t: twapId });
  }

  /** 撤单（按 oid）。 */
  async cancelOrder(market: SpotMarket, oid: number): Promise<void> {
    await this.client.cancel({
      cancels: [{ a: SPOT_ASSET_OFFSET + market.assetIndex, o: oid }],
    });
  }

  /**
   * 改单（按 oid，SIGLA-1238）。order 由 application 层按原订单语义准备好，本层只提交 SDK。
   *
   * 顶层 `a: true` = always_place：cancel 即便没成功也照常挂出改后单，与 perps 唯一提交点同口径
   * （官方 testnet 前端实测抓包，ADR-0040）。spot 的 order.a = 10000 + spot index。
   * 不吞错：ack 三态分类归 headless 的 mutation（与 perps 同分工）。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order
   */
  async modifyOrder(
    market: SpotMarket,
    params: { readonly oid: number; readonly order: SdkModifyParameters["order"] },
  ): Promise<void> {
    if (params.order.a !== SPOT_ASSET_OFFSET + market.assetIndex) {
      throw new Error("Modify order market mismatch");
    }
    await this.client.modify({ oid: params.oid, order: params.order, a: true });
  }

  /**
   * 账户级 Spot Dusting 退出开关（SIGLA-1023）：HL `spotUser.toggleSpotDusting`，L1 action 由 agent 签，
   * 不弹钱包。`optOut: true` = 退出每日 00:00 UTC 的 spot 粉尘兑换。exchange endpoint 文档未列此 action，
   * 形状以 SDK schema + 官方前端 wire 实测为准（两者一致）。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-1-native-token-standard
   */
  async setSpotDustingOptOut(optOut: boolean): Promise<void> {
    await this.client.spotUser({ toggleSpotDusting: { optOut } });
  }

  /** kernel 回执 tag → SpotOrderSession 迁移 + 结果（缺腿 = unknown；字符串受理态 = resting 无 oid）。 */
  private applyStatus(wire: unknown, cloid: Cloid): PlaceSpotOrderResult {
    const status = interpretHlOrderStatus(wire);
    switch (status.kind) {
      case "empty":
        this.session.markUnknown(cloid);
        return { cloid, status: "unknown" };
      case "acknowledged":
        this.session.markAccepted(cloid);
        return { cloid, status: "resting" };
      case "resting":
        this.session.confirmOpen(cloid, status.oid);
        return { cloid, status: "resting", oid: status.oid };
      case "filled":
        this.session.markFilled(cloid);
        return {
          cloid,
          status: "filled",
          oid: status.oid,
          totalSz: status.totalSz,
          avgPx: status.avgPx,
        };
      case "error":
        this.session.markRejected(cloid);
        return { cloid, status: "error", error: status.message };
      case "malformed":
        this.session.markRejected(cloid);
        return { cloid, status: "error" };
    }
  }
}

/** SDK 遇到含 error 腿的 bulk ack 会抛 `ApiRequestError`，完整逐腿 statuses 仍在 `error.response`。 */
function rejectedBulkStatuses(error: unknown): ReadonlyArray<unknown> | undefined {
  return error instanceof ApiRequestError ? readHlOrderStatuses(error.response) : undefined;
}
