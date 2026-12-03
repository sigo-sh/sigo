import type {
  EnvironmentProjectionState,
  LocalCoreStatus,
  MachineTargetStatus,
} from "@sigo/environment/contract";
import { describe, expect, it } from "vitest";

import {
  findMachineForCore,
  resolveComputerBanner,
  resolveSpaceMachineIssue,
  resolveTerminalConnectionIssue,
} from "./connection-scope.ts";
import type { MobileEnvironmentProjectionState } from "./environment-projection.ts";

const LOCAL_CONNECTED: LocalCoreStatus = {
  state: "connected",
  generation: 1,
  freshness: "fresh",
  lastSyncedAt: 1_000,
};

const MACHINE_A_UP: MachineTargetStatus = {
  id: "machine-a",
  name: "alpha",
  sourceCoreId: "core-local",
  state: "connected",
  freshness: "fresh",
  since: null,
  why: null,
  host: "alpha.internal",
  version: "0.1.22",
};

const MACHINE_B_DOWN: MachineTargetStatus = {
  id: "machine-b",
  name: "beta",
  sourceCoreId: "core-local",
  state: "unreachable",
  freshness: "stale",
  since: 2_000,
  why: "ssh closed",
  host: "beta.internal",
  version: "0.1.22",
};

const MACHINE_C_MISMATCH: MachineTargetStatus = {
  id: "machine-c",
  name: "gamma",
  sourceCoreId: "core-local",
  state: "identity_mismatch",
  freshness: "stale",
  since: 3_000,
  why: "identity changed",
  host: "gamma.internal",
  version: "0.1.22",
  expectedId: "machine-c",
  actualId: "machine-c-new",
};

function makeProjection(
  overrides: Partial<EnvironmentProjectionState> = {},
): EnvironmentProjectionState {
  const localCore = overrides.localCore ?? LOCAL_CONNECTED;
  const machines = overrides.machines ?? [MACHINE_A_UP, MACHINE_B_DOWN, MACHINE_C_MISMATCH];
  return {
    revision: 1,
    generation: 1,
    localCore,
    machines,
    directory: {
      environmentId: "env-1",
      name: "MacBook Pro",
      freshness: localCore.freshness,
      coreStatus: localCore,
      cores: [
        { coreId: "core-local", name: "默认 core", freshness: localCore.freshness, terminals: [] },
        {
          coreId: "machine-a",
          name: "alpha",
          freshness: "fresh",
          machine: {
            id: "machine-a",
            name: "alpha",
            state: "connected",
            since: null,
            why: null,
            host: "alpha.internal",
            version: "0.1.22",
          },
          terminals: [],
        },
        {
          coreId: "machine-b",
          name: "beta",
          freshness: "stale",
          machine: {
            id: "machine-b",
            name: "beta",
            state: "unreachable",
            since: 2_000,
            why: "ssh closed",
            host: "beta.internal",
            version: "0.1.22",
          },
          terminals: [],
        },
      ],
    },
    ...overrides,
  };
}

function makeStoreState(
  overrides: Partial<MobileEnvironmentProjectionState> = {},
): MobileEnvironmentProjectionState {
  return {
    phase: "ready",
    projection: makeProjection(),
    waiting: undefined,
    refusal: undefined,
    transport: "connected",
    coreUnavailable: false,
    updatedAt: 1_000,
    disconnectedAt: undefined,
    recoveries: 0,
    ...overrides,
  };
}

