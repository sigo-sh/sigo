import { SubscriptionClient, WebSocketTransport } from "@nktkas/hyperliquid";

import type { NetworkConfig } from "../network/NetworkConfig";
import {
  createHyperliquidConnectionStatus,
  type HyperliquidConnectionStatusSource,
  type OnlineSignal,
} from "./HyperliquidConnectionStatus";
import { HyperliquidTransport, type SubscriptionQuotaExceeded } from "./HyperliquidTransport";
import { createHlRawBookSource, type HlRawBookSource } from "./order-book/HlRawBookSource";

/**
 * 一个部署壳内共享的 HL realtime 依赖。
 *
 * 壳的 composition root 只创建一次，再把同一对象注入各 HL context；对象只表达连接与
 * fan-out 机制，不包含任何 context 解码或市场政策。
 */
export interface HyperliquidRealtime {
  readonly subscriptionClient: SubscriptionClient;
  readonly transport: HyperliquidTransport;
  readonly rawBookSource: HlRawBookSource;
}

/**
 * composition root 持有的 realtime 句柄：`realtime` 注入各 context，`close` 只留在壳里。
 *
 * `close` 不进 {@link HyperliquidRealtime}——各 context 的 deps 直接 extends 它，放进去等于
 * 让任一 context 都能掐断全壳共用的那条 WS。
 */
export interface HyperliquidRealtimeRuntime {
  readonly realtime: HyperliquidRealtime;
  /** 这条 WS 的连接态（SIGLA-1086）；壳级全局指示消费，不按 context 各自探测。 */
  readonly connection: HyperliquidConnectionStatusSource;
  /** 永久关闭底层 WS（含 rews 重连循环），不可再用；供 HMR dispose 等壳级收尾。 */
  readonly close: () => void;
}

interface CreateHyperliquidRealtimeOptions {
  /** 宿主网络在线信号；web 注入 window online/offline，不注入则连接态只看 socket。 */
  readonly onlineSignal?: OnlineSignal;
  /** 壳的错误上报通道：订阅越过本地配额时调用，同 key 只报一次（ADR-0324 决定 5）。 */
  readonly onQuotaExceeded?: (error: SubscriptionQuotaExceeded) => void;
}

/**
 * keepAlive 收紧：SDK 默认 30s ping + 10s pong 超时，静默断线（宿主未报 offline）最坏 ~40s 才发现。
 * HL 服务端 60s 无消息即断连、客户端发 ping 保活
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats），
 * 15s 间隔远在其内，最坏 ~20s 发现半开连接，与官方 footer 实测的 ~20s 转 Offline 持平。
 */
const KEEP_ALIVE = { interval: 15_000, timeout: 5_000 } as const;

export function createHyperliquidRealtime(
  network: NetworkConfig,
  options: CreateHyperliquidRealtimeOptions = {},
): HyperliquidRealtimeRuntime {
  const socket = new WebSocketTransport({
    isTestnet: network.getCurrentNetwork() === "testnet",
    keepAlive: KEEP_ALIVE,
  });
  const connection = createHyperliquidConnectionStatus({
    socket: socket.socket,
    onlineSignal: options.onlineSignal,
  });
  const subscriptionClient = new SubscriptionClient({ transport: socket });
  // 连接态注入 transport：每条 channel 的新鲜度叠加连接态（ADR-0324 决定 1）。
  const transport = new HyperliquidTransport({
    connection,
    onQuotaExceeded: options.onQuotaExceeded,
  });
  return {
    realtime: {
      subscriptionClient,
      transport,
      rawBookSource: createHlRawBookSource({
        client: subscriptionClient,
        transport,
        socket: socket.socket,
        restartConnection: () => socket.socket.reconnect(),
      }),
    },
    connection,
    close: () => {
      connection.dispose();
      socket.close();
    },
  };
}
