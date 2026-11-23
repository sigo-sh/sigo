import {
  evaluateHlRedlines,
  redlineQueries,
  type ColoRateLimitSample,
  type ColoWeightSample,
  type HlRedlineBreach,
  type HlRedlineConfig,
} from "@sigla/bot/server";

// HL 红线 cron（SIGLA-1619 / SIGLA-1665）：每小时查 Analytics Engine 的 `hl_request` 指标，按 colo 算过去 1 h 峰值分钟权重与
// 当日 429 率，越线就 POST 飞书 webhook。判定在 `@sigla/bot/server`（evaluateHlRedlines），这里只做查询与投递。

/** Analytics SQL binding 的最小端口（`env.ANALYTICS_SQL`，wrangler `analytics` 键；测试可替身）。 */
export interface AnalyticsSqlPort {
  query<T extends Record<string, unknown>>(request: {
    readonly query: string;
    readonly params?: Readonly<Record<string, string | number | boolean | null>>;
  }): Promise<{ readonly data: readonly T[] }>;
}

function finite(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : 0;
}

/** 每 colo 过去 1 h 内的峰值分钟权重。 */
export function peakWeights(
  rows: readonly { colo?: unknown; weight?: unknown }[],
): ColoWeightSample[] {
  const peaks = new Map<string, number>();
  for (const row of rows) {
    const colo = typeof row.colo === "string" && row.colo !== "" ? row.colo : "unknown";
    peaks.set(colo, Math.max(peaks.get(colo) ?? 0, finite(row.weight)));
  }
  return [...peaks].map(([colo, peakWeightPerMin]) => ({ colo, peakWeightPerMin }));
}

export function rateLimitSamples(
  rows: readonly { colo?: unknown; requests?: unknown; rate_limited?: unknown }[],
): ColoRateLimitSample[] {
  return rows.map((row) => ({
    colo: typeof row.colo === "string" && row.colo !== "" ? row.colo : "unknown",
    requests: finite(row.requests),
    rateLimited: finite(row.rate_limited),
  }));
}

/** 飞书告警正文：只有 colo 与计数（指标里本来也没有用户信息）。 */
export function redlineAlertText(env: string, breaches: readonly HlRedlineBreach[]): string {
  const lines = breaches.map((breach) =>
    breach.kind === "weight"
      ? `· ${breach.colo} 权重：过去 1 h 峰值 ${Math.round(breach.peakWeightPerMin)}/min > 红线 ${Math.round(breach.limitPerMin)}/min（预算 ${breach.budgetPerMin}/min）`
      : `· ${breach.colo} 429 率：今日 ${breach.rateLimited}/${breach.requests} > ${breach.limitRatio * 100}%`,
  );
  return [
    `[Sigla Bot ${env}] HL 红线触发（${breaches.length} 条）`,
    ...lines,
    "处置：按 SIGLA-1619 约定评估提前上 FeedHub；阈值在 KV BOT_CONFIG.hlRedline。",
  ].join("\n");
}

export interface FeishuWebhook {
  readonly url: string;
  /** 自定义机器人开了「签名校验」才有。 */
  readonly secret?: string | undefined;
}

async function feishuSign(timestamp: string, secret: string): Promise<string> {
  // 飞书签名：以 `timestamp + "\n" + secret` 为 HMAC-SHA256 的 key、对空串签名，再 base64。
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`${timestamp}\n${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new Uint8Array());
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

/** POST 飞书自定义机器人 webhook（文本消息）。飞书业务错误也回 HTTP 200，要看 body 的 `code`。 */
export async function postFeishuText(
  webhook: FeishuWebhook,
  text: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = {
    ...(webhook.secret ? { timestamp, sign: await feishuSign(timestamp, webhook.secret) } : {}),
    msg_type: "text",
    content: { text },
  };
  const response = await fetcher(webhook.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = (await response.json().catch(() => null)) as { code?: unknown } | null;
  if (!response.ok || result?.code !== 0) {
    throw new Error(
      `feishu webhook rejected (http ${response.status}, code ${String(result?.code)})`,
    );
  }
}

export interface RedlineCheckDeps {
  readonly sql: AnalyticsSqlPort;
  readonly dataset: string;
  readonly config: HlRedlineConfig;
  /** 未配置（secret 没录）= 只记日志不投递。 */
  readonly webhook: FeishuWebhook | undefined;
  /** 告警标题里的部署环境（testnet / mainnet）。 */
  readonly env: string;
  readonly fetcher?: typeof fetch;
}

export type RedlineCheckOutcome =
  | { readonly kind: "clear" }
  | {
      readonly kind: "breached";
      readonly breaches: readonly HlRedlineBreach[];
      readonly alerted: boolean;
    };

/** 查两条 SQL → 判红线 → 越线则投飞书。查询失败直接抛（cron 记 `hl_redline_check_failed`）。 */
export async function runRedlineCheck(deps: RedlineCheckDeps): Promise<RedlineCheckOutcome> {
  const queries = redlineQueries(deps.dataset);
  const [weights, rates] = await Promise.all([
    deps.sql.query<{ colo: string; minute: string; weight: number }>({
      query: queries.weightPerMinute,
    }),
    deps.sql.query<{ colo: string; requests: number; rate_limited: number }>({
      query: queries.rateLimitedToday,
    }),
  ]);
  const breaches = evaluateHlRedlines(
    peakWeights(weights.data),
    rateLimitSamples(rates.data),
    deps.config,
  );
  if (breaches.length === 0) return { kind: "clear" };
  if (deps.webhook === undefined) return { kind: "breached", breaches, alerted: false };
  await postFeishuText(deps.webhook, redlineAlertText(deps.env, breaches), deps.fetcher);
  return { kind: "breached", breaches, alerted: true };
}
