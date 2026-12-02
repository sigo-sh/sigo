import type { OpenRelaySocket } from "@sigo/relay/client";

// 经中继的流量读数（SIGO-294：JSON 观察流切到二进制记录前后同法对比）：只在开发构建里计数并打日志，
// 发布包不计数。按隧道的首个请求路径分账，另记全部隧道的合计（接管、输入各开隧道的开销也算进去）。

export interface RelayTraffic {
  /** 收到的 WebSocket 字节（密文，含握手与心跳）。 */
  down: number;
  /** 发出的 WebSocket 字节。 */
  up: number;
  /** 开过的隧道数。 */
  tunnels: number;
}

const totals: RelayTraffic = { down: 0, up: 0, tunnels: 0 };
const byPath = new Map<string, RelayTraffic>();

function size(data: unknown) {
  if (typeof data === "string") return data.length;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  return 0;
}

/** 给某个路径的隧道套上计数；非开发构建原样返回。同一路径再开时从零记（读数对应最近一条隧道）。 */
export function countRelayTraffic(path: string, open: OpenRelaySocket): OpenRelaySocket {
  if (!__DEV__) return open;
  return (url, protocols) => {
    const socket = open(url, protocols);
    const traffic: RelayTraffic = { down: 0, up: 0, tunnels: 1 };
    byPath.set(path, traffic);
    totals.tunnels += 1;
    socket.addEventListener("message", ({ data }: MessageEvent) => {
      const bytes = size(data);
      traffic.down += bytes;
      totals.down += bytes;
    });
    const send = socket.send.bind(socket);
    socket.send = (data) => {
      const bytes = size(data);
      traffic.up += bytes;
      totals.up += bytes;
      send(data);
    };
    return socket;
  };
}

/** 开发构建里打一行读数：`[sigo-metrics] <事件> {…}`，验收从 Metro / 设备日志里取。 */
export function logRelayMetric(event: string, path: string, detail: Record<string, number> = {}) {
  if (!__DEV__) return;
  const tunnel = byPath.get(path);
  console.log(
    `[sigo-metrics] ${event} ${JSON.stringify({
      ...detail,
      path,
      tunnelDown: tunnel?.down ?? 0,
      tunnelUp: tunnel?.up ?? 0,
      totalDown: totals.down,
      totalUp: totals.up,
      tunnels: totals.tunnels,
    })}`,
  );
}
