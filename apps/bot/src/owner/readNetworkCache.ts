import type { ToolNetwork } from "@sigla/agent-tooling";

/** 读网络的缓存时长：委托切网络后 `hl__*` 读最多滞后这么久（读不动钱）。 */
export const READ_NETWORK_TTL_MS = 30_000;

/**
 * `hl__*` 读 tool 的网络在 DO 内短 TTL 缓存（SIG-47）：一个 Run 里连发的读 tool 不必每次都问一遍执行环境的 readiness；并发的同时只发
 * 一次。只缓存读到的值，不可达时的回落（部署网络）不缓存，下一次照常再问。
 */
export class ReadNetworkCache {
  private value: { readonly network: ToolNetwork; readonly at: number } | null = null;
  private inFlight: Promise<ToolNetwork | null> | null = null;
  private readonly load: () => Promise<ToolNetwork | null>;
  private readonly now: () => number;

  /** `load` 回 null = 读不到（调用方回落、不缓存）。 */
  constructor(load: () => Promise<ToolNetwork | null>, now: () => number = Date.now) {
    this.load = load;
    this.now = now;
  }

  async get(): Promise<ToolNetwork | null> {
    const cached = this.value;
    if (cached !== null && this.now() - cached.at < READ_NETWORK_TTL_MS) return cached.network;
    this.inFlight ??= this.load()
      .then((network) => {
        if (network !== null) this.value = { network, at: this.now() };
        return network;
      })
      .finally(() => {
        this.inFlight = null;
      });
    return this.inFlight;
  }
}
