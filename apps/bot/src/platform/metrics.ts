import type {
  ModelSlot,
  RunFailureReason,
  RunSource,
  RunStatus,
  WebToolName,
} from "@sigla/agent-tooling";
import type {
  ArchiveCutRejection,
  ArchiveFailureReason,
  CompactionCallOutcome,
} from "@sigla/bot/server";
import type { DesktopTelemetryMetricPoint } from "@sigla/execution-target/server";
import { costMicroUsd, type HostedPurpose } from "@sigla/model-access/server";

import type { HlUpstreamRequest } from "./hlInfo";

// 运营指标（SIGLA-1646 / SIGLA-1665 / SIGLA-1951 / SIGLA-2008）：Analytics Engine 八类数据点。Cloudflare 自带，不接外部厂商。
//
// 🔒 隐私：index1 = users 的 `user_id`（AE 按 index 采样，单个重度用户被采样不拖累别人）；**不含** master 地址、用户 / 模型
// 内容、URL、prompt、bot 名、币种、条件内容、key。provider 错误只以归一后的失败原因出现（`failure_reason`）。
//
// 字段定稿（blob1 恒为事件名；SQL 聚合一律带 `_sample_interval` 还原采样，见 README「运营指标」）：
//
// | 事件 | blob2 | blob3 | blob4 | blob5 | blob6 | double1 | double2 | double3 | double4 | double5 | double6 | double7 |
// | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- | -- |
// | run_finished | source | status | failure_reason（成功为空） | provider | model_slot | input_tokens（Run 累计） | output_tokens | cached_tokens | tool_calls | searches | duration_ms | max_call_input_tokens（单次调用最大输入，SIGLA-2006） |
// | check | outcome（hit / miss / failed） | colo | | | | latency_ms | interval_min | hits | failed | hl_weight | on_time（延迟 ≤ 1 个间隔 = 1） |
// | hl_request | endpoint（info type） | colo | | | | weight | status（0 = 无响应） | rate_limited（429 = 1） | | | |
// | search_call | provider（exa / tavily） | tool | | | | ok（1 / 0） | | | | | |
// | push_intent | kind（routine_hit / 通知键） | outcome | | | | blocked（冷却 / 配额拦 = 1） | | | | | |
// | hosted_spend | purpose（chat / routine / compaction） | | | | | cost_micro_usd（整数） | | | | | |
// | computer_spend | | | | | | cost_micro_usd（整数） | | | | | |
// | compaction | status（ok / rejected / model_error） | reason（拒绝原因 / 模型错误码，成功为空） | model_access（没发请求为空） | provider | | input_tokens | output_tokens | cached_tokens | cost_micro_usd（整数，估不出价 / 没发请求为 0） | duration_ms | | |
// | thread_archive | status（ok / rejected / failed） | reason（拒绝 / 失败原因码，成功为空） | | | | rows（搬走 / 要搬的行数，拒绝为 0） | | | | | | |
// | desktop_telemetry | category（incident / block / health / count） | code | reason | capability | error_code | confirmation（outcome:side） | count（缺省 1） | | | | | |
// | webhook_rate_limited | layer（address / owner） | | | | | count（恒 1） | | | | | | |
// | announcement_without_action | source | provider | model_slot | | | count（恒 1） | | | | | | |
//
// `compaction` 是压缩的花费埋点（ADR-0242 §8：压缩不算 Run，不进 `run_finished`），一次摘要请求一条，含 BYOK。
// `hosted_spend` / `computer_spend` 是平台软闸的原料（ADR-0239 §8 / ADR-0255 §8）：每次托管扣账 / 每次云电脑运行秒结算一条，金额以
// micro-USD 整数落 double（float64 整数加总无漂移），聚合 cron（`hostedCircuit.ts` / `computerCircuit.ts`）按 UTC 日 SUM 后转回美元
// 十进制串比各自的预算。

/** Analytics Engine 写入端口（`AnalyticsEngineDataset` 的子集，测试可替身）。 */
export interface MetricsSink {
  writeDataPoint(point: { indexes: string[]; blobs: string[]; doubles: number[] }): void;
}

