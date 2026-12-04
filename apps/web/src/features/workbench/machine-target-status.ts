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

/** Scoped workspace banner text for a remote machine target. */
export function machineTargetBannerText(machine: TerminalMachine): string {
  if (machine.state === "identity_mismatch") {
    return `Remote machine ${machine.name}'s permanent identity changed. Connection stopped to avoid binding to a new core at the same address. This computer and other targets are unaffected.`;
  }
  if (machine.rawState === "needs_login" || machine.state === "needs_login") {
    return `Remote machine ${machine.name} needs to sign in again. This computer and other targets are unaffected.`;
  }
  if (machine.state === "connecting" || machine.state === "reconnecting") {
    return `Remote machine ${machine.name} is reconnecting. This computer and other targets are unaffected; your terminal will resume automatically once restored.`;
  }
  return `Remote machine ${machine.name} lost connection and is reconnecting. This computer and other targets are unaffected; the latest layout and terminal will resume automatically once restored.`;
}

/** Pane footer bar text for an unavailable remote machine target while keeping the last frame visible. */
export function machineTargetPaneBarText(
  machine: TerminalMachine,
  now: number = Date.now(),
): string {
  if (machine.state === "identity_mismatch") {
    return `${machine.name} identity changed · connection stopped; will not bind to a new core at the same address`;
  }
  if (machine.rawState === "needs_login" || machine.state === "needs_login") {
    return `${machine.name} needs to sign in again · this is the view from before it disconnected; this computer and other targets keep running`;
  }
  if (machine.state === "connecting" || machine.state === "reconnecting") {
    return `${machine.name} is reconnecting · this is the view from before it disconnected; this computer and other targets keep running`;
  }
  if (machine.since) {
    const span = relativeElapsed(machine.since, now);
    const lost =
      !span || span.kind === "just-now"
        ? "just went unreachable"
        : span.kind === "minutes"
          ? `unreachable for ${span.count} min`
          : `unreachable for ${span.count} hr`;
    return `${machine.name} ${lost} · this is the view from before it went offline; this computer and other targets are unaffected`;
  }
  return `${machine.name} disconnected · this is the view from before it disconnected; this computer and other targets are unaffected`;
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
