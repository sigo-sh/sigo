/**
 * PerpsAccountActivityRepository — 主 perp DEX 的订单 / TWAP 一次性 REST 读（服务端，`@sigla/perps/server` 门；bot
 * `hl__get_orders` / `hl__get_trade_history`，SIGLA-1823）。壳的实时挂单 / TWAP 走 WS，不经这里。
 *
 * HL 这几个 `/info` 读回的是全品类（主 DEX + HIP-3 + spot + outcome），这里只留主 perp DEX；wire 解码复用
 * {@link PerpsInfoRepository} / `accountMappers`（与 App 同一份）。请求体与 spot `/server` 门的同名读一致
 * （`SpotAccountActivityRepository`），bot 的在途合并只打一次上游。
 */
import type { InfoClient } from "@nktkas/hyperliquid";

import type { Address, Cloid } from "@sigla/shared-kernel/server";

import type {
  HistoricalOrderEntry,
  OpenOrder,
  TwapHistoryEntry,
  UserFill,
} from "../domain/entities/AccountDto";
import { isMainDexPerpCoin } from "../domain/entities/mainDexPerpCoin";
import { mapHistoricalOrderEntry, mapUserFill, type SdkUserFill } from "./accountMappers";
import { PerpsInfoRepository } from "./PerpsInfoRepository";

export class PerpsAccountActivityRepository {
  private readonly client: InfoClient;
  private readonly info: PerpsInfoRepository;

  constructor(client: InfoClient) {
    this.client = client;
    this.info = new PerpsInfoRepository(client);
  }

  async getMainDexOpenOrders(addr: Address): Promise<ReadonlyArray<OpenOrder>> {
    const orders = await this.info.getOpenOrders(addr);
    return orders.filter((order) => isMainDexPerpCoin(order.coin));
  }

  /** 历史订单（每个状态事件一条，至多 2000 条）中的主 DEX perp 单。 */
  async getMainDexHistoricalOrders(addr: Address): Promise<ReadonlyArray<HistoricalOrderEntry>> {
    const entries = await this.info.getHistoricalOrders(addr);
    return entries.filter((entry) => isMainDexPerpCoin(entry.order.coin));
  }

  /**
   * 按 oid 或 cloid 单查权威订单状态（HL `orderStatus`，`oid` 字段两者都收）；`unknownOid` 或该单不在主 DEX perp → null。
   * 见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid
   */
  async getMainDexOrderStatus(
    addr: Address,
    oid: number | Cloid,
  ): Promise<HistoricalOrderEntry | null> {
    const response = await this.client.orderStatus({ user: addr, oid });
    if (response.status === "unknownOid") return null;
    const entry = mapHistoricalOrderEntry(response.order);
    return isMainDexPerpCoin(entry.order.coin) ? entry : null;
  }

  /** TWAP 历史（`twapHistory`，每条 = 一次状态事件 + 创建时快照）中的主 DEX perp 母单。 */
  async getMainDexTwapHistory(addr: Address): Promise<ReadonlyArray<TwapHistoryEntry>> {
    const entries = await this.info.getTwapHistory(addr);
    return entries.filter((entry) => isMainDexPerpCoin(entry.state.coin));
  }

  /**
   * TWAP 子单成交（`userTwapSliceFills`，至多最近 2000 条）中的主 DEX perp 子单，保留母单 `twapId`。
   * 🔴 `userFillsByTime` 不含 TWAP 子单成交（testnet 2026-10-30 实测：窗口内 81 笔子单、0 笔出现在 userFillsByTime）。
   */
  async getMainDexTwapSliceFills(
    addr: Address,
  ): Promise<ReadonlyArray<{ readonly twapId: number; readonly fill: UserFill }>> {
    const raw = (await this.client.userTwapSliceFills({ user: addr })) as unknown as ReadonlyArray<{
      readonly fill: SdkUserFill;
      readonly twapId: number;
    }>;
    return raw
      .filter((row) => isMainDexPerpCoin(row.fill.coin))
      .map((row) => ({ twapId: row.twapId, fill: mapUserFill(row.fill) }));
  }
}
