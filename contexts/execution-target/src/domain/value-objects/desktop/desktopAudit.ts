import type { DesktopNodeMirror, DesktopTelemetrySignal } from "./desktopNodeProtocol";

// 桌面节点的留痕与安全信号（规格 `docs/bot/desktop-node.md` §9，ADR-0271 §2 / §4 / §6 经 ADR-0274 §13、ADR-0277 §11 修订，
// SIGLA-2260）：
//
// - 所有者级 `AuditEvent` 6 个 stage（`bot_id` 为空，删 bot 保留、所有者硬删删除）：接入 / 移除 / 远程关开关由 DO 写；信任与
//   审批手机的「加」由镜像差异推出（本机权威，DO 只是转记）；事故由遥测推出。
// - `telemetry` 帧零内容：这里只按白名单取值，路径 / host / URL / 命令 / 节点名一概不进来；多余字段在帧解码时已丢弃。
//
// 本文件零运行时依赖（只依赖纯类型与常量），经 `.` 门进两壳、经 `/server` 门进 apps/bot。

/** 本票新增的 6 个所有者级 stage（bot `AUDIT_STAGES` 的子集，bot 侧有对拍测试）。 */
export const DESKTOP_AUDIT_STAGES = [
  "desktop_node_enrolled",
  "desktop_node_removed",
  "desktop_node_disabled",
  "desktop_trust_changed",
  "desktop_approver_changed",
  "desktop_security_incident",
] as const;
export type DesktopAuditStage = (typeof DESKTOP_AUDIT_STAGES)[number];

/** 事故类：全平台计数 > 0 即告警，计入「安全事件为 0」（ADR-0271 §4）。 */
export const DESKTOP_INCIDENT_SIGNALS = [
  "canary_breach",
  "debug_launch_rejected",
  "approval_signature_invalid",
  "safe_storage_tampered",
] as const;

/** 拦截类：防线按设计生效，只计数看趋势，不算事故。 */
export const DESKTOP_BLOCK_SIGNALS = [
  "blocked_finance_site",
  "blocked_protected_path",
  "confirm_input_rejected",
] as const;

/** 健康类：防线不可用 / 状态提示，只计数。 */
export const DESKTOP_HEALTH_SIGNALS = [
  "canary_unavailable",
  "helper_spawn_failed",
  "main_ax_granted",
] as const;

export function isDesktopIncidentSignal(code: string): boolean {
  return (DESKTOP_INCIDENT_SIGNALS as readonly string[]).includes(code);
}

/** 一条要落审计的事件（stage + 零内容 detail）。 */
export interface DesktopAuditEvent {
  readonly stage: DesktopAuditStage;
  readonly detail: Readonly<Record<string, unknown>>;
}

/** 信任从哪一端关：DO 只知道「远程下发过」与「本机自报」两种（更细的端在本机审计日志里）。 */
export type DesktopTrustOffSide = "remote" | "desktop";

/**
 * 镜像差异 → 审计事件（ADR-0271 §2：只写差异，接入时的初始状态不逐条写；收紧也写）。
 *
 * - `trusted` 变化 → `desktop_trust_changed`（`on` / `off`；关时记哪一端）；
 * - 新增审批手机 → `desktop_approver_changed { action: "added" }`；删除由 DO 在受理删除时自己写（§2），这里只补「漏掉的加」。
 *
 * `previous === null`（第一次上报镜像）一律不写：那是接入时的初始状态，已由 `desktop_node_enrolled` 记下。
 */
export function desktopMirrorAuditEvents(input: {
  readonly previous: DesktopNodeMirror | null;
  readonly next: DesktopNodeMirror;
  readonly nodeId: string;
  readonly name: string;
  /** 镜像到之前刚下发过远程关信任（记哪端关）。 */
  readonly trustOffByRemote?: boolean;
}): DesktopAuditEvent[] {
  const { previous, next, nodeId, name } = input;
  if (previous === null) return [];
  const events: DesktopAuditEvent[] = [];
  if (previous.trusted !== next.trusted)
    events.push({
      stage: "desktop_trust_changed",
      detail: {
        nodeId,
        name,
        on: next.trusted,
        source: "node_reported",
        ...(next.trusted || input.trustOffByRemote !== true
          ? {}
          : { by: "remote" satisfies DesktopTrustOffSide }),
      },
    });
  const known = new Set(previous.approvers.map((approver) => approver.approverId));
  for (const approver of next.approvers) {
    if (known.has(approver.approverId)) continue;
    events.push({
      stage: "desktop_approver_changed",
      detail: {
        nodeId,
        name,
        action: "added",
        approverId: approver.approverId,
        deviceName: approver.deviceName,
        source: "node_reported",
      },
    });
  }
  return events;
}

