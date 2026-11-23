import { beforeEach, expect, it, vi } from "vitest";

import {
  createAccountSwitcher,
  createSavedAccountRegistry,
  createVaultAgentSourceWith,
} from "@sigla/account/shell";
import { asAddress } from "@sigla/shared-kernel";

import { agentKeyIndex, keyVault } from "../key-vault/keyVault";
import { stopAccountNotifications } from "../notifications/nativeNotifications";
import { forgetUserSessions } from "../users/forgetUserSessions";
import { forgetAccountLocalState } from "./forgetAccountLocalState";
import { purgeLegacyAgentKeys } from "./legacyAgentKeys";

vi.mock("../notifications/nativeNotifications", () => ({
  stopAccountNotifications: vi.fn(),
}));
vi.mock("./legacyAgentKeys", () => ({ purgeLegacyAgentKeys: vi.fn() }));
vi.mock("../users/forgetUserSessions", () => ({ forgetUserSessions: vi.fn() }));
// 原生金库换成 wallet 的内存 fake；槽位索引走 kv-store 替身（vitest alias）。
vi.mock("../key-vault/keyVault", async () => {
  const { createFakeKeyVault } = await import("@sigla/wallet/testing");
  const { Storage } = await import("expo-sqlite/kv-store");
  return {
    keyVault: createFakeKeyVault(),
    agentKeyIndex: {
      get: (key: string) => Storage.getItem(key),
      set: (key: string, address: string) => Storage.setItem(key, address),
      remove: (key: string) => Storage.removeItem(key),
    },
  };
});

const ADDRESS = asAddress("0x4444444444444444444444444444444444444444");

async function provisionAgent(network: "mainnet" | "testnet") {
  const source = await createVaultAgentSourceWith({
    keyVault,
    index: agentKeyIndex,
    network,
    masterAddress: ADDRESS,
    chainId: 1,
  });
  return (await source.provisionAgent()).address;
}

async function silentKeys() {
  return (await keyVault.listAccounts()).filter((key) => key.tier === "silent");
}

beforeEach(() => {
  vi.mocked(stopAccountNotifications).mockReset().mockResolvedValue(undefined);
  vi.mocked(purgeLegacyAgentKeys).mockReset().mockResolvedValue(undefined);
  vi.mocked(forgetUserSessions).mockReset().mockResolvedValue(undefined);
});

it.each([false, true])(
  "通知清理失败=%s 时，仍销毁该账户两个网络的金库 agent key、扫旧明文键并删用户会话",
  async (fails) => {
    await provisionAgent("testnet");
    await provisionAgent("mainnet");
    const error = new Error("notification storage unavailable");
    if (fails) vi.mocked(stopAccountNotifications).mockRejectedValue(error);
    const result = forgetAccountLocalState(ADDRESS);
    if (fails) await expect(result).rejects.toMatchObject({ errors: [error] });
    else await expect(result).resolves.toBeUndefined();
    expect(stopAccountNotifications).toHaveBeenCalledExactlyOnceWith(ADDRESS);
    expect(await silentKeys()).toEqual([]);
    expect(purgeLegacyAgentKeys).toHaveBeenCalledExactlyOnceWith([ADDRESS]);
    expect(forgetUserSessions).toHaveBeenCalledExactlyOnceWith(ADDRESS);
  },
);

it("用户会话本机清理失败 ⇒ 汇总为本机清理失败，但金库密钥照常删除", async () => {
  await provisionAgent("testnet");
  const error = new Error("keychain locked");
  vi.mocked(forgetUserSessions).mockRejectedValue(error);

  await expect(forgetAccountLocalState(ADDRESS)).rejects.toMatchObject({ errors: [error] });
  expect(await silentKeys()).toEqual([]);
});

it("通知存储失败，统一移除命令仍作废会话并把账户移出列表", async () => {
  const address = ADDRESS;
  await provisionAgent("testnet");
  const registry = createSavedAccountRegistry({
    store: { load: () => undefined, save: () => undefined },
  });
  registry.add({ address, source: { kind: "importedKey", vaultId: address } });
  // 最后一个账户不可移除（ADR-0181）：留一个账户垫底，被移除的是活跃的那个。
  const removed = "0x0000000000000000000000000000000000000abc" as typeof address;
  registry.add({ address: removed, source: { kind: "importedKey", vaultId: removed } });
  const invalidate = vi.fn();
  const switcher = createAccountSwitcher({
    registry,
    invalidateSession: invalidate,
    forgetLocalState: (account) => forgetAccountLocalState(account.address),
  });
  vi.mocked(stopAccountNotifications).mockRejectedValue(new Error("keychain locked"));

  await expect(switcher.remove(removed)).rejects.toBeInstanceOf(AggregateError);

  expect(registry.snapshot().accounts.map((account) => account.address)).toEqual([address]);
  expect(switcher.state()).toEqual({ phase: "idle" });
  expect(invalidate).toHaveBeenCalledOnce();
});