describe("connection-scope 四范围故障判定", () => {
  it("工作台横幅区分环境传输中断、本机 core 失联、目录待同步，且单台机器掉线不升级为整台电脑故障", () => {
    // 仅有机器 B 掉线与机器 C 身份失配，但传输与本机 core 正常：不显示全局横幅
    expect(resolveComputerBanner(makeStoreState())).toBeUndefined();

    // 目录滞后/同步中：显示中性同步提示，不标为失联
    const stale = resolveComputerBanner(
      makeStoreState({
        projection: makeProjection({
          localCore: { ...LOCAL_CONNECTED, freshness: "stale" },
        }),
      }),
    );
    expect(stale?.scope).toBe("directory_stale");
    expect(stale?.title).toContain("目录正在同步");

    // 本机 core 失联
    const coreLost = resolveComputerBanner(
      makeStoreState({
        projection: makeProjection({
          localCore: { ...LOCAL_CONNECTED, state: "reconnecting", freshness: "stale" },
        }),
      }),
    );
    expect(coreLost?.scope).toBe("local_core");
    expect(coreLost?.title).toContain("本机 core 失联");

    // 首连 503 core_unavailable（尚无 projection）：仍归因为 local_core 失联而非中继断链
    const initialCoreUnavailable = resolveComputerBanner(
      makeStoreState({ phase: "loading", projection: undefined, coreUnavailable: true }),
    );
    expect(initialCoreUnavailable?.scope).toBe("local_core");
    expect(initialCoreUnavailable?.title).toContain("本机 core 失联");

    // 环境传输中断
    const transportLost = resolveComputerBanner(makeStoreState({ transport: "reconnecting" }));
    expect(transportLost?.scope).toBe("transport");
    expect(transportLost?.title).toContain("环境连接中断");
  });

  it("findMachineForCore 与 resolveSpaceMachineIssue 只影响对应机器目标", () => {
    const projection = makeProjection();
    expect(findMachineForCore(projection, "core-local")).toBeUndefined();
    expect(findMachineForCore(projection, "machine-a")?.state).toBe("connected");
    expect(findMachineForCore(projection, "machine-b")?.state).toBe("unreachable");
    expect(findMachineForCore(projection, "machine-c")?.state).toBe("identity_mismatch");

    expect(resolveSpaceMachineIssue(projection, "core-local")).toBeUndefined();
    expect(resolveSpaceMachineIssue(projection, "machine-a")).toBeUndefined();

    const downIssue = resolveSpaceMachineIssue(projection, "machine-b");
    expect(downIssue?.state).toBe("unreachable");
    expect(downIssue?.title).toContain("beta");

    const mismatchIssue = resolveSpaceMachineIssue(projection, "machine-c");
    expect(mismatchIssue?.state).toBe("identity_mismatch");
    expect(mismatchIssue?.detail).toContain("不影响本机和其他机器");
  });

  it("终端级四范围判定严格区分：环境传输中断 / 本机 core 失联 / 机器目标掉线与身份失配 / 单窗格断流", () => {
    // 1. 环境传输中断导致窗格断流
    expect(
      resolveTerminalConnectionIssue({
        transport: "reconnecting",
        localCore: LOCAL_CONNECTED,
        machine: undefined,
        paneStatus: "disconnected",
      }),
    ).toEqual({
      scope: "transport",
      kind: "disconnected",
      blocking: true,
    });

    // 2. 本机 core 失联
    expect(
      resolveTerminalConnectionIssue({
        transport: "connected",
        localCore: { ...LOCAL_CONNECTED, state: "reconnecting", freshness: "stale" },
        machine: undefined,
        paneStatus: "observing",
      }),
    ).toEqual({
      scope: "local_core",
      kind: "disconnected",
      blocking: true,
    });

    // 3. 机器目标掉线：只阻断该机器窗格
    expect(
      resolveTerminalConnectionIssue({
        transport: "connected",
        localCore: LOCAL_CONNECTED,
        machine: MACHINE_B_DOWN,
        paneStatus: "observing",
      }),
    ).toEqual({
      scope: "machine_target",
      kind: "disconnected",
      blocking: true,
      targetName: "beta",
    });

    // 3b. 机器目标身份失配：标记 identityMismatch
    expect(
      resolveTerminalConnectionIssue({
        transport: "connected",
        localCore: LOCAL_CONNECTED,
        machine: MACHINE_C_MISMATCH,
        paneStatus: "observing",
      }),
    ).toEqual({
      scope: "machine_target",
      kind: "disconnected",
      blocking: true,
      targetName: "gamma",
      identityMismatch: true,
    });

    // 4. 单窗格断流（环境传输、本机 core、机器目标均正常）
    expect(
      resolveTerminalConnectionIssue({
        transport: "connected",
        localCore: LOCAL_CONNECTED,
        machine: MACHINE_A_UP,
        paneStatus: "disconnected",
      }),
    ).toEqual({
      scope: "pane",
      kind: "disconnected",
      blocking: true,
    });
  });

  it("目录滞后或仅投影流短暂重连但终端观察流仍存活时，不阻断当前终端查看与输入", () => {
    expect(
      resolveTerminalConnectionIssue({
        transport: "connected",
        localCore: { ...LOCAL_CONNECTED, freshness: "stale" },
        machine: undefined,
        paneStatus: "observing",
      }),
    ).toBeUndefined();

    expect(
      resolveTerminalConnectionIssue({
        transport: "reconnecting",
        localCore: LOCAL_CONNECTED,
        machine: undefined,
        paneStatus: "observing",
      }),
    ).toBeUndefined();
  });

  it("终端 404 失效始终归类为 pane unavailable", () => {
    expect(
      resolveTerminalConnectionIssue({
        transport: "reconnecting",
        localCore: LOCAL_CONNECTED,
        machine: MACHINE_B_DOWN,
        paneStatus: "unavailable",
      }),
    ).toEqual({
      scope: "pane",
      kind: "unavailable",
      blocking: true,
    });
  });
});
