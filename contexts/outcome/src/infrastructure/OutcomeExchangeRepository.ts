/**
 * OutcomeExchangeRepository — Outcome context 的 `/exchange` 写 ACL（镜像 spot `SpotExchangeRepository`）。
 *
 * HL 协议（HIP-4 / asset-ids）：outcome 订单 `a` 字段 = `1e8 + outcomeId*10 + side`（side: Yes=0/No=1）。
 * 由 `OutcomeMarket.assetIdFor(outcomeSide)` 直接算出——不像 spot 需 universe.index 偏移表。
 * builder code **仅对卖单计费**（HIP-4）→ 仅卖单附 builder 参数。
 */
import {
  ApiRequestError,
  TransportError,
  ValidationError,
  type ExchangeClient,
} from "@nktkas/hyperliquid";

import { builderFeeField, classifyWalletError } from "@sigla/account/server";
import {
  classifyL1ActionFailure,
  interpretHlOrderStatus,
  L1ActionError,
  type Address,
  type Cloid,
  type NetworkConfig,
} from "@sigla/shared-kernel";

import type { OutcomeMarket } from "../domain/entities/OutcomeMarket";
import type { OutcomeOrderAuthority } from "../domain/order/OutcomeOrderAuthority";
import type { OutcomeOrderSession } from "../domain/order/OutcomeOrderSession";
import type { OutcomeSide } from "../domain/value-objects/OutcomeSide";

export type Side = "buy" | "sell";
export type TimeInForce = "Gtc" | "Ioc" | "Alo";
/**
 * 写路径可发的 TIF：表单三档之外再加 `FrontendMarket`（IOC 撮合语义，HL 历史标 `Market`）——
 * 官方 outcome 市价开 / 平均发它（SIGLA-1081 testnet 实测 + bundle）。不并进 {@link TimeInForce}。
 */
export type SubmitTimeInForce = TimeInForce | "FrontendMarket";

export interface PlaceOutcomeOrderResult {
  readonly cloid: Cloid;
  readonly oid?: number;
  /** `unknown` = 传输态不明，订单可能已上链；由 application 按 cloid 查权威态收敛，不得自动重发。 */
  readonly status: "resting" | "filled" | "error" | "unknown" | "accepted";
  readonly avgPx?: string;
  readonly totalSz?: string;
  readonly error?: string;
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

export interface OutcomeExchangeRepositoryDeps {
  readonly client: ExchangeClient;
  readonly session: OutcomeOrderSession;
  readonly network: Pick<NetworkConfig, "getBuilderAddress" | "getBuilderFeeTenthsOfBp">;
  /** 签名 agent 地址：报出本次签名者（ADR-0187：签名者身份是写口的事实，壳不传）。 */
  readonly agentAddress: Address;
}

export class OutcomeExchangeRepository {
  private readonly client: ExchangeClient;
  private readonly session: OutcomeOrderSession;
  private readonly network: OutcomeExchangeRepositoryDeps["network"];
  private readonly agentAddress: Address;

  constructor(deps: OutcomeExchangeRepositoryDeps) {
    this.client = deps.client;
    this.session = deps.session;
    this.network = deps.network;
    this.agentAddress = deps.agentAddress;
  }

  /** 本次签名的 agent 地址（同一 repo 绑定同一 signer）。 */
  signerAddress(): Promise<Address> {
    return Promise.resolve(this.agentAddress);
  }

  async submitOrder(
    market: OutcomeMarket,
    params: {
      readonly side: Side;
      readonly outcomeSide: OutcomeSide;
      readonly size: string;
      readonly price: string;
      readonly tif: SubmitTimeInForce;
    },
  ): Promise<PlaceOutcomeOrderResult> {
    // 🔴 序列化必须先于 `session.register`：`toWirePrice` / `formatSize` 对非法输入抛错，
    // 先登记 cloid 再抛会把它永久留在 pending。此时请求确定没发出 ⇒ preDispatch（ADR-0187 `notSent`）。
    let p: string;
    let s: string;
    try {
      p = market.toWirePrice(params.price);
      s = market.formatSize(params.size);
    } catch (error) {
      throw new L1ActionError(
        "preDispatch",
        error instanceof Error ? error.message : "Order rejected before dispatch",
      );
    }
    // 「unknown 永不重发」由裁决层的未决写尝试承担（ADR-0204 决策 3，按写目标锁），repo 不再按 token 另设一道门。
    const { cloid } = this.session.register(market.coinFor(params.outcomeSide));
    const order: SdkOrderItem = {
      a: market.assetIdFor(params.outcomeSide),
      b: params.side === "buy",
      p,
      s,
      r: false,
      c: cloid,
      t: { limit: { tif: params.tif } },
    };

    // builder 字段单点：outcome 仅卖单计费（HIP-4），买单 `undefined` 不附（ADR-0323 §4）。
    const builder = builderFeeField(this.network, { venue: "outcome", side: params.side });

    let resp: SdkOrderResponse;
    try {
      // nonce 冲突重试已装在 signer 的 client 上（ADR-0323 §4）。
      resp = await this.client.order({
        orders: [order],
        grouping: "na",
        ...(builder ? { builder } : {}),
      });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        // SDK 对业务 error 腿抛错；仍由 Outcome 发布结构化拒单结果。
        this.session.markRejected(cloid);
        return { cloid, status: "error", error: err.message };
      }
      // 签名被用户取消（金库认证面 / 钱包拒签，非 SDK `AbstractWalletError`）：请求确定没发出，
      // kernel 分类认不出它，不能落成 unknown 被未决写尝试锁住（ADR-0187 `notSent`）。
      if (classifyWalletError(err) === "userRejected") {
        this.session.markRejected(cloid);
        throw new L1ActionError("preDispatch", err instanceof Error ? err.message : "", {
          cause: err,
        });
      }
      // 失败分类统一走 kernel `classifyL1ActionFailure`（与 perps / spot 同一语义，ADR-0187）：
      // 确定没发出 / HL 明确拒绝 → 抛出交编排层归类；传输态不明 → unknown（不得自动重发）。
      if (classifyL1ActionFailure(err) !== "ambiguous") {
        this.session.markRejected(cloid);
        throw err;
      }
      this.session.markUnknown(cloid);
      return { cloid, status: "unknown" };
    }

