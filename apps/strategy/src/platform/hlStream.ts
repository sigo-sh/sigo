import { createHyperliquidRealtime, NetworkConfig } from "@sigla/shared-kernel/server";
import type { CandleChannels, SubscribeAssetCtx } from "@sigla/strategy/server";

// 15m 行情流的连接（SIGLA-2268）：采集 DO 用共享 realtime（ADR-0008：单条 WS + refcount fan-out，SDK keepAlive 15 s ping、5 s
// 收不到 pong 判断线、自动重连与重订）连 HL mainnet——行情在所有环境都只用 mainnet（spec §6）。同 apps/server 的通知数据源
// （`routes/notifications/fillSource.ts`）。DO 主动建立的出站 WebSocket 不能休眠：连着期间 DO 常驻、按时长计费（ADR-0227
// 2026-11-12 修订）。

export function createMainnetArchiveChannels(): {
  candles: CandleChannels;
  assetCtx: SubscribeAssetCtx;
} {
  const network = new NetworkConfig(null);
  network.lockNetwork("mainnet");
  const { realtime, connection } = createHyperliquidRealtime(network);
  const candles: CandleChannels = {
    subscribe: (coin, { confirmed, push, lost }, interval) =>
      realtime.transport.shared(
        `candle:${coin}:${interval}`,
        (emit, options) =>
          realtime.subscriptionClient
            .candle({ coin, interval }, emit, options)
            .then((subscription) => {
              confirmed();
              return subscription;
            }),
        push,
        lost,
      ),
    online: () => connection.getSnapshot() === "online",
    onConnectionChange: (listener) => connection.subscribe(listener),
  };
  return {
    candles,
    assetCtx: (push) =>
      realtime.transport.shared(
        "allDexsAssetCtxs",
        (emit, options) => realtime.subscriptionClient.allDexsAssetCtxs(emit, options),
        push,
      ),
  };
}