/** 遥测事故 → `desktop_security_incident`（其余类别只进指标与日志，不落审计）。 */
export function desktopTelemetryAuditEvents(input: {
  readonly nodeId: string;
  readonly appVersion: string;
  readonly signals: readonly DesktopTelemetrySignal[];
}): DesktopAuditEvent[] {
  return input.signals.flatMap((signal) =>
    signal.category === "incident"
      ? [
          {
            stage: "desktop_security_incident" as const,
            detail: {
              nodeId: input.nodeId,
              code: signal.code,
              appVersion: input.appVersion,
              source: "node_reported",
              ...(signal.reason === undefined ? {} : { reason: signal.reason }),
              ...(signal.capability === undefined ? {} : { capability: signal.capability }),
              ...(signal.toolCallId === undefined ? {} : { toolCallId: signal.toolCallId }),
            },
          },
        ]
      : [],
  );
}

/** 等上报的本地事故（`pending_incidents` 帧）：同样是事故，同样落审核。 */
export function desktopPendingIncidentAuditEvents(input: {
  readonly nodeId: string;
  readonly appVersion: string;
  readonly incidents: readonly { readonly code: string }[];
}): DesktopAuditEvent[] {
  return input.incidents
    .filter((incident) => isDesktopIncidentSignal(incident.code))
    .map((incident) => ({
      stage: "desktop_security_incident" as const,
      detail: {
        nodeId: input.nodeId,
        code: incident.code,
        appVersion: input.appVersion,
        source: "node_reported",
      },
    }));
}

/**
 * 一个遥测数据点（运营指标用，零内容）：只留白名单字段。路径 / host / URL / 命令 / 节点名不进这里，`nodeId` 也不进——
 * 指标按所有者聚合（AE 的 index 是 `user_id`），记到节点粒度没有产品问题但也没必要。
 */
export interface DesktopTelemetryMetricPoint {
  readonly category: DesktopTelemetrySignal["category"];
  readonly code: string;
  readonly reason: string;
  readonly capability: string;
  readonly errorCode: string;
  /** `allowed:phone` / `denied:desktop` …（确认结果与端分开统计，§9）。 */
  readonly confirmation: string;
  readonly count: number;
}

export function desktopTelemetryMetricsOf(frame: {
  readonly signals: readonly DesktopTelemetrySignal[];
}): DesktopTelemetryMetricPoint[] {
  return frame.signals.map((signal) => ({
    category: signal.category,
    code: signal.code,
    reason: signal.reason ?? "",
    capability: signal.capability ?? "",
    errorCode: signal.errorCode ?? "",
    confirmation:
      signal.confirmation === undefined
        ? ""
        : `${signal.confirmation.outcome}:${signal.confirmation.side}`,
    count: signal.count ?? 1,
  }));
}

/**
 * 电脑详情里「最近活动」的一行（规格 §10.1）：只含本票的 6 个 stage，字段按 stage 取（其余留空）。
 * 内容与审计 `detail` 同源，不含路径 / URL / 命令 / 输出。
 */
export interface DesktopNodeActivityView {
  readonly stage: DesktopAuditStage;
  readonly at: string;
  /** `desktop_trust_changed`：true = 已打开信任。 */
  readonly on: boolean | null;
  /** `desktop_trust_changed`：关信任的那一端（`remote` / `desktop`）。 */
  readonly by: string | null;
  /** `desktop_node_removed`：`owner` / `session_ended`。 */
  readonly reason: string | null;
  /** `desktop_approver_changed`：`added` / `removed`。 */
  readonly action: string | null;
  /** `desktop_approver_changed`：审批手机名。 */
  readonly deviceName: string | null;
  /** `desktop_security_incident`：信号码。 */
  readonly code: string | null;
}

/** 审计行（`stage` + `detail` + `at`）→ 活动视图；不认识的 stage 丢弃。 */
export function desktopActivityOf(
  events: readonly {
    readonly stage: string;
    readonly detail: Readonly<Record<string, unknown>>;
    readonly at: string;
  }[],
): DesktopNodeActivityView[] {
  const stages = new Set<string>(DESKTOP_AUDIT_STAGES);
  return events.flatMap((event) =>
    stages.has(event.stage) ? [activityOf(event.stage as DesktopAuditStage, event)] : [],
  );
}

function activityOf(
  stage: DesktopAuditStage,
  event: { readonly detail: Readonly<Record<string, unknown>>; readonly at: string },
): DesktopNodeActivityView {
  const text = (value: unknown) => (typeof value === "string" ? value : null);
  const flag = (value: unknown) => (typeof value === "boolean" ? value : null);
  return {
    stage,
    at: event.at,
    on: flag(event.detail["on"]),
    by: text(event.detail["by"]),
    reason: text(event.detail["reason"]),
    action: text(event.detail["action"]),
    deviceName: text(event.detail["deviceName"]),
    code: text(event.detail["code"]),
  };
}
