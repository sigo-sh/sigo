import {
  normalizeMachineTargetState,
  type ClientTransportScope,
  type EnvironmentProjectionState,
  type LocalCoreStatus,
  type MachineTargetConnectionState,
  type MachineTargetStatus,
} from "@sigo/environment/contract";
import { machineStatusText } from "@sigo/layout/client";

import type { MobileEnvironmentProjectionState } from "./environment-projection.ts";

// 移动端四范围故障状态判定（SIGO-263）：
// 1. 环境传输中断（中继断链 / Companion 离线 / 网络中断）
// 2. 本机 core 失联（来自 Companion 投影的 localCoreStatus）
// 3. 机器目标掉线 / 身份失配（仅影响该机器目标与属于它的窗格，本机与其他目标继续工作）
// 4. 单窗格终端流中断（仅影响当前窗格，其余窗格与目录不受影响）
// 目录滞后（stale / syncing）时保留上次目录并允许已打开终端继续查看与输入。

export type ComputerBannerScope = "transport" | "local_core" | "directory_stale";

export interface ComputerConnectionBanner {
  readonly scope: ComputerBannerScope;
  readonly title: string;
  readonly detail: string;
  readonly tone: "neutral" | "warning";
}

export interface SpaceMachineIssue {
  readonly id: string;
  readonly name: string;
  readonly state: Exclude<MachineTargetConnectionState, "connected">;
  readonly title: string;
  readonly detail: string;
}

export type TerminalFailureScope = "transport" | "local_core" | "machine_target" | "pane";

export type TerminalPaneStatus =
  | "connecting"
  | "observing"
  | "disconnected"
  | "unavailable"
  | "failed";

export interface TerminalConnectionIssue {
  readonly scope: TerminalFailureScope;
  readonly kind: "disconnected" | "failed" | "unavailable";
  /** 是否阻断当前窗格输入并调暗最后画面。 */
  readonly blocking: boolean;
  /** 机器目标名称（仅 machine_target 有效）。 */
  readonly targetName?: string;
  /** 机器目标永久身份失配：绝不自动重连到同址新 core。 */
  readonly identityMismatch?: boolean;
  /** 本机 core 不可达（与正在自动重连区分）。 */
  readonly coreUnreachable?: boolean;
}

/** 从环境投影中查找指定 coreId 对应的机器目标状态；本机 core 返回 undefined。 */
export function findMachineForCore(
  projection: EnvironmentProjectionState | undefined,
  coreId: string,
): MachineTargetStatus | undefined {
  if (!projection) return undefined;
  const direct = projection.machines.find((machine) => machine.id === coreId);
  if (direct) return direct;

  const core = projection.directory.cores.find((item) => item.coreId === coreId);
  if (!core?.machine) return undefined;
  const byMachineId = projection.machines.find((machine) => machine.id === core.machine?.id);
  if (byMachineId) return byMachineId;

  return {
    id: core.machine.id,
    name: core.machine.name,
    sourceCoreId: projection.directory.cores.find((item) => !item.machine)?.coreId ?? core.coreId,
    state: normalizeMachineTargetState(core.machine.state),
    ...(core.machine.rawState !== undefined && { rawState: core.machine.rawState }),
    freshness: core.freshness ?? "fresh",
    since: core.machine.since,
    why: core.machine.why,
    host: core.machine.host,
    version: core.machine.version,
    ...(core.machine.generation !== undefined && { generation: core.machine.generation }),
    ...(core.machine.lastSyncedAt !== undefined && { lastSyncedAt: core.machine.lastSyncedAt }),
    ...(core.machine.expectedId !== undefined && { expectedId: core.machine.expectedId }),
    ...(core.machine.actualId !== undefined && { actualId: core.machine.actualId }),
  };
}

/**
 * 工作台 / Spaces 列表级状态横幅：
 * - 环境传输中断 → 提示正在重连，保留上次 Space 与终端列表；
 * - 本机 core 失联 → 提示本机 core 失联与重连状态，保留上次目录；
 * - 目录待同步（freshness 为 stale/syncing 且 core 在线）→ 轻量同步提示，不标为失联；
 * - 单台机器目标掉线不在此处升级为整台电脑横幅，仅在该机器目标自己的状态行与 Space 详情提示。
 */
