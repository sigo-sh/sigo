// 云电脑待机与恢复的纯规则（ADR-0254 §3 §4 §6，规格 `docs/bot/computer.md` §2）：存下来的现场长什么样、什么时候该入待机、
// 唤醒走哪条路。执行在 application 的 `ComputerController`（经 `ComputerMachine` 端口），这里不碰机器、不读时钟。

import type { ComputerMeteringState } from "./computerMetering";

/** snapshot 的平台 TTL（Cloudflare Containers Limits：30 天）：超过即视为过期，走「干净镜像 + R2」。 */
export const COMPUTER_SNAPSHOT_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * 在用 Run 的兜底过期：Run 收尾时 `BotOwner` 会通知 `runEnded`；万一通知丢了（DO 驱逐 / RPC 失败），一个 Run 最后一次调用后
 * 这么久仍没结束也不再拦待机，免得机器永远不停、一直计费。
 */
export const COMPUTER_ACTIVE_RUN_STALE_MS = 30 * 60 * 1000;

/**
 * 续命节拍：运行中 alarm 至少每这么久跑一次，每跳重设容器的空闲存活时间。DO 没请求时平台约 1 分钟就停容器（SIGLA-2193 FINDINGS
 * §7），而 `setInactivityTimeout` 只在 DO 实例活着时有效、DO 被逐出就失效——起机时设一次撑不到 5 分钟后的待机保存（SIGLA-2199
 * staging 冒烟实测）；「alarm 每分钟续命 + 重设超时」是 SIGLA-2158 FINDINGS §4 验证过的做法（57 分钟零断档）。
 */
export const COMPUTER_KEEPALIVE_TICK_MS = 60_000;

/** 每跳重设的容器空闲存活时间：盖过一次漏掉的 alarm；alarm 停了容器最多再活这么久就自己停，费用有界。 */
export const COMPUTER_KEEPALIVE_MS = 3 * 60_000;

/** 冷启动超过这么久才让客户端出「启动中」（待机恢复 < 1 s 不闪，规格 §9.1）。 */
export const COMPUTER_STARTING_NOTICE_DELAY_MS = 2_000;

/** 工作区备份（R2，ADR-0254 §4）：`id` 用于删对象 / 对账；`record` 是适配器原样存取的可序列化记录。 */
export interface ComputerWorkspaceBackup {
  readonly id: string;
  readonly record: Readonly<Record<string, unknown>>;
}

/** 最新一份 snapshot（只留一份）：绑定写它时的镜像版本，镜像变了即失效。 */
export interface ComputerSnapshotRef {
  readonly id: string;
  readonly imageVersion: string;
  readonly savedAtMs: number;
}

/**
 * `BotComputer` 持久化的机器状态。无此状态 = 没有电脑（ADR-0254 §3）。
 * - `standby`：已保存现场并停了实例；false = 运行中（或被平台意外停了、还没发现）。
 * - `activeRuns`：调用过云电脑、还没收尾的 Run → 它最后一次调用的时间。
 * - `lastActivityAtMs`：最后一次调用结束的时间（入待机按它倒计时）。
 * - `metering`：计量游标（SIGLA-2201，ADR-0255 §2）；SIGLA-2201 之前存下的状态没有它，按「不在计费」读。
 */
export interface ComputerSavedState {
  readonly standby: boolean;
  readonly snapshot: ComputerSnapshotRef | null;
  readonly backup: ComputerWorkspaceBackup | null;
  readonly activeRuns: Readonly<Record<string, number>>;
  readonly lastActivityAtMs: number;
  readonly metering?: ComputerMeteringState;
}

export const EMPTY_COMPUTER_STATE: ComputerSavedState = {
  standby: false,
  snapshot: null,
  backup: null,
  activeRuns: {},
  lastActivityAtMs: 0,
};

/** 环境重建的原因（`environment.reason`，规格 §3.4）：前两个文件仍在（从 R2 备份恢复）；`reset` = 所有者重置，文件已清。 */
export const COMPUTER_REBUILD_REASONS = ["snapshot_expired", "image_changed", "reset"] as const;
export type ComputerRebuildReason = (typeof COMPUTER_REBUILD_REASONS)[number];

