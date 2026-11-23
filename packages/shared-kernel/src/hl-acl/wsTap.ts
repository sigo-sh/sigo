/**
 * WS 入站帧调试 tap（dev tooling，ADR-0008 单连接的唯一录制点）。
 *
 * HyperliquidTransport 的扇出 `emit` 是全仓唯一 WS 入站收口——所有 channel、所有帧
 * 都过这里。本 tap 在该点把每帧 `{ key, raw, t }` 推进**每 channel 各自**的有界 ring
 * buffer，供调试时按 channel 回放（数字不对 / 订单簿异常 / 账户推送缺失等）。
 *
 * 为什么 per-channel 而非单一全局 ring：高频 channel（如 `activeAssetCtx` ~百帧/秒）
 * 会瞬间挤掉低频帧（账户类 `userFills` / `clearinghouseState` 偶发推送）——而调账户
 * 推送缺失正是本工具用例之一。每 channel 独立容量保证低频 channel 的帧不被高频淹没。
 *
 * **默认关闭**：`record()` 关闭时仅一次布尔判断 → 生产零成本。开启 + 暴露给
 * `window.__hlTap` 由 apps/web 在 DEV 下装（kernel 不碰 window / vite env，保持
 * 框架无关）。env-agnostic：测试 / node 直接 `wsTap.enable()` 即可录。
 */
export interface WsFrame {
  /** channel key（= HyperliquidTransport.shared 的 key，如 `l2Book:ETH`）。 */
  readonly key: string;
  /** 原始 payload，未解码（解码留各 context 自理）。 */
  readonly raw: unknown;
  /** 接收时刻（epoch ms）。 */
  readonly t: number;
}

/** 每 channel 保留的最近帧数（高频 channel 不挤掉低频如账户推送）。 */
const PER_CHANNEL_CAP = 500;

class WsTap {
  private readonly byChannel = new Map<string, WsFrame[]>();
  private recording = false;

  /** 录制开关（置位走 enable/disable，对外只读）。 */
  get enabled(): boolean {
    return this.recording;
  }

  enable(): void {
    this.recording = true;
  }

  disable(): void {
    this.recording = false;
  }

  clear(): void {
    this.byChannel.clear();
  }

  /** 录一帧。热路径：关闭时单布尔判断；开启时入对应 channel 的 ring（满则丢最旧）。 */
  record(key: string, raw: unknown): void {
    if (!this.recording) return;
    let buf = this.byChannel.get(key);
    if (!buf) {
      buf = [];
      this.byChannel.set(key, buf);
    }
    buf.push({ key, raw, t: Date.now() });
    if (buf.length > PER_CHANNEL_CAP) buf.shift();
  }

  /**
   * 导出帧拷贝，按接收时刻升序（便于回放）。`keyFilter` 按 channel key 子串过滤。
   * 不影响继续录制。
   */
  dump(keyFilter?: string): ReadonlyArray<WsFrame> {
    const out: WsFrame[] = [];
    for (const [key, buf] of this.byChannel) {
      if (keyFilter && !key.includes(keyFilter)) continue;
      out.push(...buf);
    }
    return out.sort((a, b) => a.t - b.t);
  }

  /** 各 channel 当前缓存帧数（速查哪个 channel 在动 / 静默）。 */
  stats(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [key, buf] of this.byChannel) out[key] = buf.length;
    return out;
  }
}

/** 进程级单例（与 HyperliquidTransport 单连接对应）。 */
export const wsTap = new WsTap();
export type { WsTap };
