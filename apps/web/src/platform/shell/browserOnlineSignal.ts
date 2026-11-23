import type { OnlineSignal } from "@sigla/shared-kernel";

/**
 * 浏览器网络在线信号（window online / offline 事件），注入 kernel 的 HL 连接态（SIGLA-1086）。
 *
 * `navigator.onLine === false` 可信（确实离线），`true` 只代表有网卡连着——
 * 静默断线由 kernel 的 socket 事件 + keepAlive 兜底，这里只负责「即时知道离线」。
 */
export const browserOnlineSignal: OnlineSignal = {
  getSnapshot: () => navigator.onLine,
  subscribe: (listener) => {
    window.addEventListener("online", listener);
    window.addEventListener("offline", listener);
    return () => {
      window.removeEventListener("online", listener);
      window.removeEventListener("offline", listener);
    };
  },
};
