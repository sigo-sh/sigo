import { hexToBytes } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import type { RemovableAgentKeyStorage } from "@sigla/account";
import {
  createDetachedDeviceAgentKey,
  createDeviceAgentSourceWith,
  persistDeviceAgentKeyWith,
} from "@sigla/account/shell";
import { deviceAgentStorageKey } from "@sigla/account/testing";
import type { DesktopAgentKeyVault } from "@sigla/desktop-bridge";
import { asAddress } from "@sigla/shared-kernel";

import { createDesktopAgentKeyStorageWith } from "./desktopAgentKeyStorage";

const MASTER = asAddress("0x1111111111111111111111111111111111111111");
const SESSION = "session-1";
const PRIVATE_KEY = `0x${"5".repeat(64)}` as const;
const OTHER_PRIVATE_KEY = `0x${"6".repeat(64)}` as const;
const KEY = deviceAgentStorageKey("testnet", SESSION);

/** main 进程金库替身：只记 slot → 私钥 hex（真实现由 safeStorage 加密，见 apps/desktop agentKeyVault）。 */
// 契约是 readonly；测试替身去掉 readonly，用例才能换掉单个方法模拟金库拒绝。
type MutableVault = { -readonly [K in keyof DesktopAgentKeyVault]: DesktopAgentKeyVault[K] };

function createVault(): MutableVault & { slots: Map<string, string> } {
  const slots = new Map<string, string>();
  return {
    slots,
    get: (slot) => Promise.resolve(slots.get(slot) ?? null),
    set: (slot, privateKey) => {
      slots.set(slot, privateKey);
      return Promise.resolve();
    },
    delete: (slot) => {
      slots.delete(slot);
      return Promise.resolve();
    },
  };
}

function sourceFor(
  storage: RemovableAgentKeyStorage,
  nextKey: () => `0x${string}` = () => PRIVATE_KEY,
) {
  return createDeviceAgentSourceWith({
    storage,
    network: "testnet",
    sessionId: SESSION,
    masterAddress: MASTER,
    chainId: 421614,
    generatePrivateKey: () => hexToBytes(nextKey()),
  });
}

describe("createDesktopAgentKeyStorageWith", () => {
  it("配对兑换落盘：私钥交金库、按网络 + 会话分槽", async () => {
    const vault = createVault();
    const storage = createDesktopAgentKeyStorageWith(vault);
    const detached = await createDetachedDeviceAgentKey({
      generatePrivateKey: () => hexToBytes(PRIVATE_KEY),
    });

    await persistDeviceAgentKeyWith({ storage, network: "testnet", sessionId: SESSION }, detached);

    expect([...vault.slots]).toEqual([[KEY, PRIVATE_KEY]]);
    expect(await storage.get(KEY)).toBe(detached);
  });

  it("重启（新 adapter 实例）后从金库读回同一把 key，签名地址不变", async () => {
    const vault = createVault();
    const { address } = await (
      await sourceFor(createDesktopAgentKeyStorageWith(vault))
    ).provisionAgent();

    const restarted = createDesktopAgentKeyStorageWith(vault);
    const record = await restarted.get(KEY);

    expect(record?.address).toBe(address);
    expect(address).toBe(privateKeyToAccount(PRIVATE_KEY).address);
    // 内存 record 与 web 同形：不可导出的 AES-GCM 包裹。
    expect(record?.wrappingKey.extractable).toBe(false);
  });

  it("remove 删掉金库记录与内存副本", async () => {
    const vault = createVault();
    const storage = createDesktopAgentKeyStorageWith(vault);
    await (await sourceFor(storage)).provisionAgent();

    await storage.remove(KEY);

    expect(vault.slots.size).toBe(0);
    expect(await storage.get(KEY)).toBeUndefined();
  });

  it("金库拒存（safeStorage 不可用）⇒ provision 抛错，不留内存 key", async () => {
    const vault = createVault();
    const refusal = new Error("safeStorage encryption unavailable");
    vault.set = vi.fn().mockRejectedValue(refusal);
    const storage = createDesktopAgentKeyStorageWith(vault);

    await expect((await sourceFor(storage)).provisionAgent()).rejects.toBe(refusal);
    expect(await storage.get(KEY)).toBeUndefined();
  });

  it("金库读失败不假装没有 key：响亮抛出", async () => {
    const vault = createVault();
    const failure = new Error("safeStorage encryption unavailable");
    vault.get = vi.fn().mockRejectedValue(failure);

    await expect(createDesktopAgentKeyStorageWith(vault).get(KEY)).rejects.toBe(failure);
  });

  it("替换 key 写入失败保留旧 key", async () => {
    const vault = createVault();
    const storage = createDesktopAgentKeyStorageWith(vault);
    let nextKey: `0x${string}` = PRIVATE_KEY;
    const source = await sourceFor(storage, () => nextKey);
    const first = await source.provisionAgent();
    nextKey = OTHER_PRIVATE_KEY;
    vault.set = vi.fn().mockRejectedValue(new Error("disk full"));

    await expect(source.provisionAgent()).rejects.toThrow("disk full");
    expect(vault.slots.get(KEY)).toBe(PRIVATE_KEY);
    expect((await storage.get(KEY))?.address).toBe(first.address);
  });

  it("同槽位并发 update 串行：只落一把", async () => {
    const vault = createVault();
    const storage = createDesktopAgentKeyStorageWith(vault);
    const [a, b] = await Promise.all([
      (await sourceFor(storage)).provisionAgent(),
      (await sourceFor(storage, () => OTHER_PRIVATE_KEY)).provisionAgent(),
    ]);

    // 谁先拿到槽位取决于各自 WebCrypto 包裹的耗时，不钉赢家；不变量是两边拿到同一把，且金库落的就是它。
    expect(a.address).toBe(b.address);
    expect(privateKeyToAccount(vault.slots.get(KEY) as `0x${string}`).address).toBe(a.address);
  });
});
