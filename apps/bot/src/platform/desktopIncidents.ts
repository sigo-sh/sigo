import { desktopIncidentQuery } from "@sigla/bot/server";

import { postFeishuText, type AnalyticsSqlPort, type FeishuWebhook } from "./redline";

// 桌面节点事故告警（SIGLA-2260，规格 §9「事故类全平台计数 > 0 告警」，ADR-0271 §4 / §6）：
// 每 5 分钟查 AE 的 `desktop_telemetry`（blob2 = 信号类别、blob3 = 信号码、double1 = 计数）里 `incident` 类别最近 15 分钟的计数，
// 任一码 > 0 即投飞书。阈值是 1，不是比例——「安全事件为 0」是产品承诺。
//
// 去重：同一信号码 24 h 内只告警一次（KV `desktopIncidents` 记已告警的码与时刻），避免同一台电脑连续重试刷满运营群；跨天第一次
// 再响一次，提醒「今天发生过」。指标本身零内容（无路径 / host / URL / 命令 / 节点名），告警正文也就只有码与计数。

/** 告警去重状态（KV `desktopIncidents`）。 */
export interface DesktopIncidentState {
  readonly v: 1;
  /** 信号码 → 已告警时刻（ISO）。 */
  readonly alerted: Readonly<Record<string, string>>;
  readonly checkedAt: string;
}

export const DESKTOP_INCIDENT_ALERT_KV = "desktopIncidents";
/** 同一信号码的重复告警间隔。 */
export const DESKTOP_INCIDENT_ALERT_DEDUPE_MS = 24 * 60 * 60_000;
/** 去重记录保留期（过了就丢，状态不会无限长）。 */
const DESKTOP_INCIDENT_STATE_RETENTION_MS = 7 * 24 * 60 * 60_000;

export function desktopIncidentAlertText(
  env: string,
  incidents: readonly { readonly code: string; readonly count: number }[],
): string {
  return [
    `[Sigla Bot ${env}] 桌面节点安全事故（计数 > 0）`,
    ...incidents.map((incident) => `· ${incident.code}：过去 15 分钟 ${incident.count} 次`),
    "处置：按 ADR-0271 §5 看该电脑的本机审计日志与遥测分布；需要止损用 KV BOT_CONFIG.desktop.disabledCapabilities / minAppVersion。",
  ].join("\n");
}

export interface DesktopIncidentCheckDeps {
  readonly sql: AnalyticsSqlPort;
  readonly dataset: string;
  readonly kv: KVNamespace;
  /** 未配置（secret 没录）= 只记日志，不投递。 */
  readonly webhook: FeishuWebhook | undefined;
  readonly env: string;
  readonly now: () => Date;
  readonly fetcher?: typeof fetch;
}

export interface DesktopIncidentCheckOutcome {
  /** 这一次查到的、计数 > 0 的事故（不论是否已告警过）。 */
  readonly incidents: readonly { readonly code: string; readonly count: number }[];
  /** 这一次投出了新事故的告警。 */
  readonly alerted: boolean;
}

function countOf(value: unknown): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function parseState(raw: unknown): DesktopIncidentState | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (record["v"] !== 1 || typeof record["alerted"] !== "object" || record["alerted"] === null)
    return null;
  const alerted: Record<string, string> = {};
  for (const [code, at] of Object.entries(record["alerted"] as Record<string, unknown>))
    if (typeof at === "string") alerted[code] = at;
  return {
    v: 1,
    alerted,
    checkedAt: typeof record["checkedAt"] === "string" ? record["checkedAt"] : "",
  };
}

/**
 * 查 → 挑出「没在去重窗口里告警过」的码 → 投飞书 → 整键写 KV。查询失败直接抛（不碰 KV，保留上一次状态）；
 * 投递失败不抛：这次不记已告警，下一拍重投。
 */
export async function runDesktopIncidentCheck(
  deps: DesktopIncidentCheckDeps,
): Promise<DesktopIncidentCheckOutcome> {
  const result = await deps.sql.query<{ code: unknown; count: unknown }>({
    query: desktopIncidentQuery(deps.dataset),
  });
  const incidents = result.data.flatMap((row) => {
    const count = countOf(row.count);
    return typeof row.code === "string" && row.code !== "" && count > 0
      ? [{ code: row.code, count }]
      : [];
  });
  const now = deps.now();
  const previous = parseState(await deps.kv.get(DESKTOP_INCIDENT_ALERT_KV, "json"));
  const cutoff = now.getTime() - DESKTOP_INCIDENT_ALERT_DEDUPE_MS;
  const fresh = incidents.filter((incident) => {
    const at = previous?.alerted[incident.code];
    return at === undefined || Date.parse(at) < cutoff;
  });
  let alerted = false;
  if (fresh.length > 0 && deps.webhook !== undefined) {
    try {
      await postFeishuText(
        deps.webhook,
        desktopIncidentAlertText(deps.env, fresh),
        deps.fetcher ?? fetch,
      );
      alerted = true;
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "desktop_incident_alert_failed",
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
    }
  }
  const retentionCutoff = now.getTime() - DESKTOP_INCIDENT_STATE_RETENTION_MS;
  const kept: Record<string, string> = {};
  for (const [code, at] of Object.entries(previous?.alerted ?? {}))
    if (Date.parse(at) >= retentionCutoff) kept[code] = at;
  // 没配 webhook = 不投递，也算「已告警」，免得每 5 分钟重复判定重新投递。
  if (alerted || deps.webhook === undefined)
    for (const incident of fresh) kept[incident.code] = now.toISOString();
  const state: DesktopIncidentState = {
    v: 1,
    alerted: kept,
    checkedAt: now.toISOString(),
  };
  await deps.kv.put(DESKTOP_INCIDENT_ALERT_KV, JSON.stringify(state));
  return { incidents, alerted };
}
