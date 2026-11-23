/**
 * bookDto — CLOB `GET /book`（`OrderBookSummary`）的线格式（ADR-0065 决策 3；findings/01 §3.1）。
 *
 * 只声明读端真消费的字段；`market` / `neg_risk` / `min_order_size` 线上有但本面不用 → 不声明（YAGNI）。
 */

/** 一档：price/size 皆价格/数量**字符串**，永不转 number。 */
export interface BookLevelDto {
  readonly price: string;
  readonly size: string;
}

export interface OrderBookSummaryDto {
  /** token id（= 请求的 `token_id`）。 */
  readonly asset_id: string;
  /** 服务端时刻，13 位毫秒串（与 WS 帧同一时钟同一单位——实测坐实，故可直接比大小做竞态守卫）。 */
  readonly timestamp: string;
  /** 盘口内容 hash（与 WS `book` 帧的 hash 同源——实测同刻两者完全相同）。 */
  readonly hash: string;
  /**
   * ⚠️ **协议原始序：bids 价【升】序、asks 价【降】序 —— 最优价在末档。**
   * 官方文档称的相反顺序是错的，见 ADR-0065 Addendum 4。归一在 `mapBook`，下游永不再碰。
   */
  readonly bids: readonly BookLevelDto[];
  readonly asks: readonly BookLevelDto[];
  /** 本 market 的最小价格变动单位（**顺带白拿**，不必为盘口另打 `/tick-size`）。 */
  readonly tick_size: string;
  /**
   * ⚠️ **最后成交价，两侧 token 恒返回同一个未归一的值 —— 方向不可知，不要拿它当某一侧的「Last」。**
   * 见 findings/04。本面的 Last 走 WS `last_trade_price` 帧（带 asset_id，方向自证）。
   */
  readonly last_trade_price?: string;
}
