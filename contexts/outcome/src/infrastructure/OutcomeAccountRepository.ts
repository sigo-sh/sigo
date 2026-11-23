import type { InfoClient } from "@nktkas/hyperliquid";

import { classifyMarket, type Address } from "@sigla/shared-kernel";

import type { OutcomeBalanceFields } from "../domain/entities/OutcomeBalance";
import { OutcomeFill } from "../domain/entities/OutcomeFill";
import { OutcomeHistoricalOrder } from "../domain/entities/OutcomeHistoricalOrder";
import { OutcomeOpenOrder } from "../domain/entities/OutcomeOpenOrder";
import { normalizeOutcomeBalances } from "./normalizeOutcomeBalances";

/** 用户 spot 余额（含 quoteToken 可用 + outcome token 持仓），来自 spotClearinghouseState。 */
export class OutcomeAccountRepository {
  private readonly client: InfoClient;

  constructor(client: InfoClient) {
    this.client = client;
  }

  async getBalances(address: Address): Promise<ReadonlyArray<OutcomeBalanceFields>> {
    const state = await this.client.spotClearinghouseState({ user: address });
    return normalizeOutcomeBalances(state.balances);
  }

  async getOpenOrders(address: Address): Promise<ReadonlyArray<OutcomeOpenOrder>> {
    const orders = await this.client.frontendOpenOrders({ user: address });
    return orders
      .filter((order) => classifyMarket(order.coin) === "outcome")
      .map(
        (order) =>
          new OutcomeOpenOrder({
            oid: order.oid,
            coin: order.coin,
            side: order.side === "B" ? "buy" : "sell",
            limitPrice: order.limitPx,
            size: order.sz,
            originalSize: order.origSz,
            timestamp: order.timestamp,
            orderType: order.orderType,
          }),
      );
  }

  async getHistoricalOrders(
    address: Address,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<OutcomeHistoricalOrder>> {
    const entries = await this.client.historicalOrders({ user: address }, signal);
    return entries
      .filter(({ order }) => classifyMarket(order.coin) === "outcome")
      .map(
        ({ order, status, statusTimestamp }) =>
          new OutcomeHistoricalOrder({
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

  async getUserFills(
    address: Address,
    aggregateByTime = false,
  ): Promise<ReadonlyArray<OutcomeFill>> {
    const fills = await this.client.userFills({
      user: address,
      ...(aggregateByTime ? { aggregateByTime: true } : {}),
    });
    return fills
      .filter((fill) => classifyMarket(fill.coin) === "outcome")
      .map(
        (fill) =>
          new OutcomeFill({
            oid: fill.oid,
            tid: fill.tid,
            coin: fill.coin,
            side: fill.side === "B" ? "buy" : "sell",
            price: fill.px,
            size: fill.sz,
            timestamp: fill.time,
            crossed: fill.crossed,
            ...(fill.dir !== undefined ? { dir: fill.dir } : {}),
            fee: fill.fee,
            feeToken: fill.feeToken,
            ...(fill.builderFee !== undefined ? { builderFee: fill.builderFee } : {}),
            closedPnl: fill.closedPnl,
            hash: fill.hash,
          }),
      );
  }
}