    return this.applyStatus(resp?.response?.data?.statuses?.[0], cloid);
  }

  /** 原 cloid 的权威回读收敛 session，不能把另一账户的结果注入此 repository。 */
  resolveOrderAuthority(cloid: Cloid, authority: OutcomeOrderAuthority): void {
    if (authority.status === "rejected") this.session.markRejected(cloid);
    if (authority.status === "existing") {
      if (authority.orderStatus === "open") this.session.confirmOpen(cloid, authority.oid);
      else if (authority.orderStatus === "filled") this.session.markFilled(cloid);
      else this.session.markAccepted(cloid);
    }
  }

  /** 撤单（按 oid）；asset id 按所选 side 算。 */
  async cancelOrder(market: OutcomeMarket, outcomeSide: OutcomeSide, oid: number): Promise<void> {
    await this.client.cancel({
      cancels: [{ a: market.assetIdFor(outcomeSide), o: oid }],
    });
  }

  // ---------------------------------------------------------------------------
  // Convert（HL `userOutcome` L1 action，HIP-4「manually split and merge」）：
  // 不经 OutcomeOrderSession——没有 cloid / 挂单生命周期，是一次性生效的账户状态变更
  // （镜像 submitOrder 不需要的那部分，与 cancelOrder 同样 fire-and-forget）。
  // amount 收口在 `market.formatSize`：split 的「X quote token」在 HIP-4 下铸出 X 份 Yes + X 份
  // No，与份额同精度；BigNumber 安全由 formatSize 自身把关（非法 / 非正一律抛错，不吞进 wire）。
  // ---------------------------------------------------------------------------

  /** Split：X quote token → X 份 Yes + X 份 No（`outcome` = market 自身）。 */
  async splitOutcome(market: OutcomeMarket, amount: string): Promise<void> {
    const wireAmount = market.formatSize(amount);
    await this.client.userOutcome({
      splitOutcome: { outcome: market.outcomeId, amount: wireAmount },
    });
  }

  /** Merge Outcome：X 份 Yes + X 份 No → X quote token（`outcome` = market 自身）。 */
  async mergeOutcome(market: OutcomeMarket, amount: string): Promise<void> {
    const wireAmount = market.formatSize(amount);
    await this.client.userOutcome({
      mergeOutcome: { outcome: market.outcomeId, amount: wireAmount },
    });
  }

  /**
   * Merge Question：question 名下每个 outcome 各 X 份 Yes → X quote token。wire 只认
   * `question` + `amount`，与具体某个 outcome 无关——`market` 仅用于按份额精度规整 amount
   * （question 名下各 outcome 当前共用同一 `OUTCOME_SZ_DECIMALS`，见该常量注释）。
   */
  async mergeQuestion(market: OutcomeMarket, questionId: number, amount: string): Promise<void> {
    const wireAmount = market.formatSize(amount);
    await this.client.userOutcome({
      mergeQuestion: { question: questionId, amount: wireAmount },
    });
  }

  /** Negate：X 份 No（某 outcome）→ question 名下其余每个 outcome 各 X 份 Yes。 */
  async negateOutcome(market: OutcomeMarket, questionId: number, amount: string): Promise<void> {
    const wireAmount = market.formatSize(amount);
    await this.client.userOutcome({
      negateOutcome: { question: questionId, outcome: market.outcomeId, amount: wireAmount },
    });
  }

  /** kernel 回执 tag → OutcomeOrderSession 迁移 + 结果（缺腿 / 畸形 = unknown；字符串受理态 = resting 无 oid）。 */
  private applyStatus(wire: unknown, cloid: Cloid): PlaceOutcomeOrderResult {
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
        this.session.markUnknown(cloid);
        return { cloid, status: "unknown" };
    }
  }
}

/**
 * Convert 写抛错二分（下单失败已改走 kernel `classifyL1ActionFailure`，ADR-0187）：
 * HL 明确拒绝 / 确定没发出 → `rejected`；其余传输态不明（含超时）→ `unknown`。
 */
export function classifyPlacementFailure(error: unknown): "rejected" | "unknown" {
  if (error instanceof TransportError) return "unknown";
  return error instanceof ApiRequestError ||
    error instanceof ValidationError ||
    classifyWalletError(error) !== "unknown" ||
    (isRecord(error) && error["requestSent"] === false)
    ? "rejected"
    : "unknown";
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null;
}
