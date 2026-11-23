/**
 * SpotInfoRepository — spot 市场元数据读取（HL `spotMetaAndAssetCtxs`）。
 *
 * Wave 4（ADR-0030）后只返回 markets 静态元数据（60s 刷一次）；实时 ctx 行情
 * 由 SpotAssetCtxsFeed（spotAssetCtxs WS）驱动。
 *
 * universe[i] 与 assetCtxs[i] 按下标对应（同 perps metaAndAssetCtxs 模式）。
 * HL spot universe 条目名为 "@N" 格式（如 @1、@2），pair 名从 tokens[0]/tokens[1]
 * 两个 token 名拼出（"BASE/QUOTE"）。isCanonical 在 mainnet/testnet 几乎全为 false，
 * 不可用于有效性判断——只要 base + quote token 都存在即视为有效 pair。
 */
import type { InfoClient } from "@nktkas/hyperliquid";

import {
  classifyMarket,
  isAbortError,
  spotTokenDisplayName,
  type Address,
  type Cloid,
  type Network,
  type SpotTokenLinks,
} from "@sigla/shared-kernel";

import type { SpotTwapHistoryEntry, SpotTwapSliceFillDto } from "../domain/account/SpotAccountDto";
import { SpotFill, type SpotFillFields } from "../domain/entities/SpotFill";
import { SpotHistoricalOrder } from "../domain/entities/SpotHistoricalOrder";
import type { SpotOrderAuthority } from "../domain/order/SpotOrderAuthority";
import {
  mapSpotTwapHistoryEntry,
  mapSpotTwapSliceFill,
  type SdkTwapHistoryEntry,
  type SdkTwapSliceFill,
} from "./account/spotTwapMappers";
import type { SpotMarketFieldsDto, SpotMetadataDto } from "./catalog/spotMetadataDto";
import {
  decodeTokenAnnotationLinks,
  requestTokenAnnotation,
} from "./catalog/spotTokenAnnotationDto";
import type { RawLevel, SpotBboSnapshot, SpotTrade } from "./spotChannels";
import { isStrictSpotToken } from "./strictSpotTokenIds";

/**
 * HyperEVM 原生 gas token（HYPE）的 Core token index，按网络写死，与官方前端同口径
 * （bundle `l3 = Mainnet ? 150 : 1105`）。
 *
 * 🔴 不能靠 `evmContract` 判：testnet HYPE 的 `evmContract` 是零地址，**mainnet 是 `null`**
 * （2026-10-04 两网 spotMeta 实测）。HYPE 链接的是 HyperEVM 原生余额而非 ERC-20：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/hypercore-less-than-greater-than-hyperevm-transfers
 */
const HYPER_EVM_GAS_TOKEN_INDEX: Record<Network, number> = { mainnet: 150, testnet: 1105 };

/** HL 对未登记全称的 token 回 `null`（也见过空白串）——两者都按「未发布」缺省，不落空串。 */
function fullNameOf(fullName: string | null | undefined): { fullName?: string } {
  const trimmed = fullName?.trim();
  return trimmed ? { fullName: trimmed } : {};
}

function spotFillFields(
  fill: Awaited<ReturnType<InfoClient["userFillsByTime"]>>[number],
): SpotFillFields {
  return {
    oid: fill.oid,
    tid: fill.tid,
    coin: fill.coin,
    side: fill.side === "B" ? "buy" : "sell",
    price: fill.px,
    size: fill.sz,
    timestamp: fill.time,
    crossed: fill.crossed,
    dir: fill.dir,
    fee: fill.fee,
    feeToken: fill.feeToken,
    ...(fill.builderFee !== undefined ? { builderFee: fill.builderFee } : {}),
    closedPnl: fill.closedPnl,
    hash: fill.hash,
  };
}

export class SpotInfoRepository {
  private readonly client: InfoClient;
  private readonly network: Network;

  constructor(client: InfoClient, network: Network) {
    this.client = client;
    this.network = network;
  }

