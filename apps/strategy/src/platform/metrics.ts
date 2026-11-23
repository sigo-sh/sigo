// 运营指标（SIGLA-1886，spec §9）：Analytics Engine，Cloudflare 自带，不接外部厂商。两个去处：
// - strategy 自己的 dataset（`STRATEGY_METRICS` → `sigla_strategy_<env>`）：下表五类事件，每小时的告警检查按它查；
// - Bot 同环境的 dataset（`BOT_METRICS` → `sigla_bot_<env>`）：每个打到 HL 的请求一条 `hl_request`，列位照抄 Bot
//   `apps/bot/src/platform/metrics.ts`。Bot 的红线 cron 按出口 colo × 分钟求和，两边自动合并判定（ADR-0231 §3），Bot 代码不动；
//   **Bot 改列位要同步改这里**（ADR-0231 代价 2）。
//
// 🔒 隐私：index1 = 所有者 user_id（采集事件为固定值 `collector`）；不含脚本内容、策略名、参数、报错原文与地址（spec §9）。
//
// 字段定稿（blob1 恒为事件名；SQL 聚合一律按 Analytics SQL 方言自动还原采样）：
//
// | 事件 | blob2 | blob3 | blob4 | double1 | double2 | double3 | double4 | double5 | double6 |
// | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- |
// | evaluation（模拟部署逐根推进一次） | outcome | | | duration_ms | | | | | |
// | sandbox_trace（Dynamic Worker 一次调用的 tail） | tier | outcome（tail 原样） | method | cpu_ms | wall_ms | | | | |
// | sandbox_worker（所有者当天第一次用到某个沙箱包） | tier | | | 1 | | | | | |
// | backtest（排进队的一次回测） | status | | | duration_ms | reused（1 / 0） | | | | |
// | collection（采集 DO 跑完一轮任务） | | | | processed | hl_weight | lagging_coins | max_lag_bars | gaps | lag_ms |
//
// - evaluation / backtest 的 duration_ms 是调用方（所有者 DO）量的 RPC 墙钟，含 Dynamic Worker 冷启动与回测读归档（spike 线上
//   loader 侧 RPC p50 17 ms，SIGLA-1865 FINDINGS §6）；纯计算时间看 sandbox_trace 的 cpu_ms / wall_ms。
// - collection 的 lag_ms = 现在离最旧那个在采币收录到的最后一根收盘多久（健康时只差刚收盘、还没收的那一根）。
// - evaluation 的 outcome：`ok` / `script_error`（这根求值出错作废）/ `cpu_limit_exceeded` / `memory_limit_exceeded`（被沙箱掐掉）
//   / `platform_error`（沙箱本身失败）。告警的失败率 = 非 `ok` 的占比。
// - sandbox_trace 的 CPU 只是抽样：tail 不保证投回、也可能晚到（SIGLA-1865 FINDINGS §6），本地 cpu / wall 恒为 0。
// - sandbox_worker 按天求和 = 当天不同 Dynamic Worker 数（计费单位）：沙箱包 id 只含本所有者的版本，各所有者 DO 按天去重即可。

import type { SandboxTier } from "../sandbox/workerCode";

/** Analytics Engine 写入端口（`AnalyticsEngineDataset` 的子集，测试可替身）。 */
export interface MetricsSink {
  writeDataPoint(point: { indexes: string[]; blobs: string[]; doubles: number[] }): void;
}

export type EvaluationOutcome =
  "ok" | "script_error" | "cpu_limit_exceeded" | "memory_limit_exceeded" | "platform_error";

/** 一个所有者（或采集 DO）的指标写入器。写入失败一律吞掉——指标不能把业务打挂。 */
export class StrategyMetrics {
  private readonly sink: MetricsSink | undefined;
  private readonly index: string;

  constructor(sink: MetricsSink | undefined, index: string) {
    this.sink = sink;
    this.index = index;
  }

  evaluation(metric: { readonly outcome: EvaluationOutcome; readonly durationMs: number }): void {
    this.write(["evaluation", metric.outcome], [metric.durationMs]);
  }

  sandboxTrace(metric: {
    readonly tier: SandboxTier;
    readonly outcome: string;
    readonly method: string;
    readonly cpuMs: number;
    readonly wallMs: number;
  }): void {
    this.write(
      ["sandbox_trace", metric.tier, metric.outcome, metric.method],
      [metric.cpuMs, metric.wallMs],
    );
  }

  sandboxWorker(metric: { readonly tier: SandboxTier }): void {
    this.write(["sandbox_worker", metric.tier], [1]);
  }

