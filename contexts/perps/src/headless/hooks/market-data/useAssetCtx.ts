/**
 * useAssetCtx / useMarkPrice — 单 coin 实时 ctx（markPx / funding / OI / 24h vol 等）
 * 的行情层叶子直订（ADR-0015）。
 *
 * - `useAssetCtx`：整份 ctx（行情条等多字段消费者）
 * - `useMarkPrice`：只订 `ctx.markPx` 标量——持仓行单元格用；funding/OI 等其他
 *   字段变化不触发重渲。coin 未就位（undefined / 空串）时不订阅（平仓弹窗未打开等场景）。
 *
 * 本文件三个读口都只认本次订阅推来的 ctx（`currentSubscriptionCtx`）：反手 / 市价平仓 / TP-SL
 * 宿主拿它作签名锚价，feed 退订后保留的陈 ctx 不能漏进来（ADR-0153）。
 */
import { useEffect } from "react";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { AssetCtx } from "../../../domain/entities/AssetCtx";
import { currentSubscriptionCtx } from "../../../infrastructure/realtime/marketDataFeeds";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useDisplayStore } from "./useDisplaySelection";

export function useAssetCtx(
  coin: string | undefined,
  demand: MarketDataDemand,
): AssetCtx | undefined {
  const feed = usePerpsRuntime().assetCtx;
  const { display, data } = demand;
  // 订阅只跟数据需求走：sheet 遮挡（display=false）不退订，已收到的 ctx 原样保留（ADR-0130）。
  useEffect(() => (coin && data ? feed.retain(coin) : undefined), [feed, coin, data]);
  // "" 是「无 coin」的惰性 entry key：永不 retain → 永不订阅，恒为 undefined（同
  // useMarkPrice）。壳里 `market?.coin ?? ""` 的写法会把空串当真 coin 传进来，故守卫
  // 必须认空串而非只认 undefined——否则 HL 拒 {"type":"activeAssetCtx","coin":""}。
  // （market 未解析时行情条照常渲染、值为 "—"，不能顺手订阅空币）
  return useDisplayStore(feed.storeFor(coin ?? ""), currentSubscriptionCtx, display);
}

export function useMarkPrice(
  coin: string | undefined,
  demand: MarketDataDemand,
): string | undefined {
  const feed = usePerpsRuntime().assetCtx;
  const { display, data } = demand;
  useEffect(() => (coin && data ? feed.retain(coin) : undefined), [feed, coin, data]);
  // coin 未就位（undefined / 空串）时读 "" 的惰性 entry：永不 retain → 永不订阅
  return useDisplayStore(
    feed.storeFor(coin ?? ""),
    (s) => currentSubscriptionCtx(s)?.markPx,
    display,
  );
}

/**
 * 命令式读某 coin 当前 markPx 快照（非 hook、非响应式）——持仓行动作在点击时刻锚定
 * 市价参考价用（「免确认」直接平仓 / 调保证金弹窗打开时的预览口径）。缺数据回退 ""。
 * 平台中立 seam：壳层（apps/web）的持仓动作编排经 `.` 门消费，不再深入 perpsRuntime。
 */
export function useReadMarkSnapshot(): (coin: string) => string {
  const feed = usePerpsRuntime().assetCtx;
  return (coin) => currentSubscriptionCtx(feed.storeFor(coin).getState())?.markPx ?? "";
}