  async getOrderAuthority(address: Address, cloid: Cloid): Promise<SpotOrderAuthority> {
    const response = await this.client.orderStatus({ user: address, oid: cloid });
    if (response.status === "unknownOid") return { status: "unknown" };
    const orderStatus = response.order.status;
    if (orderStatus === "rejected" || orderStatus.endsWith("Rejected")) {
      return { status: "rejected", reason: orderStatus };
    }
    return {
      status: "existing",
      orderStatus,
      oid: response.order.order.oid,
      remainingSize: response.order.order.sz,
    };
  }

  /**
   * spot 元数据的缓存单元（wire DTO，JSON 往返安全）；`SpotMarket` 实体经
   * `projectSpotMetadata` 记忆化投影（ADR-0169）。网络相关的派生（`isStrict` /
   * `isHyperEvmNative` / base·quote 显示名）在这里落成纯字段，投影因此与网络无关。
   */
  async getSpotMetadataDto(): Promise<SpotMetadataDto> {
    const [meta] = await this.client.spotMetaAndAssetCtxs();
    const tokensByIndex = new Map(meta.tokens.map((token) => [token.index, token]));
    const markets: SpotMarketFieldsDto[] = [];

    meta.universe.forEach((u) => {
      const baseTokenIdx = u.tokens[0];
      const quoteTokenIdx = u.tokens[1];
      if (baseTokenIdx === undefined || quoteTokenIdx === undefined) return;
      const baseToken = tokensByIndex.get(baseTokenIdx);
      const quoteToken = tokensByIndex.get(quoteTokenIdx);
      if (!baseToken || !quoteToken) return;

      const name = baseToken.name.trim();
      const quote = quoteToken.name.trim();
      markets.push({
        name,
        tokenIdx: baseToken.index,
        assetIndex: u.index,
        wsCoin: u.name,
        szDecimals: baseToken.szDecimals,
        quote,
        quoteTokenIdx,
        tokenId: baseToken.tokenId,
        isCanonical: baseToken.isCanonical,
        isStrict: isStrictSpotToken(this.network, baseToken.tokenId),
        baseDisplayName: spotTokenDisplayName(this.network, baseToken.index, name),
        quoteDisplayName: spotTokenDisplayName(this.network, quoteTokenIdx, quote),
        baseWeiDecimals: baseToken.weiDecimals,
      });
    });

    return {
      markets,
      tokens: meta.tokens.map((token) => ({
        name: token.name.trim(),
        displayName: spotTokenDisplayName(this.network, token.index, token.name.trim()),
        ...fullNameOf(token.fullName),
        index: token.index,
        tokenId: token.tokenId,
        szDecimals: token.szDecimals,
        weiDecimals: token.weiDecimals,
        evmContract:
          token.evmContract === null || token.evmContract === undefined
            ? null
            : {
                address: token.evmContract.address,
                extraWeiDecimals: token.evmContract.evm_extra_wei_decimals,
              },
        isHyperEvmNative: token.index === HYPER_EVM_GAS_TOKEN_INDEX[this.network],
      })),
    };
  }

  /**
   * 真实 BBO 首帧种子；coin 必须传 `SpotMarket.wsCoin` 的 raw identifier。
   *
   * HL `bbo` WS channel **只在 BBO 变化时推帧**、不发订阅快照，冷门 pair 可能几分钟没有一帧；
   * 故订阅同时拉一次 **full precision**（不传 `nSigFigs`/`mantissa`）的 `l2Book` 补首帧。
   * 这不是「从分组档回退」——full precision 首档逐字就是真实 BBO。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#l2-book-snapshot
   */
  async getBboSnapshot(coin: string, signal?: AbortSignal): Promise<SpotBboSnapshot | undefined> {
    const book = await this.client.l2Book({ coin }, signal);
    if (book === null) return undefined;
    const toLevel = (level: { px: string; sz: string } | undefined): RawLevel | null =>
      level === undefined ? null : { px: level.px, sz: level.sz };
    return {
      coin,
      time: book.time,
      bid: toLevel(book.levels[0][0]),
      ask: toLevel(book.levels[1][0]),
    };
  }

  /** 最近市场成交快照；coin 必须传 `SpotMarket.wsCoin` 的 raw identifier。 */
  async getRecentTrades(coin: string, signal?: AbortSignal): Promise<ReadonlyArray<SpotTrade>> {
    const trades = await this.client.recentTrades({ coin }, signal);
    return trades.map((trade) => ({
      px: trade.px,
      sz: trade.sz,
      side: trade.side === "B" ? "buy" : "sell",
      hash: trade.hash,
      time: trade.time,
      tid: trade.tid,
      users: trade.users,
    }));
  }