  backtest(metric: {
    readonly status: string;
    readonly reused: boolean;
    readonly durationMs: number;
  }): void {
    this.write(["backtest", metric.status], [metric.durationMs, metric.reused ? 1 : 0]);
  }

  collection(metric: {
    readonly processed: number;
    readonly hlWeight: number;
    readonly laggingCoins: number;
    readonly maxLagBars: number;
    readonly gaps: number;
    readonly lagMs: number;
    /** 本次 alarm 从进入到收尾的耗时：拆分触发线看它的 p95（ADR-0330 §6，> 10 秒）。 */
    readonly alarmMs: number;
    /** 盘中检查在盯的区间数（到期未收盘的监视）：> 5000 即触发拆分。 */
    readonly watchCount: number;
    /** 有活跃部署的所有者数。 */
    readonly deployedOwners: number;
  }): void {
    this.write(
      ["collection"],
      [
        metric.processed,
        metric.hlWeight,
        metric.laggingCoins,
        metric.maxLagBars,
        metric.gaps,
        metric.lagMs,
        metric.alarmMs,
        metric.watchCount,
        metric.deployedOwners,
      ],
    );
  }

  private write(blobs: readonly string[], doubles: readonly number[]): void {
    try {
      this.sink?.writeDataPoint({
        indexes: [this.index],
        blobs: [...blobs],
        doubles: [...doubles],
      });
    } catch {
      // AE 写入是尽力而为；连运营日志都不记，免得一次平台抖动刷满日志。
    }
  }
}

/** 打到 HL 的一个请求（同 Bot 的 `HlUpstreamRequest`）。 */
export interface HlUpstreamRequest {
  /** info `type`（如 `candleSnapshot`）；不含请求体里的币种 / 区间。 */
  readonly endpoint: string;
  readonly weight: number;
  /** HTTP 状态；200 = 成功，0 = 没拿到响应（网络 / 超时 / 解码失败）。 */
  readonly status: number;
}

/** 往 Bot dataset 写的 `hl_request`：列位照抄 Bot `metrics.ts`，index 固定 `strategy`（Bot 用的是 user id）。 */
export function botHlRequestPoint(colo: string, request: HlUpstreamRequest) {
  return {
    indexes: ["strategy"],
    blobs: ["hl_request", request.endpoint, colo],
    doubles: [request.weight, request.status, request.status === 429 ? 1 : 0],
  };
}

/** 写一条 `hl_request` 到 Bot 的 dataset（尽力而为）。 */
export function recordBotHlRequest(
  sink: MetricsSink | undefined,
  colo: string,
  request: HlUpstreamRequest,
): void {
  try {
    sink?.writeDataPoint(botHlRequestPoint(colo, request));
  } catch {
    // 同上：尽力而为。
  }
}

/** DO 内取不到 `request.cf`：出口 colo 由 `1.1.1.1/cdn-cgi/trace` 回报（同 Bot，SIGLA-1665 实测反映 DO 真实落点）。 */
const COLO_TRACE_URL = "https://1.1.1.1/cdn-cgi/trace";
/** 探测失败后多久再试（期间记 `unknown`）。 */
const COLO_RETRY_MS = 10 * 60_000;

/**
 * DO 的出口 colo：HL 看到的就是这个 colo 的出口 IP 池，红线按它分组。口径与 Bot 的 `EgressColo` 相同（Bot 那份在 apps/bot，
 * 不跨 app import）：每个实例探一次、缓存在内存，拿到之前记 `unknown`。
 */
export class EgressColo {
  private value = "unknown";
  private inFlight: Promise<void> | undefined;
  private retryAt = 0;
  private readonly fetcher: typeof fetch;

  // 缺省包一层箭头：workerd 的全局 fetch 存成字段再调会丢 `this`（Illegal invocation）。
  constructor(fetcher: typeof fetch = (input, init) => fetch(input, init)) {
    this.fetcher = fetcher;
  }

  /** 当前已知的 colo（同步，指标写入用）；未知时顺手触发一次探测。 */
  current(): string {
    if (this.value === "unknown") void this.probe();
    return this.value;
  }

  probe(): Promise<void> {
    if (this.value !== "unknown" || Date.now() < this.retryAt) return Promise.resolve();
    // 经 Promise.resolve().then 调：fetch 同步抛错也落进 catch，探测永不让调用方失败。
    this.inFlight ??= Promise.resolve()
      .then(() => this.fetcher(COLO_TRACE_URL))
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
