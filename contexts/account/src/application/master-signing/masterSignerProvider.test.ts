/**
 * `MasterSignerProvider` → AuthSession（SIGLA-1481 AC：`AuthSessionInputs` 可按
 * `AccountSource` 装配 master（含 null）而不分支）。
 *
 * 测试面 = 公共接口：两种来源各走一遍**同一行**装配代码，断言 AuthSession 快照里的 master 恰为 provider 给出的那个
 * （无 master 的来源落 `Preparing`、不退化成 SignedOut）；分派与 `canSignMaster` 一致。
 */
import { describe, expect, it } from "vitest";

import { asAddress, NetworkConfig, type Address } from "@sigla/shared-kernel";

import {
  ACCOUNT_SOURCE_KINDS,
  canSignMaster,
  type AccountSource,
} from "../../domain/saved-accounts/accountSource";
import type { WalletCustody } from "../../domain/walletCapabilities";
import type { AuthSessionInputs, OnboardingInfoSource, SessionWallet } from "../authPorts";
import { createAuthSession } from "../AuthSession";
import {
  createMasterSignerProvider,
  type MasterSignerAdapters,
  type MasterSignerRequest,
} from "./masterSignerProvider";

// shared-kernel 不再导出网络单例（ADR-0323 §3）：测试自持实例，缺省网同旧单例（mainnet）。
const networkConfig = new NetworkConfig(null);

const ACCOUNT = asAddress("0x" + "a".repeat(40));
const OTHER = asAddress("0x" + "c".repeat(40));
const VAULT = asAddress("0x" + "d".repeat(40));

const SOURCES: Record<AccountSource["kind"], AccountSource> = {
  localSeed: { kind: "localSeed", vaultId: VAULT, index: 2 },
  importedKey: { kind: "importedKey", vaultId: VAULT },
};

function mkWallet(address: Address, custody: WalletCustody): SessionWallet {
  return {
    address,
    custody,
    label: custody,
    getEthereumProvider: () => Promise.resolve({ request: () => Promise.resolve(null) }),
    switchChain: () => Promise.resolve(),
  };
}

/** 适配器按账户地址产本地托管的签名器，并记下收到的请求。 */
function recordingAdapters() {
  const calls: Array<{ adapter: keyof MasterSignerAdapters; request: MasterSignerRequest }> = [];
  const adapters: MasterSignerAdapters = {
    local: (request) => {
      calls.push({ adapter: "local", request });
      return mkWallet(request.address, "local");
    },
  };
  return { adapters, calls };
}

// 链上读永不返回：本文件只看「装配后 master 是谁」，不推进到链上裁决。
const pending = <T>() => new Promise<T>(() => undefined);
const neverResolvingInfo: OnboardingInfoSource = {
  userRole: pending,
  userToMultiSigSigners: pending,
  approvedBuilders: pending,
  maxBuilderFee: pending,
  extraAgents: pending,
};

function mkSession() {
  return createAuthSession(networkConfig, {
    info: neverResolvingInfo,
    exchangeFactory: () => ({
      approveAgent: () => Promise.resolve(),
      approveBuilderFee: () => Promise.resolve(),
    }),
    agentSource: null,
  });
}

/** 壳的装配：对任何来源都是这一行，没有按来源 / 托管形态的分支。 */
function inputsFor(master: SessionWallet | null): AuthSessionInputs {
  return {
    providerReady: true,
    authenticated: true,
    masterWallet: master,
  };
}

describe("MasterSignerProvider —— 按来源分派", () => {
  it.each(ACCOUNT_SOURCE_KINDS)("%s：有 master ⇔ canSignMaster", (kind) => {
    const { adapters } = recordingAdapters();
    const master = createMasterSignerProvider(adapters).masterFor({
      address: ACCOUNT,
      source: SOURCES[kind],
    });
    expect(master !== null).toBe(canSignMaster(SOURCES[kind]));
  });

  it("localSeed / importedKey 同走 local 适配器，适配器收到原样的来源与地址", () => {
    const { adapters, calls } = recordingAdapters();
    const provider = createMasterSignerProvider(adapters);
    provider.masterFor({ address: ACCOUNT, source: SOURCES.localSeed });
    provider.masterFor({ address: ACCOUNT, source: SOURCES.importedKey });
    expect(calls).toEqual([
      { adapter: "local", request: { address: ACCOUNT, source: SOURCES.localSeed } },
      { adapter: "local", request: { address: ACCOUNT, source: SOURCES.importedKey } },
    ]);
  });

  it("适配器暂时给不出（句柄未就绪）⇒ null", () => {
    const provider = createMasterSignerProvider({ local: () => null });
    expect(provider.masterFor({ address: ACCOUNT, source: SOURCES.localSeed })).toBeNull();
  });

  it("适配器给出的地址与账户不符 ⇒ null（绝不拿别的 master 签）；大小写差异不算不符", () => {
    const wrong = createMasterSignerProvider({ local: () => mkWallet(OTHER, "local") });
    expect(wrong.masterFor({ address: ACCOUNT, source: SOURCES.importedKey })).toBeNull();

    const upper = mkWallet(asAddress("0x" + "A".repeat(40)), "local");
    const mixedCase = createMasterSignerProvider({ local: () => upper });
    expect(mixedCase.masterFor({ address: ACCOUNT, source: SOURCES.importedKey })).toBe(upper);
  });
});

describe("按 AccountSource 装配 AuthSessionInputs（不分支）", () => {
  it.each(ACCOUNT_SOURCE_KINDS)("%s：快照 master = provider 给出的那个", (kind) => {
    const { adapters } = recordingAdapters();
    const provider = createMasterSignerProvider(adapters);
    const session = mkSession();

    const master = provider.masterFor({ address: ACCOUNT, source: SOURCES[kind] });
    session.setInputs(inputsFor(master));

    const snapshot = session.getSnapshot();
    expect(snapshot.masterWallet).toBe(master);
    // 有 master ⇒ 去链上解析；无 master（适配器暂时给不出）⇒ Preparing。
    expect(snapshot.state.kind).toBe(master === null ? "Preparing" : "Resolving");
  });

  it("切换账户：importedKey → 句柄未就绪 → localSeed，master 跟着换、无 master 时不残留旧 master", () => {
    const { adapters } = recordingAdapters();
    const provider = createMasterSignerProvider(adapters);
    const notReady = createMasterSignerProvider({ local: () => null });
    const session = mkSession();

    const imported = provider.masterFor({ address: ACCOUNT, source: SOURCES.importedKey });
    session.setInputs(inputsFor(imported));
    expect(session.getSnapshot().masterWallet).toBe(imported);

    session.setInputs(inputsFor(notReady.masterFor({ address: OTHER, source: SOURCES.localSeed })));
    expect(session.getSnapshot().masterWallet).toBeNull();

    const local = provider.masterFor({ address: OTHER, source: SOURCES.localSeed });
    session.setInputs(inputsFor(local));
    expect(session.getSnapshot().masterWallet).toBe(local);
  });
});