export interface RunFinishedMetric {
  readonly source: RunSource;
  readonly status: Exclude<RunStatus, "running">;
  readonly failureReason: RunFailureReason | null;
  readonly provider: string;
  readonly modelSlot: ModelSlot;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  /** 单次模型调用的最大输入 token（`inputTokens` 是 Run 累计，ADR-0242 §8）。 */
  readonly maxCallInputTokens: number;
  readonly toolCalls: number;
  readonly searches: number;
  readonly durationMs: number;
}

export type CheckMetricOutcome = "hit" | "miss" | "failed";

export interface CheckMetric {
  readonly outcome: CheckMetricOutcome;
  readonly intervalMin: number;
  /** 实际执行时刻 − 节拍应到时刻。 */
  readonly latencyMs: number;
  readonly hits: number;
  readonly failed: number;
  readonly hlWeight: number;
}

export interface ThreadArchiveMetric {
  readonly status: "ok" | "rejected" | "failed";
  /** 拒绝原因（切点不合法）或失败原因码；成功为 null。 */
  readonly reason:
    | ArchiveCutRejection
    | "nothing_to_cut"
    | "hot_path_truncated"
    | "run_in_progress"
    | ArchiveFailureReason
    | null;
  readonly rows: number;
}

export interface SearchCallMetric {
  readonly provider: string;
  readonly tool: WebToolName;
  readonly ok: boolean;
}

export interface PushIntentMetric {
  /** `routine_hit` 或所有者级通知键（`credential_invalid` / `owner_dormant` …）。 */
  readonly kind: string;
  /** `pushed` / `muted` / `cooldown` / `quota_exhausted` / `quota_exceeded` / `skipped` / `send_failed` / `failed` … */
  readonly outcome: string;
}

/** 被冷却 / 每日配额拦下（只落线程不推）的结局；`quota_exhausted` 本条也没推（改投收尾推送）。 */
const BLOCKED_PUSH_OUTCOMES: ReadonlySet<string> = new Set([
  "cooldown",
  "quota_exhausted",
  "quota_exceeded",
]);

const MS_PER_MIN = 60_000;

/**
 * 一个所有者 DO 的指标写入器：index 恒为该所有者的 `user_id`，colo 取 DO 自己的出口 colo（{@link EgressColo}）。
 * 写入失败一律吞掉——指标不能把业务打挂。
 */
export class BotMetrics {
  private readonly sink: MetricsSink | undefined;
  private readonly userId: () => string;
  private readonly colo: () => string;

  constructor(sink: MetricsSink | undefined, userId: () => string, colo: () => string) {
    this.sink = sink;
    this.userId = userId;
    this.colo = colo;
  }

  runFinished(metric: RunFinishedMetric): void {
    this.write(
      [
        "run_finished",
        metric.source,
        metric.status,
        metric.failureReason ?? "",
        metric.provider,
        metric.modelSlot,
      ],
      [
        metric.inputTokens,
        metric.outputTokens,
        metric.cachedTokens,
        metric.toolCalls,
        metric.searches,
        metric.durationMs,
        metric.maxCallInputTokens,
      ],
    );
  }

  check(metric: CheckMetric): void {
    const onTime = metric.latencyMs <= metric.intervalMin * MS_PER_MIN ? 1 : 0;
    this.write(
      ["check", metric.outcome, this.colo()],
      [metric.latencyMs, metric.intervalMin, metric.hits, metric.failed, metric.hlWeight, onTime],
    );
  }

  hlRequest(request: HlUpstreamRequest): void {
    this.write(
      ["hl_request", request.endpoint, this.colo()],
      [request.weight, request.status, request.status === 429 ? 1 : 0],
    );
  }

  searchCall(metric: SearchCallMetric): void {
    this.write(["search_call", metric.provider, metric.tool], [metric.ok ? 1 : 0]);
  }

  pushIntent(metric: PushIntentMetric): void {
    this.write(
      ["push_intent", metric.kind, metric.outcome],
      [BLOCKED_PUSH_OUTCOMES.has(metric.outcome) ? 1 : 0],
    );
  }

  /** 一次托管扣账（花费 > 0）。 */
  hostedSpend(spend: { readonly purpose: HostedPurpose; readonly costUsd: string }): void {
    // 写进 AE 的 float64 是 micro-USD 整数，到此为止不再参与算术（聚合在 AE 侧）
    this.write(["hosted_spend", spend.purpose], [Number(costMicroUsd(spend.costUsd))]);
  }

