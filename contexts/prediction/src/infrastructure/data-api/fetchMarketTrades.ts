/**
 * fetchMarketTrades — 一个 market 的近期成交（Data API `GET /trades`），用于给盘口的 `Last` **冷启动播种**。
 *
 * **为什么需要播种**：`Last` 只认 WS 成交帧（帧带 `asset_id`，方向自证）；REST `/book.last_trade_price`
 * 两侧恒返回同一个值、**方向不可知**，连「取补数」都无从谈起 ⇒ 冷启动只能显 `—`。binary 长周期盘可以忍，
 * 但 updown 只有 5 分钟窗口，大概率整个窗口一直是 `—`，分隔条形同虚设。
 *
 * ⚠️ **本文件的三条参数纪律全部来自实测（2026-07-21 spike，FINDINGS §I），不是照文档写的**：
 *
 * 1. **只能按 `market=<conditionId>` 过滤，不能按 token。** 传 `asset` / `asset_id` **不报错、不过滤**，
 *    直接返回全站成交 firehose ⇒ 会把**别的市场的成交价**渲成本市场的 `Last`，且测不出来。
 *    这是本域最危险的一类坑：写错参数名的失败模式是「静默返回看起来像数据的错数据」。
 * 2. **`takerOnly` 必须显式传 `false`。** 默认 `true` 在市场级**确实丢帧**——实测同一 market 下
 *    默认值的最新成交比真实最新旧 **314~365 秒**，比整个 5m 窗口还长。用默认值播种得到的是
 *    上一个窗口的成交价：**错得像对的**，比显 `—` 更糟。
 *    （ADR-0065 Addendum 6 I-8 对账户面的同款警告，此处证实**同样适用于市场级**。）
 * 3. **时间戳是 10 位「秒」，不是 13 位毫秒。** `/book` 与 WS 都是 13 位 ms ⇒ 必须归一后才能比大小，
 *    否则「种子不覆盖更新的 WS 帧」的守卫会恒判种子更旧（1.7e9 < 1.7e12）而形同虚设。
 */
import { safeBN } from "@sigla/shared-kernel";

import type { TradeObservation } from "../../domain/entities/PredictionOrderBook";
import { dataApiClient } from "./dataApiClient";

/**
 * `/trades` 一行（只声明播种要用的字段——响应还带 profile / title / icon 等展示字段，本面不消费）。
 *
 * ⚠️ **不要依赖 `outcomeIndex` 判方向**：实测它在 firehose 查询下恒为哨兵值 `999`，
 * 只有按 `market=` 过滤后才是真的 `0`/`1`。方向一律用 `asset` 与 clobTokenId 比对。
 */
export interface DataApiTradeDto {
  /** 成交的 clobTokenId —— **方向的唯一可靠判据**。 */
  readonly asset?: string | null;
  /** 以该 `asset` 自身计价的成交价 ∈ 0..1。带浮点噪声（如 `0.5699999939`），按 tick 格式化即可。 */
  readonly price?: number | null;
  /** 🔴 **10 位秒**（非 13 位毫秒）——见文件头纪律 3。 */
  readonly timestamp?: number | null;
}

/** 一笔已归一的成交：`assetId` 自证方向，`timestampMs` 已换算成与 WS / `/book` 同单位。 */
export interface MarketTradeObservation extends TradeObservation {
  readonly assetId: string;
}

/**
 * 取多少条。只为找「每一侧各自最近的那一笔」，不做成交流面板 ⇒ 不必翻页。
 *
 * 取 100 而非个位数，是因为 `takerOnly=false` 下**一次撮合会展开成多行**（各条腿都列出，
 * 实测 13 笔 tx → 26 行），且单边行情下可能连续几十行都落在同一侧 —— 取太少会让对侧恒空。
 */
const TRADE_LIMIT = 100;

/**
 * DTO → 已归一观测。丢弃缺 `asset` / 缺价 / 缺时刻的行（宁可少一笔种子，也不拿残行凑数）。
 *
 * 时刻在此处**一次性**归一为毫秒串——归一点收在 ACL 单点，下游（domain 守卫）不必知道
 * 上游有两种时间单位。
 */
export function mapMarketTrades(
  dtos: readonly DataApiTradeDto[],
): readonly MarketTradeObservation[] {
  const trades: MarketTradeObservation[] = [];
  for (const dto of dtos) {
    if (typeof dto.asset !== "string" || dto.asset === "") continue;
    if (typeof dto.price !== "number" || typeof dto.timestamp !== "number") continue;
    trades.push({
      assetId: dto.asset,
      price: safeBN(dto.price),
      // 🔴 秒 → 毫秒。不归一的话守卫会恒判种子更旧（1.7e9 < 1.7e12），播种等于没做。
      // eslint-disable-next-line quote-format-gate/no-manual-quote-rounding -- 秒→毫秒时间戳，非金额
      timestampMs: safeBN(dto.timestamp).times(1000).toFixed(0),
    });
  }
  return trades;
}

export interface FetchMarketTradesOptions {
  /** Gamma market 的 `conditionId` —— **唯一可用的过滤键**（token 级过滤不存在，见文件头纪律 1）。 */
  readonly conditionId: string;
  readonly signal?: AbortSignal;
}

/** 该 market 的近期成交，服务端按时刻**降序**返回（实测稳定），已归一为毫秒时刻。 */
export async function fetchMarketTrades(
  options: FetchMarketTradesOptions,
): Promise<readonly MarketTradeObservation[]> {
  const { conditionId, signal } = options;
  const dtos = await dataApiClient
    .get("trades", {
      searchParams: {
        market: conditionId,
        // 🔴 见文件头纪律 2——默认 true 会丢掉数百秒的成交。
        takerOnly: false,
        limit: TRADE_LIMIT,
      },
      ...(signal ? { signal } : {}),
    })
    .json<readonly DataApiTradeDto[]>();
  return mapMarketTrades(dtos);
}
