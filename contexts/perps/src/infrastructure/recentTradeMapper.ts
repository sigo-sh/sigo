import { isValidAddress, type Address } from "@sigla/shared-kernel/server";

import { RecentTrade } from "../domain/entities/RecentTrade";

/** HL REST `recentTrades` 与 WS `trades` 共用的 wire shape。 */
export interface RecentTradeWire {
  readonly coin: string;
  readonly side: "B" | "A";
  readonly px: string;
  readonly sz: string;
  readonly hash: string;
  readonly time: number;
  readonly tid: number;
  /** `[buyer, seller]`；WS 帧带，REST 快照不保证带。 */
  readonly users?: ReadonlyArray<string>;
}

/**
 * 容错解码：`users` 缺失、不是两个地址、或任一地址畸形时，对应字段留空，绝不抛错。
 * 单独校验每一项——一侧合法不该被另一侧拖累。
 */
function decodeUser(users: ReadonlyArray<string> | undefined, index: 0 | 1): Address | undefined {
  const value = users?.[index];
  return isValidAddress(value) ? value : undefined;
}

export function mapRecentTrade(raw: RecentTradeWire): RecentTrade {
  const buyer = decodeUser(raw.users, 0);
  const seller = decodeUser(raw.users, 1);
  return new RecentTrade({
    coin: raw.coin,
    side: raw.side === "B" ? "buy" : "sell",
    price: raw.px,
    size: raw.sz,
    hash: raw.hash,
    timestamp: raw.time,
    tid: raw.tid,
    ...(buyer === undefined ? {} : { buyer }),
    ...(seller === undefined ? {} : { seller }),
  });
}
