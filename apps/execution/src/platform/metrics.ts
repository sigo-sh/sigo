// HL 请求计量（SIG-88）：每个打到 HL 的请求往 Bot 同环境的 dataset（`BOT_METRICS` → `sigla_bot_<env>`）写一条 `hl_request`，列位照抄
// Bot `apps/bot/src/platform/metrics.ts`（index = 所有者 user_id）。Bot 的红线 cron 按出口 colo × 分钟求和，执行环境的写与 bot 的读自动
// 合并判定（ADR-0231 §3）。**Bot 改列位要同步改这里**（同 apps/strategy）。🔒 不含地址 / 币种 / 意图内容。

/** Analytics Engine 写入端口（`AnalyticsEngineDataset` 的子集，测试可替身）。 */
export interface MetricsSink {
  writeDataPoint(point: { indexes: string[]; blobs: string[]; doubles: number[] }): void;
}

/** 一次真打到 HL 上游的请求（`/info` 或 `/exchange`）。 */
export interface HlUpstreamRequest {
  readonly endpoint: string;
  readonly weight: number;
  /** HTTP 状态；200 = 成功，0 = 没拿到响应。 */
  readonly status: number;
}

/** 一次调用（一次写意图 / 一次批准执行）里的 HL 计量：每条请求写一条 `hl_request`。写入失败一律吞掉。 */
export class HlRequestMeter {
  private readonly sink: MetricsSink | undefined;
  private readonly userId: string;
  private readonly colo: string;

  constructor(sink: MetricsSink | undefined, userId: string, colo: string) {
    this.sink = sink;
    this.userId = userId;
    this.colo = colo;
  }

  record(request: HlUpstreamRequest): void {
    try {
      this.sink?.writeDataPoint({
        indexes: [this.userId],
        blobs: ["hl_request", request.endpoint, this.colo],
        doubles: [request.weight, request.status, request.status === 429 ? 1 : 0],
      });
    } catch {
      // AE 写入是尽力而为
    }
  }
}

/** DO 内取不到 `request.cf`：出口 colo 由 `1.1.1.1/cdn-cgi/trace` 回报（口径同 Bot 的 `EgressColo`）。 */
const COLO_TRACE_URL = "https://1.1.1.1/cdn-cgi/trace";
const COLO_RETRY_MS = 10 * 60_000;

/** 所有者 DO 的出口 colo：HL 看到的是这个 colo 的出口 IP 池，红线按它分组。每个实例探一次、缓存在内存；拿到之前记 `unknown`。 */
export class EgressColo {
  private value = "unknown";
  private inFlight: Promise<void> | undefined;
  private retryAt = 0;

  current(): string {
    return this.value;
  }

  probe(): Promise<void> {
    if (this.value !== "unknown" || Date.now() < this.retryAt) return Promise.resolve();
    this.inFlight ??= Promise.resolve()
      .then(() => fetch(COLO_TRACE_URL))
      .then(async (response) => {
        const colo = response.ok
          ? /^colo=([A-Z]{3})$/m.exec(await response.text())?.[1]
          : undefined;
        if (colo === undefined) this.retryAt = Date.now() + COLO_RETRY_MS;
        else this.value = colo;
      })
      .catch(() => {
        this.retryAt = Date.now() + COLO_RETRY_MS;
      })
      .finally(() => {
        this.inFlight = undefined;
      });
    return this.inFlight;
  }
}
