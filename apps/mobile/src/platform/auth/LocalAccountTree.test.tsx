import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SavedAccountEntry } from "@sigla/account";
import { asAddress } from "@sigla/shared-kernel";

import type { ReadIdentity } from "./readIdentityContext";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("../feedback/feedback", () => ({ notify: vi.fn() }));
vi.mock("./legacyAgentKeys", () => ({ purgeLegacyAgentKeys: () => Promise.resolve() }));
vi.mock("./accountSwitch", () => ({
  accountSwitcher: { remove: vi.fn(), state: () => ({ phase: "idle" }) },
  registerSessionInvalidator: () => () => undefined,
  useAccountSwitchState: () => ({ phase: "idle" }),
}));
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
    vaultTransactionGateway: {
      readSenderState: () => Promise.reject(new Error("no chain in unit tests")),
      estimateGas: () => Promise.reject(new Error("no chain in unit tests")),
      broadcast: () => Promise.reject(new Error("no chain in unit tests")),
    },
  };
});

const LOCAL = asAddress("0x5555555555555555555555555555555555555555");

// 已保存账户在模块求值期同步读 KV 并缓存：每例重载模块图（含 KV 替身），用例之间不串账户。
beforeEach(() => {
  vi.resetModules();
});

async function renderTree(seed?: SavedAccountEntry) {
  // 账户 context 与账户树须同一份模块实例（重载后静态 import 的那份已是旧的）。
  const { useAccountContext } = await import("@sigla/account");
  const { savedAccountRegistry } = await import("./activeAccountStore");
  const { LocalAccountTree } = await import("./LocalAccountTree");
  const { useReadIdentity } = await import("./readIdentityContext");
  if (seed !== undefined) savedAccountRegistry.add(seed);
  const seen: {
    identity: ReadIdentity | null;
    state: string | undefined;
    master: { address: string; custody: string } | null;
  } = { identity: null, state: undefined, master: null };
  function Probe() {
    const account = useAccountContext();
    seen.identity = useReadIdentity();
    seen.state = account.state.kind;
    seen.master = account.masterWallet;
    return createElement("Probe");
  }
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <LocalAccountTree>
        <Probe />
      </LocalAccountTree>,
    ),
  );
  await act(async () => renderer.unmount());
  return seen;
}

// mobile 只有内置钱包（ADR-0182）：账户树只认本机账户记录 + 金库。
describe("LocalAccountTree", () => {
  // 单跑约 2s（resetModules + 动态 import 账户树）。全量套件并行时会顶过 vitest 默认 5s。
  it("本机无账户 ⇒ 读身份确已未登录、AuthSession 落 SignedOut（首次使用可进）", async () => {
    const seen = await renderTree();

    expect(seen.identity?.status).toBe("unauthenticated");
    expect(seen.state).toBe("SignedOut");
  }, 15_000);

  it("活跃账户是本地助记词账户 ⇒ live 身份 + 本地 master 句柄可签", async () => {
    const seen = await renderTree({
      address: LOCAL,
      source: { kind: "localSeed", vaultId: LOCAL, index: 0 },
    });

    expect(seen.identity).toMatchObject({
      status: "authenticated",
      address: LOCAL,
      provenance: "live",
    });
    expect(seen.master).toMatchObject({ address: LOCAL, custody: "local" });
  });
});
