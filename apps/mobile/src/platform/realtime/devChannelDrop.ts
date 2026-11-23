// dev-only 断流入口（SIG-70；SIG-67 评论提的「mobile 没有只停单 channel 的工具」）。
//
// 给 RN 的 `WebSocket` 套一层：入站 `message` 帧按 HL `channel` 过滤丢弃，其余 channel 与连接本身不受影响，
// 用来在设备上复现「某一路推送静默、别的 channel 帧续不了它的命」（ADR-0324）。
// 控制面 = `sigla-testnet://dev/hl-drop?channels=allMids,clearinghouseState&offline=1`（channels 空 = 清除；offline=1 强制离线），见 `app/dev/hl-drop.tsx`。
// 只在 `__DEV__` 安装，release 包恒不生效；须早于 `createHyperliquidRealtime` 构造第一条 socket。
const dropped = new Set<string>();
let installed = false;

export function setDroppedChannels(channels: ReadonlyArray<string>): void {
  dropped.clear();
  for (const channel of channels) if (channel !== "") dropped.add(channel);
}

// 强制离线：叠在 `mobileOnlineSignal` 上（走真实 onlineSignal → kernel offline → lost 链路），
// 模拟器的飞行模式只改状态栏、不真断网，设备上验 lost / 横条靠它。仅 `__DEV__` 生效。
let forcedOffline = false;
const offlineListeners = new Set<() => void>();

export function setDevForcedOffline(value: boolean): void {
  if (!__DEV__ || forcedOffline === value) return;
  forcedOffline = value;
  for (const listener of offlineListeners) listener();
}

export function isDevForcedOffline(): boolean {
  return __DEV__ && forcedOffline;
}

export function subscribeDevForcedOffline(listener: () => void): () => void {
  offlineListeners.add(listener);
  return () => offlineListeners.delete(listener);
}

export function getDroppedChannels(): ReadonlyArray<string> {
  return [...dropped];
}

const CHANNEL_PATTERN = /"channel"\s*:\s*"([^"]+)"/;

function shouldDrop(data: unknown): boolean {
  if (dropped.size === 0 || typeof data !== "string") return false;
  const channel = CHANNEL_PATTERN.exec(data.slice(0, 128))?.[1];
  return channel !== undefined && dropped.has(channel);
}

export function installDevChannelDrop(): void {
  if (!__DEV__ || installed) return;
  installed = true;
  const Base = globalThis.WebSocket;
  class ChannelDropWebSocket extends Base {
    override dispatchEvent(event: Event): boolean {
      if (event.type === "message" && shouldDrop((event as MessageEvent).data)) return false;
      return super.dispatchEvent(event);
    }
  }
  globalThis.WebSocket = ChannelDropWebSocket;
}
