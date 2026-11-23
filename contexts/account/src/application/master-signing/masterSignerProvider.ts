/**
 * `MasterSignerProvider` port（ADR-0177，SIGLA-1465 D5）—— 按活跃账户的账户来源产 master `SessionWallet | null`。
 *
 * mobile 的 AuthSession 输入：活跃账户的来源经本 port 产出 master，直接作 `AuthSessionInputs.masterWallet`
 *——**调用点不按来源分支**，来源 → 签名器的分派只在这里发生一次。
 *
 * 壳注入一个适配器（`local` = wallet 密钥金库确认档）：`localSeed` 与 `importedKey` 同走它（都是金库里按地址签的
 * master key）。`watch` 没有适配器位——它**永久**无 master，类型上就造不出来（ADR-0182 决策 1）。
 *
 * React-free、零 IO。
 */
import { normalizeAddress, type Address } from "@sigla/shared-kernel";

import type { AccountSource } from "../../domain/saved-accounts/accountSource";
import type { SessionWallet } from "../authPorts";

/** 要 master 的那个账户：master 地址 + 进入方式（`SavedAccount` 天然满足）。 */
export interface MasterSignerRequest<S extends AccountSource = AccountSource> {
  readonly address: Address;
  readonly source: S;
}

/** 本机金库里有 key 的来源。 */
type LocalKeySource = Extract<AccountSource, { readonly kind: "localSeed" | "importedKey" }>;

export interface MasterSignerProvider {
  /**
   * 该账户的 master 签名器；来源不能签 master（`canSignMaster` 为假）或适配器此刻给不出 ⇒ `null`。
   * 🔴 适配器给出的地址与账户地址不符同样 ⇒ `null`：宁可落 `Preparing`，绝不拿别的 master 去签。
   */
  masterFor(account: MasterSignerRequest): SessionWallet | null;
}

/** 壳注入的适配器；适配器自身也可返 `null`（句柄尚未就绪）。 */
export interface MasterSignerAdapters {
  readonly local: (account: MasterSignerRequest<LocalKeySource>) => SessionWallet | null;
}

function signerFor(
  adapters: MasterSignerAdapters,
  { address, source }: MasterSignerRequest,
): SessionWallet | null {
  // 来源 → 适配器的唯一分派点；与 `canSignMaster` 的一致性由表驱动测试钉住。
  switch (source.kind) {
    case "localSeed":
    case "importedKey":
      return adapters.local({ address, source });
  }
}

export function createMasterSignerProvider(adapters: MasterSignerAdapters): MasterSignerProvider {
  return {
    masterFor(account) {
      const master = signerFor(adapters, account);
      if (master === null) return null;
      return normalizeAddress(master.address) === normalizeAddress(account.address) ? master : null;
    },
  };
}