export function resolveComputerBanner(
  state: Pick<MobileEnvironmentProjectionState, "phase" | "transport" | "projection"> & {
    readonly coreUnavailable?: boolean;
  },
): ComputerConnectionBanner | undefined {
  if (state.coreUnavailable) {
    return {
      scope: "local_core",
      title: "Local core lost, reconnecting",
      detail:
        "Companion is reconnecting to the local core. The directory and terminals will sync automatically once restored.",
      tone: "warning",
    };
  }
  if (state.phase !== "ready" || !state.projection) return undefined;

  if (state.transport === "reconnecting" || state.transport === "relay_disconnected") {
    return {
      scope: "transport",
      title: "Connection lost, reconnecting",
      detail:
        "Showing the last loaded Spaces and terminals. They will sync automatically once reconnected.",
      tone: "warning",
    };
  }

  const { localCore } = state.projection;
  if (localCore.state === "reconnecting" || localCore.state === "unreachable") {
    return {
      scope: "local_core",
      title:
        localCore.state === "unreachable"
          ? "Local core unreachable"
          : "Local core lost, reconnecting",
      detail:
        "Companion is reconnecting to the local core. The directory and terminals will sync automatically once restored.",
      tone: "warning",
    };
  }

  if (localCore.freshness === "stale" || localCore.freshness === "syncing") {
    return {
      scope: "directory_stale",
      title: "Syncing directory",
      detail: "Showing the last loaded list. Open terminals can still be viewed and used.",
      tone: "neutral",
    };
  }

  return undefined;
}

/** Remote machine failure notice shown in Space detail; returns undefined for local core or online remote machines. */
export function resolveSpaceMachineIssue(
  projection: EnvironmentProjectionState | undefined,
  coreId: string,
  now: number = Date.now(),
): SpaceMachineIssue | undefined {
  const machine = findMachineForCore(projection, coreId);
  if (!machine || machine.state === "connected") return undefined;

  if (machine.state === "identity_mismatch") {
    return {
      id: machine.id,
      name: machine.name,
      state: "identity_mismatch",
      title: `${machine.name} · Identity changed`,
      detail:
        "This remote machine's core identity changed from before. It has been isolated without affecting this computer or other remote machines.",
    };
  }

  const statusText = machineStatusText(machine, now);
  return {
    id: machine.id,
    name: machine.name,
    state: machine.state,
    title: `${machine.name} · ${statusText}`,
    detail:
      machine.state === "reconnecting"
        ? "Reconnecting to this remote machine. This computer and other remote machines are unaffected."
        : "This remote machine is temporarily unreachable. This computer and other remote machines are unaffected, and it will update automatically once restored.",
  };
}

/**
 * 终端观察页的四范围故障判定：
 * - 优先识别 404（终端本身已关闭/移除）；
 * - 若属于故障机器目标，仅隔离暂停该机器目标的窗格；
 * - 若本机 core 失联，标记 local_core；
 * - 若窗格断流/失败：按环境传输是否中断区分 `transport`（环境传输中断）与 `pane`（单窗格中断）；
 * - 目录滞后（stale/syncing）或仅投影流短暂重连但终端观察流仍存活时返回 undefined，允许继续查看与输入。
 */
export function resolveTerminalConnectionIssue({
  transport,
  localCore,
  machine,
  paneStatus,
}: {
  transport: ClientTransportScope | undefined;
  localCore: LocalCoreStatus | undefined;
  machine: MachineTargetStatus | undefined;
  paneStatus: TerminalPaneStatus;
}): TerminalConnectionIssue | undefined {
  if (paneStatus === "unavailable") {
    return { scope: "pane", kind: "unavailable", blocking: true };
  }

  if (machine && machine.state !== "connected") {
    const identityMismatch = machine.state === "identity_mismatch";
    return {
      scope: "machine_target",
      kind: paneStatus === "failed" ? "failed" : "disconnected",
      blocking: true,
      targetName: machine.name,
      ...(identityMismatch && { identityMismatch: true }),
    };
  }

  if (localCore && (localCore.state === "reconnecting" || localCore.state === "unreachable")) {
    return {
      scope: "local_core",
      kind: paneStatus === "failed" ? "failed" : "disconnected",
      blocking: true,
      ...(localCore.state === "unreachable" && { coreUnreachable: true }),
    };
  }

  if (paneStatus === "disconnected" || paneStatus === "failed") {
    if (transport === "reconnecting" || transport === "relay_disconnected") {
      return {
        scope: "transport",
        kind: paneStatus,
        blocking: true,
      };
    }
    return {
      scope: "pane",
      kind: paneStatus,
      blocking: true,
    };
  }

  return undefined;
}
