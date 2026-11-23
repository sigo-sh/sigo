import { hexToBytes } from "viem";
import { generatePrivateKey as generateHexPrivateKey } from "viem/accounts";

import type { Address, Network } from "@sigla/shared-kernel";

import type { AgentSource } from "../../application/agentSource";
import { createEncryptedAgentKey, type AgentKeyRecord } from "../localAgentKey";
import { createPersistedAgentSource } from "./persistedAgentSource";
import {
  createWebCryptoAgentKeyCustody,
  type RemovableAgentKeyStorage,
} from "./webCryptoAgentKeyCustody";

/**
 * 配对电脑的设备 agent（ADR-0207 §5）：每次登录本机新生成一把，AES-GCM 包裹（不可导出的 `CryptoKey`）存 IndexedDB，
 * **持久键按设备会话**——一条设备会话一把，登出 / 被顶掉即整把删除，不跨会话复用。
 *
 * 生命周期：发起配对时先在内存里生成（地址随配对请求交给 server）→ 兑换出会话后才落盘（`persistDeviceAgentKeyWith`）
 * → 之后由 `createDeviceAgentSourceWith` 读出供签名。未入金登录时这把 key 还没上链，启动对账不摘它（`retainUnregistered`），
 * 第一次开启交易授权的正是它。到期前 7 天进入续期窗口即不再选它，开启交易换一把新的（`freshKeyOnRenewal`，续期一律换新 key）。
 * 私钥只在签名时由 SessionWallet 解密，明文不落盘。
 */

export function deviceAgentStorageKey(network: Network, sessionId: string): string {
  return `sigla.deviceAgent.${network}.${sessionId}`;
}

export interface DeviceAgentKeyOptions {
  readonly crypto?: Crypto;
  /** 测试 seam；生产装配绝不传入。 */
  readonly generatePrivateKey?: () => Uint8Array;
}

/** 只在内存里生成一把已包裹的 key（配对未兑换前不落盘：二维码每 2 分钟换一次，未用的 key 随之丢弃）。 */
export function createDetachedDeviceAgentKey({
  crypto = globalThis.crypto,
  generatePrivateKey = () => hexToBytes(generateHexPrivateKey()),
}: DeviceAgentKeyOptions = {}): Promise<AgentKeyRecord> {
  return createEncryptedAgentKey(crypto, generatePrivateKey);
}

export interface DeviceAgentSlot {
  readonly storage: RemovableAgentKeyStorage;
  readonly network: Network;
  readonly sessionId: string;
}

/** 兑换出设备会话后把这把 key 落到会话槽位；落盘失败就抛（刷新即丢的 key 不能交 HL 授权）。 */
export async function persistDeviceAgentKeyWith(
  { storage, network, sessionId }: DeviceAgentSlot,
  record: AgentKeyRecord,
): Promise<void> {
  await storage.update(deviceAgentStorageKey(network, sessionId), () => record);
}

export function clearDeviceAgentKeyWith({
  storage,
  network,
  sessionId,
}: DeviceAgentSlot): Promise<void> {
  return storage.remove(deviceAgentStorageKey(network, sessionId));
}

export interface CreateDeviceAgentSourceOptions extends DeviceAgentSlot, DeviceAgentKeyOptions {
  readonly masterAddress: Address;
  readonly chainId: number;
}

export function createDeviceAgentSourceWith({
  storage,
  network,
  sessionId,
  masterAddress,
  chainId,
  ...keyOptions
}: CreateDeviceAgentSourceOptions): Promise<AgentSource> {
  return createPersistedAgentSource({
    custody: createWebCryptoAgentKeyCustody({
      storage,
      storageKey: deviceAgentStorageKey(network, sessionId),
      chainId,
      ...keyOptions,
    }),
    masterAddress,
    freshKeyOnRenewal: true,
    retainUnregistered: true,
  });
}