  /** 一次云电脑运行秒结算（花费 > 0，ADR-0255 §8：云电脑熔断的原料）。 */
  computerSpend(spend: { readonly costUsd: string }): void {
    // 写进 AE 的 float64 是 micro-USD 整数，到此为止不再参与算术（聚合在 AE 侧）
    this.write(["computer_spend"], [Number(costMicroUsd(spend.costUsd))]);
  }

  /** 一次压缩的摘要请求结束（含被拒没发的）。 */
  compaction(outcome: CompactionCallOutcome): void {
    const { call } = outcome;
    this.write(
      [
        "compaction",
        outcome.status,
        outcome.reason ?? "",
        call?.modelAccess ?? "",
        call?.provider ?? "",
      ],
      [
        call?.inputTokens ?? 0,
        call?.outputTokens ?? 0,
        call?.cachedTokens ?? 0,
        // 写进 AE 的 float64 是 micro-USD 整数，到此为止不再参与算术
        call?.costEstimateUsd == null ? 0 : Number(costMicroUsd(call.costEstimateUsd)),
        outcome.durationMs,
      ],
    );
  }

  /**
   * 一次冷归档搬家（SIGLA-2009，ADR-0242 不变量 6）：`failed` 是告警信号——切点每次都覆盖同一行时会一直失败，热尾只增不减。
   */
  threadArchive(outcome: ThreadArchiveMetric): void {
    this.write(["thread_archive", outcome.status, outcome.reason ?? ""], [outcome.rows]);
  }

  /**
   * 桌面节点遥测（SIGLA-2260，ADR-0271 §6）：零内容，只有信号类别 / 码 / reason / 能力 / 错误码 / 确认结果与端 / 计数。
   * 不带路径、host、URL、命令、节点名；`incident` 类别的一条计数 > 0 就是运营告警的依据。
   */
  desktopTelemetry(points: readonly DesktopTelemetryMetricPoint[]): void {
    for (const point of points)
      this.write(
        [
          "desktop_telemetry",
          point.category,
          point.code,
          point.reason,
          point.capability,
          point.errorCode,
          point.confirmation,
        ],
        [point.count],
      );
  }

  /**
   * hooks 入口突发层拒掉一次（SIGLA-2444，ADR-0305 §7）：Worker `ratelimits` 每地址 / 每所有者超限，请求不进 DO、不记来件，只留这条按
   * `user_id` 聚合的计数（用户不可见）。不带路径、令牌、IP。
   */
  webhookRateLimited(layer: "address" | "owner"): void {
    this.write(["webhook_rate_limited", layer], [1]);
  }

  /**
   * 成功收尾的 Run 以「宣布下一步」结尾、最后一步却没调 tool（SIGLA-1902）：每命中一次一条，比例的分母是同来源 / 服务商的
   * `run_finished`（status = succeeded）。不带回复内容。
   */
  announcementWithoutAction(metric: {
    readonly source: RunFinishedMetric["source"];
    readonly provider: string;
    readonly modelSlot: ModelSlot;
  }): void {
    this.write(
      ["announcement_without_action", metric.source, metric.provider, metric.modelSlot],
      [1],
    );
  }

  private write(blobs: readonly string[], doubles: readonly number[]): void {
    try {
      this.sink?.writeDataPoint({
        indexes: [this.userId()],
        blobs: [...blobs],
        doubles: [...doubles],
      });
    } catch {
      // AE 写入是尽力而为；连运营日志都不记，免得一次平台抖动刷满日志。
    }
  }
}

/** DO 内取不到 `request.cf`：出口 colo 由 `1.1.1.1/cdn-cgi/trace` 回报（SIGLA-1665 实测反映 DO 真实落点）。 */
const COLO_TRACE_URL = "https://1.1.1.1/cdn-cgi/trace";
/** 探测失败后多久再试（期间记 `unknown`）。 */
const COLO_RETRY_MS = 10 * MS_PER_MIN;

/**
 * 所有者 DO 的出口 colo：HL 看到的就是这个 colo 的出口 IP 池，红线按它分组（FINDINGS-S2）。DO 生命期内不迁移，故每个
 * 实例探一次、缓存在内存；拿到之前记 `unknown`。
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
    // 经 Promise.resolve().then 调：fetch 同步抛错也落进 catch——探测永不让调用方（检查节拍排下一拍之前）失败。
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
