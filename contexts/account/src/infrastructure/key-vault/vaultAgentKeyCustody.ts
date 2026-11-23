/**
 * mobile agent key 的托管 = wallet 密钥金库**静默档**（ADR-0177 决策 4）：随机生成、不从 seed 派生、不备份，
 * 每 (master, network, 设备) 一把；签名不弹认证，金库只放行 `Agent` 这一类 typed data。
 *
 * 金库不认识「这把静默 key 是谁的 agent」——那是 HL 语义，归本 context。槽位 → 地址的索引落在壳注入的
 * `AgentKeyIndex`（mobile = 本机 KV，只存地址这条非秘密元数据），键与 web 同形 `sigla.agentKey.<network>.<master>`。
 * 索引指向的 key 已不在金库（被清空 / 重装）⇒ 当作没有，清掉陈旧索引。React-free。
 */
import { isAddress } from "viem";

import { normalizeAddress, type Address, type Network } from "@sigla/shared-kernel";
import type { KeyVault } from "@sigla/wallet";

import type { AgentSource } from "../../application/agentSource";
import {
  agentKeyStorageKey,
  createPersistedAgentSource,
  type AgentKeyCustody,
  type AgentKeyHandle,
} from "../agent-keys/persistedAgentSource";
import { createVaultSessionWallet } from "./vaultSessionWallet";

/** 槽位索引：只存 agent 地址（非秘密）。读不到 ⇒ `null`。 */
export interface AgentKeyIndex {
  readonly get: (key: string) => Promise<string | null>;
  readonly set: (key: string, address: Address) => Promise<void>;
  readonly remove: (key: string) => Promise<void>;
}

export interface VaultAgentKeyCustodyOptions {
  readonly keyVault: KeyVault;
  readonly index: AgentKeyIndex;
  readonly storageKey: string;
  readonly chainId: number;
}

// 同一槽位的读写跨实例串行（按金库 × 槽位键）：并发 provision / 移除账户 / 重试重建的源不会各建一把、
// 互相覆盖索引留下孤儿 key。
const slotTails = new WeakMap<KeyVault, Map<string, Promise<unknown>>>();

function serializedSlot<T>(keyVault: KeyVault, storageKey: string, run: () => Promise<T>) {
  let tails = slotTails.get(keyVault);
  if (!tails) {
    tails = new Map();
    slotTails.set(keyVault, tails);
  }
  const next = (tails.get(storageKey) ?? Promise.resolve()).then(run, run);
  tails.set(
    storageKey,
    next.catch(() => undefined),
  );
  return next;
}

/** 索引里的地址：形状不对当作没有（KV 是壳注入的外部存储，不信任其内容）。 */
async function indexedAddress(index: AgentKeyIndex, storageKey: string): Promise<Address | null> {
  const indexed = await index.get(storageKey);
  return indexed !== null && isAddress(indexed) ? normalizeAddress(indexed) : null;
}

/** 清空槽位并销毁那把 key（不需要签名能力）。 */
async function removeSlot(keyVault: KeyVault, index: AgentKeyIndex, storageKey: string) {
  const indexed = await indexedAddress(index, storageKey);
  await index.remove(storageKey);
  if (indexed !== null) await keyVault.remove(indexed);
}

export function createVaultAgentKeyCustody({
  keyVault,
  index,
  storageKey,
  chainId,
}: VaultAgentKeyCustodyOptions): AgentKeyCustody {
  const serialized = <T>(run: () => Promise<T>) => serializedSlot(keyVault, storageKey, run);

  const toHandle = (address: Address): AgentKeyHandle => ({
    address,
    wallet: createVaultSessionWallet(keyVault, address, {
      custody: "local",
      label: "Sigla agent",
      chainId,
    }),
  });

  async function indexedSilentKey(): Promise<Address | undefined> {
    const address = await indexedAddress(index, storageKey);
    if (address === null) {
      await index.remove(storageKey);
      return undefined;
    }
    // 只查这一条静默档。全量 `listAccounts` 在 iOS 真机会扫到确认档条目，不可交互 context
    // 被 SEP 整批拒（errSecInteractionNotAllowed，SIGLA-1581 遗留）——有仓的用户会永远停在
    // 「读不到交易密钥」，点平仓 / 反手只弹 toast。列不出来 ≠ 这把静默 key 不在。
    if (await keyVault.hasSilentKey(address)) return address;
    await index.remove(storageKey);
    return undefined;
  }

  async function createAndIndex(): Promise<Address> {
    const address = await keyVault.createSilentKey();
    try {
      await index.set(storageKey, address);
    } catch (error) {
      // 索引没落盘的 key 下次启动找不回来：不准拿去 approveAgent，也不留在金库里当孤儿。
      await keyVault.remove(address).catch(() => undefined);
      throw error;
    }
    return address;
  }

  return {
    load: () =>
      serialized(async () => {
        const address = await indexedSilentKey();
        return address ? toHandle(address) : undefined;
      }),
    loadOrCreate: () =>
      serialized(async () => toHandle((await indexedSilentKey()) ?? (await createAndIndex()))),
    replace: (previous) =>
      serialized(async () => {
        const current = await indexedSilentKey();
        if (current && current !== normalizeAddress(previous)) return toHandle(current);
        const fresh = await createAndIndex();
        // 旧 key 已被 HL 拒（用过 / 注销）：新 key 落盘之后再销毁，删失败只留一把无用的静默 key。
        if (current) await keyVault.remove(current).catch(() => undefined);
        return toHandle(fresh);
      }),
    remove: (expected) =>
      serialized(async () => {
        const indexed = await indexedAddress(index, storageKey);
        if (indexed !== null && indexed !== normalizeAddress(expected)) return;
        await removeSlot(keyVault, index, storageKey);
      }),
  };
}

export interface CreateVaultAgentSourceOptions {
  readonly keyVault: KeyVault;
  readonly index: AgentKeyIndex;
  readonly network: Network;
  readonly masterAddress: Address;
  readonly chainId: number;
}

/** mobile 的 agent 源：每 (master, network) 一把金库静默档 key（设备维度由金库本身不出设备保证）。 */
export function createVaultAgentSourceWith({
  network,
  masterAddress,
  ...custodyOptions
}: CreateVaultAgentSourceOptions): Promise<AgentSource> {
  return createPersistedAgentSource({
    custody: createVaultAgentKeyCustody({
      ...custodyOptions,
      storageKey: agentKeyStorageKey(network, masterAddress),
    }),
    masterAddress,
    freshKeyOnRenewal: true,
  });
}

// 槽位键里的网络维度全集：同 bundle id 的 testnet / mainnet 包覆盖安装会共用同一金库。
const NETWORKS: readonly Network[] = ["mainnet", "testnet"];

/**
 * 从本设备移除账户 = 本机遗忘（ADR-0173 决策 6）：销毁该 master 在**所有网络**下的金库 agent key 与索引。
 * 只动本机，不在链上撤销 agent。
 */
export async function forgetVaultAgentKeysWith(options: {
  readonly keyVault: KeyVault;
  readonly index: AgentKeyIndex;
  readonly masterAddress: Address;
}): Promise<void> {
  const { keyVault, index, masterAddress } = options;
  await Promise.all(
    NETWORKS.map((network) => {
      const storageKey = agentKeyStorageKey(network, masterAddress);
      return serializedSlot(keyVault, storageKey, () => removeSlot(keyVault, index, storageKey));
    }),
  );
}
