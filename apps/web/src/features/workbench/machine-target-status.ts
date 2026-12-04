import type { TerminalDirectory, TerminalMachine } from "@sigo/terminals/contract";
import { useState } from "react";

import { relativeElapsed } from "../../ui/index.ts";

// 机器目标单点故障隔离与恢复判定（SIGO-259）：
// 单个 `hc machine` 目标掉线或永久身份变化只影响该目标的目录新鲜度与窗格，绝不牵连本机 core 或其他正常目标。

type CoreEntry = TerminalDirectory["cores"][number];

/** 该机器目标是否不可用（掉线、重连中、需要重新登录或永久身份失配）。 */
export function isMachineTargetOffline(machine: TerminalMachine | undefined): boolean {
  return Boolean(machine && machine.state !== "connected");
}

/** 该机器目标是否因同址/同名返回不同永久 id 而被锁定为身份失配。 */
export function isMachineTargetIdentityMismatch(machine: TerminalMachine | undefined): boolean {
  return machine?.state === "identity_mismatch";
}

/** 该机器目标的目录是否处于待同步状态（仅针对机器目标，不代表本机 core 失联）。 */
export function isMachineTargetDirectoryStale(core: CoreEntry | undefined): boolean {
  if (!core?.machine) return false;
  return (
    core.machine.state !== "connected" || core.freshness === "stale" || core.freshness === "syncing"
  );
}

/** 机器目标工作区顶部的明确范围提示文案。 */
export function machineTargetBannerText(machine: TerminalMachine): string {
  if (machine.state === "identity_mismatch") {
    return `机器目标 ${machine.name} 永久身份已变化，已停止连接以防止绑定到同址新 core。本机和其他目标不受影响。`;
  }
  if (machine.rawState === "needs_login" || machine.state === "needs_login") {
    return `机器目标 ${machine.name} 需要重新登录；本机和其他目标不受影响。`;
  }
  if (machine.state === "connecting" || machine.state === "reconnecting") {
    return `机器目标 ${machine.name} 正在重连；本机和其他目标不受影响，恢复后自动回到原终端。`;
  }
  return `机器目标 ${machine.name} 连接中断，正在重连；本机和其他目标不受影响，恢复后自动补读最新布局并回到原终端。`;
}

/** 机器目标单窗格底部的暂停/失联说明文案（保留最后一帧时显示）。 */
export function machineTargetPaneBarText(
  machine: TerminalMachine,
  now: number = Date.now(),
): string {
  if (machine.state === "identity_mismatch") {
    return `${machine.name} 身份已变化 · 已停止连接，不会绑定到同址新 core`;
  }
  if (machine.rawState === "needs_login" || machine.state === "needs_login") {
    return `${machine.name} 需要重新登录 · 这是断线前的画面，本机和其他目标照常运行`;
  }
  if (machine.state === "connecting" || machine.state === "reconnecting") {
    return `${machine.name} 正在重连 · 这是断线前的画面，本机和其他目标照常运行`;
  }
  if (machine.since) {
    const span = relativeElapsed(machine.since, now);
    const lost =
      !span || span.kind === "just-now"
        ? "刚刚失联"
        : span.kind === "minutes"
          ? `失联 ${span.count} 分钟`
          : `失联 ${span.count} 小时`;
    return `${machine.name} ${lost} · 这是失联前的画面，本机和其他目标不受影响`;
  }
  return `${machine.name} 连接中断 · 这是断线前的画面，本机和其他目标不受影响`;
}

export interface MachineRecoveryTrack {
  readonly coreId: string;
  readonly wasOffline: boolean;
  readonly lastGeneration: number | undefined;
  readonly recoveries: number;
}

export function createMachineRecoveryTrack(
  coreId: string,
  machine: TerminalMachine | undefined,
): MachineRecoveryTrack {
  return {
    coreId,
    wasOffline: isMachineTargetOffline(machine),
    lastGeneration: machine?.generation,
    recoveries: 0,
  };
}

/**
 * 推进单个机器目标的恢复计数：
 * - 只有当同一个机器目标从离线恢复回 `connected`（且非 `identity_mismatch`）或服务端推进其独立代次时递增；
 * - 身份变化（`identity_mismatch`）绝不递增恢复计数，避免触发自动重附着到同址新 core。
 */
export function advanceMachineRecovery(
  previous: MachineRecoveryTrack,
  coreId: string,
  machine: TerminalMachine | undefined,
): MachineRecoveryTrack {
  if (previous.coreId !== coreId) {
    return createMachineRecoveryTrack(coreId, machine);
  }
  if (!machine) {
    if (
      !previous.wasOffline &&
      previous.lastGeneration === undefined &&
      previous.recoveries === 0
    ) {
      return previous;
    }
    return createMachineRecoveryTrack(coreId, undefined);
  }

  const offline = isMachineTargetOffline(machine);
  const nextGen = machine.generation;

  if (offline) {
    if (previous.wasOffline && previous.lastGeneration === nextGen) return previous;
    return {
      coreId,
      wasOffline: true,
      lastGeneration: nextGen,
      recoveries: previous.recoveries,
    };
  }

  const generationAdvanced =
    nextGen !== undefined &&
    previous.lastGeneration !== undefined &&
    nextGen > previous.lastGeneration;
  if (previous.wasOffline || generationAdvanced) {
    return {
      coreId,
      wasOffline: false,
      lastGeneration: nextGen,
      recoveries: previous.recoveries + 1,
    };
  }

  if (previous.lastGeneration === nextGen) return previous;
  return {
    coreId,
    wasOffline: false,
    lastGeneration: nextGen,
    recoveries: previous.recoveries,
  };
}

/** 追踪单个机器目标从断线恢复到在线（且身份校验通过）的次数；不影响本机或其他目标。 */
export function useMachineTargetRecovery(
  coreId: string,
  machine: TerminalMachine | undefined,
): number {
  const [track, setTrack] = useState<MachineRecoveryTrack>(() =>
    createMachineRecoveryTrack(coreId, machine),
  );
  const next = advanceMachineRecovery(track, coreId, machine);
  if (next !== track) {
    setTrack(next);
    return next.recoveries;
  }
  return track.recoveries;
}
