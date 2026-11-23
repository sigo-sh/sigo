import type { InfoClient } from "@nktkas/hyperliquid";

import type { Address, Cloid, RawInfoRequester } from "@sigla/shared-kernel";

import { isOutcomeCoin, type OutcomeBrowseMarket } from "../domain/entities/OutcomeQuestion";
import { parseOutcomeDescriptionMetadata } from "../domain/metadata/outcomeCategory";
import type { OutcomeTemplate, OutcomeTemplateRole } from "../domain/metadata/outcomeTemplate";
import type { OutcomeOrderAuthority } from "../domain/order/OutcomeOrderAuthority";
import {
  projectOutcomeBrowseMarkets,
  type OutcomeMarketDataDto,
  type OutcomeMetaDto,
  type OutcomeMetaWire,
} from "./outcomeUniverseDto";

/** 复用 InfoClient 自己的 transport 发 SDK 无具名方法的 `/info` type（同一条并发去重 / 429 背压）。 */
function rawInfoRequesterOf(client: InfoClient): RawInfoRequester {
  return {
    request: <T>(payload: unknown, signal?: AbortSignal) =>
      client.config_.transport.request<T>("info", payload, signal),
  };
}

type OutcomeMetaOutcome = OutcomeMetaWire["outcomes"][number];

function isStringPair(value: unknown): value is readonly [string, string] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === "string" &&
    typeof value[1] === "string"
  );
}

/** 模板 `role`：`"question"` / `{ standaloneOutcome: { sideNames } }` / `{ questionOutcome: { parent } }`。 */
function decodeTemplateRole(role: unknown): OutcomeTemplateRole {
  if (role === "question") return { kind: "question" };
  if (typeof role !== "object" || role === null) return { kind: "unrecognized" };
  const { standaloneOutcome, questionOutcome } = role as {
    standaloneOutcome?: { sideNames?: unknown };
    questionOutcome?: { parent?: unknown };
  };
  if (isStringPair(standaloneOutcome?.sideNames)) {
    return { kind: "standaloneOutcome", sideNames: standaloneOutcome.sideNames };
  }
  if (typeof questionOutcome?.parent === "string") {
    return { kind: "questionOutcome", parent: questionOutcome.parent };
  }
  return { kind: "unrecognized" };
}

/**
 * `outcomeTemplates` wire → 模板列表（标题 / 两侧名 / keyword hint / 分类）；按 id 建表在投影里做。
 * SDK 0.33 无该 type 的 schema，逐字段收窄；形状不符的条目跳过。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/hip-4-deployer-actions
 */
function decodeOutcomeTemplates(wire: unknown): ReadonlyArray<OutcomeTemplate> {
  if (!Array.isArray(wire)) return [];
  return wire.flatMap((entry: unknown): OutcomeTemplate[] => {
    if (typeof entry !== "object" || entry === null) return [];
    const { id, name, description, keywords, role } = entry as Record<string, unknown>;
    if (typeof id !== "string" || typeof name !== "string" || typeof description !== "string") {
      return [];
    }
    if (!Array.isArray(keywords) || !keywords.every(isStringPair)) return [];
    return [
      {
        id,
        name,
        keywords: keywords.map(([keyword, hint]) => ({ name: keyword, hint })),
        role: decodeTemplateRole(role),
        category: parseOutcomeDescriptionMetadata(description)["category"],
        description,
      },
    ];
  });
}

/**
 * `settledOutcome` wire → 与 `outcomeMeta.outcomes[]` 同形的一条 outcome（`spec` 就是下架前的那条）。
 * SDK 无该 type；gitbook 未写，形状取自官方前端 bundle + testnet 实测：`{ spec, settleFraction, details }`，
 * 未知 id 返回 `null`。形状不符一律 `undefined`（调用方退化，不当成功）。
 */
export function decodeSettledOutcome(
  wire: unknown,
  outcomeId: number,
): OutcomeMetaOutcome | undefined {
  if (typeof wire !== "object" || wire === null) return undefined;
  const { spec } = wire as { spec?: unknown };
  if (typeof spec !== "object" || spec === null) return undefined;
  const { name, description, sideSpecs } = spec as Record<string, unknown>;
  if (typeof name !== "string" || typeof description !== "string" || !Array.isArray(sideSpecs)) {
    return undefined;
  }
  const sides = sideSpecs.flatMap((side: unknown) =>
    typeof side === "object" &&
    side !== null &&
    typeof (side as { name?: unknown }).name === "string"
      ? [{ name: (side as { name: string }).name }]
      : [],
  );
  if (sides.length !== sideSpecs.length) return undefined;
  const { quoteToken, venue } = spec as { quoteToken?: unknown; venue?: unknown };
  return {
    outcome: outcomeId,
    name,
    description,
    sideSpecs: sides,
    quoteToken: typeof quoteToken === "string" ? quoteToken : "USDC",
    ...(typeof venue === "string" ? { venue } : {}),
  };
}

