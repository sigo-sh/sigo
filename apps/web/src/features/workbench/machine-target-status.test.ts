import type { TerminalDirectory, TerminalMachine } from "@sigo/terminals/contract";
import { describe, expect, it } from "vitest";

import { isLocalCoreLost } from "./directory-freshness.ts";
import {
  advanceMachineRecovery,
  createMachineRecoveryTrack,
  isMachineTargetDirectoryStale,
  isMachineTargetIdentityMismatch,
  isMachineTargetOffline,
  machineTargetBannerText,
  machineTargetPaneBarText,
} from "./machine-target-status.ts";

function makeMachine(overrides: Partial<TerminalMachine> = {}): TerminalMachine {
  return {
    id: "machine-a",
    name: "alpha",
    state: "connected",
    since: null,
    why: null,
    host: "10.0.0.1",
    version: "0.1.22",
    generation: 1,
    ...overrides,
  };
}

describe("机器目标单点故障隔离与恢复状态判定", () => {
  it("单台机器目标掉线时只判定该目标离线/待同步，本机 core 与其他正常机器不受影响", () => {
    const machineA = makeMachine({
      id: "machine-a",
      name: "alpha",
      state: "unreachable",
      since: 1_000,
    });
    const machineB = makeMachine({
      id: "machine-b",
      name: "beta",
      state: "connected",
    });
    const directory: TerminalDirectory = {
      environmentId: "env-1",
      name: "HostMac",
      freshness: "fresh",
      coreStatus: {
        state: "connected",
        generation: 1,
        freshness: "fresh",
        lastSyncedAt: 2_000,
      },
      cores: [
        { coreId: "local-1", name: "默认 core", freshness: "fresh", terminals: [] },
        {
          coreId: "machine-a",
          name: "alpha",
          freshness: "stale",
          machine: machineA,
          terminals: [],
        },
        { coreId: "machine-b", name: "beta", freshness: "fresh", machine: machineB, terminals: [] },
      ],
    };

    expect(isLocalCoreLost(true, false, directory)).toBe(false);
    expect(isMachineTargetOffline(directory.cores[0]?.machine)).toBe(false);
    expect(isMachineTargetOffline(machineA)).toBe(true);
    expect(isMachineTargetOffline(machineB)).toBe(false);
    expect(isMachineTargetDirectoryStale(directory.cores[0])).toBe(false);
    expect(isMachineTargetDirectoryStale(directory.cores[1])).toBe(true);
    expect(isMachineTargetDirectoryStale(directory.cores[2])).toBe(false);
    expect(machineTargetBannerText(machineA)).toContain("alpha");
    expect(machineTargetBannerText(machineA)).toContain("本机和其他目标不受影响");
    expect(machineTargetPaneBarText(machineA, 1_000)).toContain("alpha 刚刚失联");
    expect(machineTargetPaneBarText(machineA, 60_000)).toContain("alpha 刚刚失联");
    expect(machineTargetPaneBarText(machineA, 121_000)).toContain("alpha 失联 2 分钟");
    expect(machineTargetPaneBarText(machineA, 1_000 + 2 * 3_600_000)).toContain(
      "alpha 失联 2 小时",
    );
    expect(
      machineTargetPaneBarText(makeMachine({ state: "unreachable", since: null }), 1_000),
    ).toContain("alpha 连接中断");
  });

  it("机器目标恢复回 connected 时仅递增自身恢复代次，身份失配时不触发恢复", () => {
    const online = makeMachine({ state: "connected", generation: 1 });
    let track = createMachineRecoveryTrack("machine-a", online);
    expect(track.recoveries).toBe(0);

    // 掉线不递增恢复计数。
    track = advanceMachineRecovery(
      track,
      "machine-a",
      makeMachine({ state: "unreachable", since: 1_000, generation: 1 }),
    );
    expect(track.recoveries).toBe(0);
    expect(track.wasOffline).toBe(true);

    // 身份变化（identity_mismatch）绝不递增恢复计数，不会触发自动重附着。
    const mismatched = makeMachine({
      state: "identity_mismatch",
      expectedId: "machine-a",
      actualId: "machine-a-new",
      generation: 1,
    });
    expect(isMachineTargetIdentityMismatch(mismatched)).toBe(true);
    expect(machineTargetBannerText(mismatched)).toContain("永久身份已变化");
    expect(machineTargetPaneBarText(mismatched)).toContain("不会绑定到同址新 core");
    track = advanceMachineRecovery(track, "machine-a", mismatched);
    expect(track.recoveries).toBe(0);
    expect(track.wasOffline).toBe(true);

    // 原身份恢复回 connected 时递增恢复计数以触发自动重附着原终端。
    track = advanceMachineRecovery(
      track,
      "machine-a",
      makeMachine({ state: "connected", generation: 2 }),
    );
    expect(track.recoveries).toBe(1);
    expect(track.wasOffline).toBe(false);

    // 稳态同代次保持 connected 不重复递增。
    const steady = advanceMachineRecovery(
      track,
      "machine-a",
      makeMachine({ state: "connected", generation: 2 }),
    );
    expect(steady.recoveries).toBe(1);

    // 切换到另一目标时独立重置。
    const other = advanceMachineRecovery(
      steady,
      "machine-b",
      makeMachine({ id: "machine-b", name: "beta", state: "connected", generation: 1 }),
    );
    expect(other.coreId).toBe("machine-b");
    expect(other.recoveries).toBe(0);
  });
});