export interface ComputerEnvironment {
  readonly rebuilt: true;
  readonly reason: ComputerRebuildReason;
}

/**
 * 唤醒走哪条路（ADR-0254 §4）：
 * - `fresh`：从没保存过现场（首次起机，或首次运行中就被平台停了），干净镜像起机，不算重建；
 * - `snapshot`：snapshot 在 30 天内且镜像版本没变 → 从它恢复；
 * - `rebuild`：否则干净镜像 + R2 恢复 `/workspace`（有备份才恢复），结果带 `environment.rebuilt`。
 */
export type ComputerWakePlan =
  | { readonly kind: "fresh" }
  | { readonly kind: "snapshot"; readonly snapshotId: string }
  | {
      readonly kind: "rebuild";
      readonly reason: Exclude<ComputerRebuildReason, "reset">;
      readonly backup: ComputerWorkspaceBackup | null;
    };

export function computerWakePlanOf(
  state: ComputerSavedState | null,
  current: { readonly imageVersion: string; readonly nowMs: number },
): ComputerWakePlan {
  if (state === null || (state.snapshot === null && state.backup === null))
    return { kind: "fresh" };
  const { snapshot } = state;
  if (snapshot !== null && snapshot.imageVersion !== current.imageVersion) {
    return { kind: "rebuild", reason: "image_changed", backup: state.backup };
  }
  if (snapshot !== null && current.nowMs - snapshot.savedAtMs <= COMPUTER_SNAPSHOT_TTL_MS) {
    return { kind: "snapshot", snapshotId: snapshot.id };
  }
  return { kind: "rebuild", reason: "snapshot_expired", backup: state.backup };
}

/** 从 snapshot 恢复失败（平台已删 / 过期早于记录）→ 退到重建，原因按过期算。 */
export function computerRebuildAfterSnapshotFailure(
  state: ComputerSavedState | null,
): ComputerWakePlan {
  return { kind: "rebuild", reason: "snapshot_expired", backup: state?.backup ?? null };
}

/** 去掉兜底过期的在用 Run（见 {@link COMPUTER_ACTIVE_RUN_STALE_MS}）。 */
export function liveActiveRuns(
  activeRuns: Readonly<Record<string, number>>,
  nowMs: number,
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(activeRuns).filter(
      ([, lastCallAtMs]) => nowMs - lastCallAtMs < COMPUTER_ACTIVE_RUN_STALE_MS,
    ),
  );
}

/**
 * 入待机判定（ADR-0254 §3）：运行中、没有在跑的调用、没有在用 Run，且最后一次调用结束已满阈值 → `standby`；
 * 还没到 → `wait`（下一次该检查的时间）；已待机 / 没有电脑 → `none`。
 */
export type ComputerStandbyDecision =
  | { readonly kind: "standby" }
  | { readonly kind: "wait"; readonly atMs: number }
  | { readonly kind: "none" };

export function computerStandbyDecisionOf(
  state: ComputerSavedState | null,
  current: { readonly nowMs: number; readonly idleMs: number; readonly callsInFlight: number },
): ComputerStandbyDecision {
  if (state === null || state.standby) return { kind: "none" };
  const { nowMs, idleMs } = current;
  const runs = Object.values(liveActiveRuns(state.activeRuns, nowMs));
  if (current.callsInFlight > 0) return { kind: "wait", atMs: nowMs + idleMs };
  if (runs.length > 0) {
    // 最早的那个在用 Run 兜底过期时再看一次（正常情况下 runEnded 会先把它清掉并重排 alarm）。
    return { kind: "wait", atMs: Math.min(...runs) + COMPUTER_ACTIVE_RUN_STALE_MS };
  }
  const dueAtMs = state.lastActivityAtMs + idleMs;
  return nowMs >= dueAtMs ? { kind: "standby" } : { kind: "wait", atMs: dueAtMs };
}
