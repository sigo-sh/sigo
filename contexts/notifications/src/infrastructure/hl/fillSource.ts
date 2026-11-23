import { z } from "zod";

import {
  createHyperliquidRealtime,
  createInfoClient,
  NetworkConfig,
  normalizeAddress,
  type Address,
  type Unsubscribe,
} from "@sigla/shared-kernel/server";

import type { FillSource } from "../../application/fillStream";
import { PushCoinSchema } from "../../contract/pushIntents";
import type { NotificationFill } from "../../domain/fillWindows";
import { NOTICE_TTL_MS } from "../../domain/pushKinds";

const fillSchema = z.object({
  coin: PushCoinSchema,
  time: z.number().int().nonnegative(),
  tid: z.number().int(),
  oid: z.number().int(),
  hash: z
    .string()
    .max(100)
    .regex(/^0x[0-9a-fA-F]+$/),
});
const frameSchema = z.object({ user: z.string(), fills: z.array(fillSchema) });

export function normalizeNotificationFill(account: string, raw: unknown): NotificationFill {
  const fill = fillSchema.parse(raw);
  return {
    account: account.toLowerCase(),
    coin: fill.coin,
    occurredAt: fill.time,
    eventKey: [
      account.toLowerCase(),
      fill.coin,
      fill.time,
      fill.tid,
      fill.oid,
      fill.hash.toLowerCase(),
    ].join("|"),
  };
}

export async function recoverNotificationFills(
  read: (start: number, end: number) => Promise<readonly unknown[]>,
  account: string,
  from: number,
  until: number,
  receive: (fills: NotificationFill[]) => void,
): Promise<void> {
  let cursor = Math.max(from, until - NOTICE_TTL_MS);
  for (let page = 0; page < 10 && cursor <= until; page += 1) {
    const raw = await read(cursor, until);
    const fills = raw.map((fill) => normalizeNotificationFill(account, fill));
    receive(fills);
    if (raw.length < 2000) return;
    const last = Math.max(...fills.map((fill) => fill.occurredAt));
    // 同毫秒满页时协议没有第二游标；保留恢复欠账并告警，不能 +1 静默漏成交。
    if (last <= cursor) throw new Error("notification recovery timestamp saturated");
    cursor = last;
  }
  throw new Error("notification recovery page budget exceeded");
}

/** 唯一数据源适配口；未来供应商只替换这里的监听、补查和事件归一化。 */
export class HlNotificationSource implements FillSource {
  private readonly network = new NetworkConfig(null);
  private readonly runtime;
  private readonly info;
  private readonly releaseConnection: Unsubscribe;

  constructor(onConnection: (online: boolean) => void) {
    this.network.lockNetwork("testnet");
    this.runtime = createHyperliquidRealtime(this.network);
    this.info = createInfoClient(this.network);
    this.releaseConnection = this.runtime.connection.subscribe(() =>
      onConnection(this.runtime.connection.getSnapshot() === "online"),
    );
  }

  subscribe(
    rawAccount: string,
    receive: (fills: NotificationFill[]) => void,
    fail: () => void,
  ): Unsubscribe {
    const account = normalizeAddress(rawAccount as Address);
    return this.runtime.realtime.transport.shared(
      `userFills:${account}`,
      (emit, options) =>
        this.runtime.realtime.subscriptionClient.userFills(
          { user: account, aggregateByTime: false },
          emit,
          options,
        ),
      (raw) => {
        const frame = frameSchema.safeParse(raw);
        if (!frame.success || frame.data.user.toLowerCase() !== account) {
          fail();
          return;
        }
        // 初始/重连快照也走事件时间与持久去重；首次开启前的历史由 binding.enabled_at 拦截。
        try {
          receive(frame.data.fills.map((fill) => normalizeNotificationFill(account, fill)));
        } catch {
          fail();
        }
      },
      fail,
    );
  }

  recover(
    rawAccount: string,
    from: number,
    until: number,
    receive: (fills: NotificationFill[]) => void,
  ): Promise<void> {
    const account = normalizeAddress(rawAccount as Address);
    return recoverNotificationFills(
      (startTime, endTime) =>
        this.info.userFillsByTime({ user: account, startTime, endTime, aggregateByTime: false }),
      account,
      from,
      until,
      receive,
    );
  }

  close(): void {
    this.releaseConnection();
    this.runtime.close();
  }
}