export class OutcomeInfoRepository {
  private readonly client: InfoClient;
  private readonly rawInfo: RawInfoRequester;

  constructor(client: InfoClient, rawInfo: RawInfoRequester = rawInfoRequesterOf(client)) {
    this.client = client;
    this.rawInfo = rawInfo;
  }

  /** 按 cloid 查订单权威态（`orderStatus` 的 `oid` 字段接受 16-byte hex cloid）；失败上抛，由调用方保留 unknown。 */
  async getOrderAuthority(
    address: Address,
    cloid: Cloid,
    signal?: AbortSignal,
  ): Promise<OutcomeOrderAuthority> {
    const response = await this.client.orderStatus({ user: address, oid: cloid }, signal);
    if (response.status === "unknownOid") return { status: "unknown" };
    const orderStatus = response.order.status;
    if (orderStatus === "rejected" || orderStatus.endsWith("Rejected")) {
      return { status: "rejected", reason: orderStatus };
    }
    return { status: "existing", orderStatus, oid: response.order.order.oid };
  }

  /** 模板表；失败降级为空表（标题退回人类化 id）。 */
  private getTemplates(): Promise<ReadonlyArray<OutcomeTemplate>> {
    return Promise.resolve()
      .then(() => this.rawInfo.request<unknown>({ type: "outcomeTemplates" }))
      .then(decodeOutcomeTemplates)
      .catch((): ReadonlyArray<OutcomeTemplate> => []);
  }

  /**
   * 已结算（已从 `outcomeMeta` 下架）outcome 的回查：`settledOutcome` 取回下架前的 spec，按 standalone
   * 投影成浏览市场（名字 / 两侧名与在架市场同一套 template 渲染）。已结算是不可变事实，调用方可永久缓存。
   * 未知 id 或形状不符 → 空数组；请求失败向上抛（由调用方的查询缓存重试 / 呈错）。
   */
  async getSettledOutcomeMarkets(outcomeId: number): Promise<ReadonlyArray<OutcomeBrowseMarket>> {
    const [wire, templates] = await Promise.all([
      this.rawInfo.request<unknown>({ type: "settledOutcome", outcome: outcomeId }),
      this.getTemplates(),
    ]);
    const outcome = decodeSettledOutcome(wire, outcomeId);
    if (outcome === undefined) return [];
    return projectOutcomeBrowseMarkets({
      meta: { outcomes: [outcome], questions: [] },
      templates,
      perpCategories: [],
    });
  }

  /**
   * outcome 浏览 universe 的**慢变**缓存单元（wire DTO，JSON 往返安全，可落盘）：市场名单 / 标题 / 分类。
   * 实时价归 {@link getOutcomeMarketDataDto}；实体经 `projectOutcomeBrowseMarkets` 记忆化投影（ADR-0169）。
   */
  async getOutcomeMetaDto(): Promise<OutcomeMetaDto> {
    const [meta, templates, perpCategories] = await Promise.all([
      this.client.outcomeMeta(),
      // 模板与 perp 分类只决定标题与浏览分组：失败时降级为空表（模板标题退回人类化 id，
      // Recurring 仍归 Crypto，其余归 Other），不拖垮整页。
      this.getTemplates(),
      Promise.resolve()
        .then(() => this.client.perpCategories())
        .then((entries) => entries.map(([coin, category]) => [coin, category] as const))
        .catch((): ReadonlyArray<readonly [string, string]> => []),
    ]);
    return { meta, templates, perpCategories };
  }

  /**
   * outcome 的**实时**市场数据（Yes 概率 / 24h 量 / OI 输入，不落盘）。
   * allMids / spot ctx 是全市场载荷，只留 outcome coin（`#<n>`）；投影按 meta 里的 outcome coin 查，
   * 故与 meta 解耦、不必等 meta 先到。
   */
  async getOutcomeMarketDataDto(): Promise<OutcomeMarketDataDto> {
    const [mids, [, assetCtxs]] = await Promise.all([
      this.client.allMids(),
      this.client.spotMetaAndAssetCtxs(),
    ]);
    return {
      mids: Object.fromEntries(Object.entries(mids).filter(([coin]) => isOutcomeCoin(coin))),
      assetCtxs: assetCtxs
        .filter((ctx) => isOutcomeCoin(ctx.coin))
        .map((ctx) => ({
          coin: ctx.coin,
          dayNtlVlm: ctx.dayNtlVlm,
          circulatingSupply: ctx.circulatingSupply,
          markPx: ctx.markPx,
        })),
    };
  }

  /** meta + live 的实体投影（集成测试 / 脚本用；hook 走两条 DTO 缓存 + 投影）。 */
  async getOutcomeBrowseMarkets(): Promise<ReadonlyArray<OutcomeBrowseMarket>> {
    const [meta, live] = await Promise.all([
      this.getOutcomeMetaDto(),
      this.getOutcomeMarketDataDto(),
    ]);
    return projectOutcomeBrowseMarkets(meta, live);
  }
}
