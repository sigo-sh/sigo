// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address, Network } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { bindFundsDeviceStorage } from "./bindFundsDeviceStorage";
import {
  rememberWithdrawDestination,
  useLastWithdrawDestination,
  withdrawDestinationMemoryStore,
} from "./withdrawDestinationMemoryStore";

const MASTER_A: Address = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const MASTER_B: Address = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const DESTINATION: Address = "0xab5801a7d398351b8be11c439e05c5b3259aec9b";

function lastFor(master: Address | null, network: Network) {
  // 平台 runtime 只需 `getCurrentNetwork`：结构替身绑进 registry。
  const platform = createTestPlatformRuntime({
    network: { getCurrentNetwork: () => network } as never,
  });
  return renderHook(() => useLastWithdrawDestination(master), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(
        RuntimeRegistryProvider,
        { create: () => [bindRuntime(platformRuntimeSlot, platform)] },
        children,
      ),
  }).result.current;
}

beforeEach(() => {
  withdrawDestinationMemoryStore.setState({ lastDestinations: {} });
});

describe("上次用过的提现目的地址（ADR-0160：预填用户自己的选择）", () => {
  it("没用过 / master 未就绪 ⇒ null", () => {
    expect(lastFor(MASTER_A, "testnet")).toBeNull();
    expect(lastFor(null, "testnet")).toBeNull();
  });

  it("按「网络 + master」记住；换账户、换网络不串；master 大小写不敏感", () => {
    rememberWithdrawDestination("testnet", MASTER_A.toUpperCase().replace("0X", "0x"), DESTINATION);
    expect(lastFor(MASTER_A, "testnet")).toBe(DESTINATION);
    expect(lastFor(MASTER_B, "testnet")).toBeNull();
    expect(lastFor(MASTER_A, "mainnet")).toBeNull();
  });

  it("落盘后刷新能恢复", async () => {
    const disk = new Map<string, string>();
    await bindFundsDeviceStorage({
      getItem: (name) => disk.get(name) ?? null,
      setItem: (name, value) => void disk.set(name, value),
      removeItem: (name) => void disk.delete(name),
    });
    rememberWithdrawDestination("mainnet", MASTER_A, DESTINATION);
    const persisted = disk.get("funds-withdraw-destination");
    expect(persisted).toContain(DESTINATION);

    withdrawDestinationMemoryStore.setState({ lastDestinations: {} });
    disk.set("funds-withdraw-destination", persisted!);
    await withdrawDestinationMemoryStore.persist.rehydrate();
    expect(lastFor(MASTER_A, "mainnet")).toBe(DESTINATION);
  });
});
