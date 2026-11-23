import { isValidAddress, type Address } from "@sigla/shared-kernel";

import { SpotRecentTrade } from "../domain/entities/SpotRecentTrade";
import type { SpotTrade } from "./spotChannels";

/**
 * 容错解码：`users` 缺失、不是两个地址、或任一地址畸形时，对应字段留空，绝不抛错。
 * 单独校验每一项——一侧合法不该被另一侧拖累。
 */
function decodeUser(users: ReadonlyArray<string> | undefined, index: 0 | 1): Address | undefined {
  const value = users?.[index];
  return isValidAddress(value) ? value : undefined;
}

/**
 * spot 成交流 DTO → 读模型（ACL）。
 * feed 侧仍存 DTO（web 的 `OrderBookPanel` 直接吃它），要 identity / Explorer 可追溯性的消费方
 * 经本投影拿实体，别在渲染层重算。`coin` 由调用方传入：DTO 自身不带 pair 标识。
 */
export function projectSpotRecentTrades(
  coin: string,
  trades: ReadonlyArray<SpotTrade>,
): ReadonlyArray<SpotRecentTrade> {
  return trades.map((raw) => {
    const buyer = decodeUser(raw.users, 0);
    const seller = decodeUser(raw.users, 1);
    return new SpotRecentTrade({
      coin,
      price: raw.px,
      size: raw.sz,
      side: raw.side,
      hash: raw.hash,
      timestamp: raw.time,
      tid: raw.tid,
      ...(buyer === undefined ? {} : { buyer }),
      ...(seller === undefined ? {} : { seller }),
    });
  });
}
