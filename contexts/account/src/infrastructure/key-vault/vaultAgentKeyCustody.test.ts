/**
 * mobile agent 源 = 金库静默档（ADR-0177）：fake 金库真签、内存槽位索引，断言外部可观察行为——
 * 选出哪把、金库里留了哪些 key、索引指向谁、签名走了哪一档。
 */
import { verifyTypedData } from "viem";
import { describe, expect, it } from "vitest";

import { asAddress, normalizeAddress, type Address } from "@sigla/shared-kernel";
import { createFakeKeyVault } from "@sigla/wallet/testing";

import type { SessionWallet } from "../../application/authPorts";
import type { ExtraAgentInfo } from "../../domain/onboarding";
import { agentKeyStorageKey } from "../agent-keys/persistedAgentSource";
import {
  createVaultAgentSourceWith,
  forgetVaultAgentKeysWith,
  type AgentKeyIndex,
} from "./vaultAgentKeyCustody";

const MASTER = asAddress("0x" + "a".repeat(40));
const OTHER_MASTER = asAddress("0x" + "e".repeat(40));
const NOW = 1_000_000;
const SLOT = agentKeyStorageKey("testnet", MASTER);

function memoryIndex(seed: Record<string, string> = {}) {
  const entries = new Map<string, string>(Object.entries(seed));
  let failNextSet = false;
  const index: AgentKeyIndex = {
    get: (key) => Promise.resolve(entries.get(key) ?? null),
    set: (key, address) => {
      if (failNextSet) {
        failNextSet = false;
        return Promise.reject(new Error("kv write failed"));
      }
      entries.set(key, address);
      return Promise.resolve();
    },
    remove: (key) => {
      entries.delete(key);
      return Promise.resolve();
    },
  };
  return {
    index,
    entries,
    failNextSet: () => {
      failNextSet = true;
    },
  };
}

function master(address: Address = MASTER): SessionWallet {
  return {
    address,
    custody: "local",
    label: "Local",
    getEthereumProvider: () => Promise.reject(new Error("master 不该被调用")),
    switchChain: () => Promise.resolve(),
  };
}

function selection(extraAgents: ReadonlyArray<ExtraAgentInfo> = []) {
  return { masterAddress: master().address, extraAgents, now: NOW };
}

const AGENT_TYPED_DATA = {
  domain: {
    name: "Exchange",
    version: "1",
    chainId: 1337,
    verifyingContract: "0x0000000000000000000000000000000000000000",
  },
  types: {
    Agent: [
      { name: "source", type: "string" },
      { name: "connectionId", type: "bytes32" },
    ],
  },
  primaryType: "Agent",
  message: { source: "b", connectionId: `0x${"1".repeat(64)}` },
} as const;

function setup(seed?: Record<string, string>) {
  const keyVault = createFakeKeyVault();
  const { index, entries, failNextSet } = memoryIndex(seed);
  const create = () =>
    createVaultAgentSourceWith({
      keyVault,
      index,
      network: "testnet",
      masterAddress: MASTER,
      chainId: 421614,
    });
  return { keyVault, entries, failNextSet, create };
}