  async getHistoricalOrders(
    address: Address,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<SpotHistoricalOrder>> {
    const entries = await this.client.historicalOrders({ user: address }, signal);
    return entries
      .filter(({ order }) => classifyMarket(order.coin) === "spot")
      .map(
        ({ order, status, statusTimestamp }) =>
          new SpotHistoricalOrder({
            oid: order.oid,
            coin: order.coin,
            side: order.side === "B" ? "buy" : "sell",
            limitPrice: order.limitPx,
            size: order.sz,
            originalSize: order.origSz,
            timestamp: order.timestamp,
            orderType: order.orderType,
            triggerCondition: order.triggerCondition,
            status,
            statusTimestamp,
          }),
      )
      .sort((left, right) => right.statusTimestamp - left.statusTimestamp);
  }

  /** 可见窗口成交由 HL 聚合，保留 px/sz 原串。 */
  async getUserFillsByTime(
    address: Address,
    coin: string,
    startTime: number,
    endTime: number,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<SpotFillFields>> {
    const fills = await this.client.userFillsByTime(
      { user: address, startTime, endTime, aggregateByTime: true },
      signal,
    );
    return fills.filter((fill) => fill.coin === coin).map(spotFillFields);
  }

  async getUserFills(address: Address, aggregateByTime = false): Promise<ReadonlyArray<SpotFill>> {
    const fills = await this.client.userFills({
      user: address,
      ...(aggregateByTime ? { aggregateByTime: true } : {}),
    });
    return fills
      .filter((fill) => classifyMarket(fill.coin) === "spot")
      .map((fill) => new SpotFill(spotFillFields(fill)));
  }

  /**
   * 现货 TWAP 历史（HL `twapHistory`，用户级含全品类）：每条 = 一次状态事件 + 状态快照。
   * 按 `classifyMarket(coin)` 只留 spot 母单，避免误把 perp 母单塞进现货读模型。
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
   */
  async getTwapHistory(address: Address): Promise<ReadonlyArray<SpotTwapHistoryEntry>> {
    const raw = (await this.client.twapHistory({
      user: address,
    })) as unknown as ReadonlyArray<SdkTwapHistoryEntry>;
    return raw
      .filter((entry) => classifyMarket(entry.state.coin) === "spot")
      .map(mapSpotTwapHistoryEntry);
  }

  /** 现货 TWAP 子单成交（HL `userTwapSliceFills`）；只留 spot 子单，保留母单 twapId。 */
  async getTwapSliceFills(address: Address): Promise<ReadonlyArray<SpotTwapSliceFillDto>> {
    const raw = (await this.client.userTwapSliceFills({
      user: address,
    })) as unknown as ReadonlyArray<SdkTwapSliceFill>;
    return raw.filter(({ fill }) => classifyMarket(fill.coin) === "spot").map(mapSpotTwapSliceFill);
  }

  /**
   * base token 的 `tokenAnnotation` 外链兜底（见 {@link decodeTokenAnnotationLinks}）；
   * 未文档化端点，请求失败 / 响应为 `null` 都降级为 `undefined`，不抛给调用方。
   */
  async getTokenAnnotationLinks(
    tokenIndex: number,
    signal?: AbortSignal,
  ): Promise<SpotTokenLinks | undefined> {
    let response;
    try {
      response = await requestTokenAnnotation(this.client, tokenIndex, signal);
    } catch (error) {
      if (isAbortError(error)) throw error;
      return undefined;
    }
    if (response === null) return undefined;
    return decodeTokenAnnotationLinks(response.description);
  }
}

const windowFillProjections = new WeakMap<ReadonlyArray<SpotFillFields>, ReadonlyArray<SpotFill>>();

export function projectSpotUserFillsByTime(
  fills: ReadonlyArray<SpotFillFields>,
): ReadonlyArray<SpotFill> {
  const cached = windowFillProjections.get(fills);
  if (cached) return cached;
  const result = fills.map((fill) => new SpotFill(fill));
  windowFillProjections.set(fills, result);
  return result;
}
