// Bot 写端口的值契约；领域规划器与 application 共用，不依赖 Bot 实现。

/** 幂等键的命名空间：缺省 = 收盘下单。 */
export type LiveWriteSource = "sync" | "lifecycle" | "breakout_sync" | "breakout_replace";

export interface LiveWriteRequest {
  deploymentId: string;
  /**
   * 幂等键：同一部署、同一根 K 线、同一序号只会下一次，cloid 由它派生（§12 第 7 条）。`source: "sync"` = 分钟对账补挂的
   * 离场单（`barOpenTime` 取补挂那一分钟的起点），和收盘下单分开命名空间，免得撞键（SIGLA-2045）。`source: "lifecycle"` =
   * 暂停 / 停止 / 换版本 / 回撤上限发出的撤单与平仓（`barOpenTime` 取操作那一刻，SIGLA-2047）。
   */
  key: { barOpenTime: number; seq: number; source?: LiveWriteSource };
  /** 部署覆盖层的输入（§12 第 3 条）：Bot 闸用它做「只能更严」的检查。 */
  override: { coin: string; leverage: number; maxOrderNotionalUsd: string };
  /**
   * 开实盘授权的 id（SIG-90）：只在部署启动那一笔（首笔写）带，交易执行环境凭它把部署绑进实盘名册；之后按部署 id 认，不再带。
   */
  grantId?: string | undefined;
  action:
    | {
        kind: "order";
        coin: string;
        side: "buy" | "sell";
        size: string;
        type: "ioc" | "gtc";
        limitPx: string | null;
        /** 突破开仓的触发价；IOC 为 stop-market，GTC 为 stop-limit。 */
        triggerPx?: string;
        /** 缺省为突破止损触发；tp 只用于带数量的 reduce-only 止盈。 */
        triggerKind?: "tp";
        /** 突破反手单的 wire 数量中用于冲销旧仓的数量。 */
        reversalSize?: string;
        reduceOnly: boolean;
      }
    | {
        kind: "position_tpsl";
        coin: string;
        tpTriggerPx: string | null;
        slTriggerPx: string | null;
      }
    | { kind: "trailing_stop"; coin: string; retracementPx: string; activationPx: string | null }
    | { kind: "cancel"; coin: string; oids: number[] }
    | { kind: "set_leverage"; coin: string; leverage: number; isolated: true };
}

export type LiveWriteOutcome = { breakoutFallback?: "trigger_already_crossed" } & (
  | {
      status: "applied";
      orders?: { oid: number; cloid: string | null; role: "tp" | "sl" | "trailing" }[];
    } // set_leverage、cancel 等不产生订单的动作成功
  | {
      status: "filled";
      cloid: string;
      oid: number;
      filledSize: string;
      avgPx: string;
      fee?: string;
    }
  | {
      status: "partially_filled";
      cloid: string;
      oid: number;
      filledSize: string;
      avgPx: string;
      fee?: string;
    }
  | { status: "resting"; cloid: string; oid: number }
  | { status: "rejected"; cloid: string | null; reason: string } // HL 拒单，原因照抄 HL
  | { status: "denied"; reasons: string[] } // 风控闸拒（含「需要审批」按拒处理）
  | { status: "unknown"; cloid: string } // 发出去了但查不到结果 → 部署立即暂停
);

export const BREAKOUT_UNAVAILABLE = "breakout_trigger_unavailable";

export interface LiveBreakout {
  readonly side: "buy" | "sell";
  readonly barOpenTime: number;
  readonly reversalSize?: string;
  readonly placement?: {
    readonly triggerPx: string;
    readonly limitPx: string | null;
    readonly type: "ioc" | "gtc";
  };
  readonly replacesOid?: number;
  /** 净量改挂被明确拒绝后，原反手单只等待撤单。 */
  readonly replacementAbandoned?: true;
}

export function breakoutOf(request: LiveWriteRequest): LiveBreakout | undefined {
  const { action, key } = request;
  if (action.kind !== "order" || action.triggerPx === undefined || action.triggerKind === "tp")
    return undefined;
  return {
    side: action.side,
    barOpenTime: key.barOpenTime,
    placement: { triggerPx: action.triggerPx, limitPx: action.limitPx, type: action.type },
    ...(action.reversalSize === undefined ? {} : { reversalSize: action.reversalSize }),
  };
}

/** 仓位级离场单的腿：一次 positionTpsl 下的止盈 / 止损各一个 cloid。 */
export type LiveCloidLeg = "tp" | "sl";

/**
 * 幂等键的文本形式「命名空间:K 线:序号」（SIGLA-2041）：Bot 按（部署, 它）认出重发的同一笔、读回原结果，也拿它派生 cloid。
 */
export function liveWriteKeyOf(key: LiveWriteRequest["key"]): string {
  return [key.source ?? "bar", String(key.barOpenTime), String(key.seq)].join(":");
}

/**
 * 实盘写的 HL cloid（SIGLA-2041，spec §12 第 7 条）：部署 + 幂等键（`liveWriteKeyOf`，+ 腿）→ SHA-256 截前 16 字节、最高位置 1，
 * 做法同 Bot 的 `hlCloidOf`，种子前缀不同（`sigla-strategy:`），两边的单号不会相撞。strategy 与 Bot 共用这一份：Bot 按它登记执行
 * 账本、认出重发，RPC 断了 strategy 自己算出它去 `orderStatus` 查单（SIGLA-2049）。
 * 🔴 规则一改，重启前后同一笔就对不上、会重复下单；`write.test.ts` 冻结了一个样例。
 * 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order（cloid：128 bit hex）
 */
export async function liveCloidOf(
  deploymentId: string,
  writeKey: string,
  leg: LiveCloidLeg | null = null,
): Promise<`0x${string}`> {
  const seed = [
    "sigla-strategy:cloid",
    deploymentId,
    writeKey,
    ...(leg === null ? [] : [leg]),
  ].join(":");
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed)),
  ).slice(0, 16);
  digest[0] = (digest[0] ?? 0) | 0x80;
  return `0x${[...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