describe("createVaultAgentSourceWith", () => {
  it("首次 provision：金库新建一把静默档 key、索引落盘后才交出；之后同一把可直接选出", async () => {
    const { keyVault, entries, create } = setup();
    const source = await create();
    expect(source.selectAgent(selection())).toBeNull();

    const { address } = await source.provisionAgent();

    expect(keyVault.keyTier(address)).toBe("silent");
    expect(entries.get(SLOT)).toBe(address);
    expect(source.selectAgent(selection())?.address).toBe(address);
    expect(
      source.selectAgent({ ...selection(), masterAddress: master(OTHER_MASTER).address }),
    ).toBeNull();
  });

  it("重启：按索引读回同一把（不重建、不弹认证）", async () => {
    const { keyVault, create } = setup();
    const { address } = await (await create()).provisionAgent();

    const reloaded = await create();

    expect(reloaded.selectAgent(selection())?.address).toBe(address);
    expect(keyVault.callsOf("createSilentKey")).toHaveLength(1);
  });

  it("agent 签名走金库静默档，签出来的是该 agent 地址的真签名", async () => {
    const { keyVault, create } = setup();
    const source = await create();
    const { address } = await source.provisionAgent();
    const agent = source.selectAgent(selection());
    if (!agent) throw new Error("expected agent");

    const provider = await agent.getEthereumProvider();
    const signature = (await provider.request({
      method: "eth_signTypedData_v4",
      params: [address, JSON.stringify(AGENT_TYPED_DATA)],
    })) as `0x${string}`;

    expect(keyVault.callsOf("signTypedData").map((call) => call.tier)).toEqual(["silent"]);
    await expect(verifyTypedData({ ...AGENT_TYPED_DATA, address, signature })).resolves.toBe(true);
  });

  it("槽位核对不走 listAccounts：iOS 真机全量清单会被确认档 SEP 整批拒绝（SIGLA-1581）", async () => {
    const { keyVault, entries, create } = setup();
    const { address } = await (await create()).provisionAgent();
    keyVault.failNext("listAccounts", "ERR_VAULT_AUTH_FAILED", "InteractionNotAllowed");

    const reloaded = await create();

    expect(reloaded.selectAgent(selection())?.address).toBe(address);
    expect(entries.get(SLOT)).toBe(address);
    expect(keyVault.callsOf("listAccounts")).toEqual([]);
    expect(keyVault.callsOf("hasSilentKey").length).toBeGreaterThan(0);
    // 失败仍挂着 = 加载路径没碰全量清单；清掉以免污染同文件后面的用例。
    await expect(keyVault.listAccounts()).rejects.toThrow(/fake listAccounts failure/);
  });

  it("静默档存在性查询失败 ⇒ 整次加载失败，索引保留（暂时读不到不当成没有 key）", async () => {
    const { keyVault, entries, create } = setup();
    const { address } = await (await create()).provisionAgent();
    keyVault.failNext("hasSilentKey", "ERR_VAULT_STORAGE");

    await expect(create()).rejects.toThrow(/fake hasSilentKey failure/);

    expect(entries.get(SLOT)).toBe(address);
    expect(keyVault.keyTier(address)).toBe("silent");
  });

  it("索引指向的 key 已不在金库（清空 / 重装）⇒ 当作没有并清掉陈旧索引", async () => {
    const ghost = normalizeAddress(asAddress("0x" + "9".repeat(40)));
    const { entries, create } = setup({ [SLOT]: ghost });

    const source = await create();

    expect(source.selectAgent(selection())).toBeNull();
    expect(entries.has(SLOT)).toBe(false);
  });

  it("索引里的值不是地址（外部存储被写坏）⇒ 当作没有并清掉", async () => {
    const { entries, create } = setup({ [SLOT]: "not-an-address" });

    const source = await create();

    expect(source.selectAgent(selection())).toBeNull();
    expect(entries.has(SLOT)).toBe(false);
  });

  it("索引写失败 ⇒ provision 失败（不拿未落盘的 key 去授权），新建的 key 也从金库删掉", async () => {
    const { keyVault, entries, failNextSet, create } = setup();
    const source = await create();
    failNextSet();

    await expect(source.provisionAgent()).rejects.toThrow("kv write failed");

    expect(entries.has(SLOT)).toBe(false);
    expect((await keyVault.listAccounts()).filter((key) => key.tier === "silent")).toEqual([]);
    expect(source.selectAgent(selection())).toBeNull();
  });

  it("已有 key 再 provision（HL 判已用过）⇒ 换新地址，旧 key 从金库销毁", async () => {
    const { keyVault, entries, create } = setup();
    const source = await create();
    const first = await source.provisionAgent();

    const second = await source.provisionAgent();

    expect(second.address).not.toBe(first.address);
    expect(entries.get(SLOT)).toBe(second.address);
    expect(keyVault.keyTier(first.address)).toBeUndefined();
    expect(source.selectAgent(selection())?.address).toBe(second.address);
  });

  it("启动对账：本机 key 不在链上 extraAgents ⇒ 摘除并销毁；在则保留", async () => {
    const { keyVault, entries, create } = setup();
    const alive = await create();
    const { address } = await alive.provisionAgent();
    const reloaded = await create();

    await reloaded.reconcileAgent?.(
      selection([{ address, name: "sigla-mobile", validUntil: NOW + 1 }]),
    );
    expect(reloaded.selectAgent(selection())?.address).toBe(address);

    const dead = await create();
    await dead.reconcileAgent?.(selection([]));
    expect(dead.selectAgent(selection())).toBeNull();
    expect(entries.has(SLOT)).toBe(false);
    expect(keyVault.keyTier(address)).toBeUndefined();
  });

  it("HL 拒绝当前 agent ⇒ invalidate 摘除并销毁，其它地址不受影响", async () => {
    const { keyVault, create } = setup();
    const source = await create();
    const { address } = await source.provisionAgent();

    await source.invalidateAgent?.({
      masterAddress: master().address,
      agentAddress: asAddress("0x" + "7".repeat(40)),
    });
    expect(source.selectAgent(selection())?.address).toBe(address);

    await source.invalidateAgent?.({ masterAddress: master().address, agentAddress: address });
    expect(source.selectAgent(selection())).toBeNull();
    expect(keyVault.keyTier(address)).toBeUndefined();
  });

  it("移除账户：两个网络的槽位与 key 一并销毁，别的 master 不动", async () => {
    const keyVault = createFakeKeyVault();
    const { index, entries } = memoryIndex();
    const provision = async (network: "mainnet" | "testnet", masterAddress: Address) =>
      (
        await (
          await createVaultAgentSourceWith({
            keyVault,
            index,
            network,
            masterAddress,
            chainId: 1,
          })
        ).provisionAgent()
      ).address;
    const testnet = await provision("testnet", MASTER);
    const mainnet = await provision("mainnet", MASTER);
    const other = await provision("testnet", OTHER_MASTER);

    await forgetVaultAgentKeysWith({ keyVault, index, masterAddress: MASTER });

    expect(keyVault.keyTier(testnet)).toBeUndefined();
    expect(keyVault.keyTier(mainnet)).toBeUndefined();
    expect(keyVault.keyTier(other)).toBe("silent");
    expect([...entries.keys()]).toEqual([agentKeyStorageKey("testnet", OTHER_MASTER)]);
  });
});
