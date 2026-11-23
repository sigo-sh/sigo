import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAccountContext, type SessionState } from "@sigla/account";
import { createVaultAgentSourceWith, forgetVaultAgentKeysWith } from "@sigla/account/shell";
import { asAddress } from "@sigla/shared-kernel";
import type { FakeKeyVault } from "@sigla/wallet/testing";

import { platformRuntime } from "../../boot/platformRuntime";
import { agentKeyIndex, keyVault } from "../key-vault/keyVault";
import { MobileAccountProvider } from "./MobileAccountProvider";
import { ReadIdentityContext, type ReadIdentity } from "./readIdentityContext";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const LOCAL = "0x4444444444444444444444444444444444444444";

const mocks = vi.hoisted(() => ({
  notify: vi.fn(),
  remove: vi.fn((_address: string) => Promise.resolve()),
  accounts: { accounts: [] as unknown[], activeAddress: undefined as string | undefined },
}));

vi.mock("../feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("./activeAccountStore", async (original) => ({
  ...(await original<typeof import("./activeAccountStore")>()),
  activeAccountStore: {
    accounts: () => mocks.accounts,
    subscribe: () => () => undefined,
  },
}));
// 原生金库换成 wallet 的内存 fake；槽位索引走 kv-store 替身，`failNextGet` 模拟本机存储读失败。
vi.mock("../key-vault/keyVault", async () => {
  const { createFakeKeyVault } = await import("@sigla/wallet/testing");
  const { Storage } = await import("expo-sqlite/kv-store");
  const index = {
    failNextGet: null as Error | null,
    get(key: string) {
      const failure = index.failNextGet;
      index.failNextGet = null;
      return failure ? Promise.reject(failure) : Storage.getItem(key);
    },
    set: (key: string, address: string) => Storage.setItem(key, address),
    remove: (key: string) => Storage.removeItem(key),
  };
  return {
    keyVault: createFakeKeyVault(),
    agentKeyIndex: index,
    vaultTransactionGateway: {
      readSenderState: () => Promise.reject(new Error("no chain in unit tests")),
      estimateGas: () => Promise.reject(new Error("no chain in unit tests")),
      broadcast: () => Promise.reject(new Error("no chain in unit tests")),
    },
  };
});
vi.mock("./legacyAgentKeys", () => ({ purgeLegacyAgentKeys: () => Promise.resolve() }));
vi.mock("./accountSwitch", () => ({
  accountSwitcher: { remove: mocks.remove, state: () => ({ phase: "idle" }) },
  registerSessionInvalidator: () => () => undefined,
  useAccountSwitchState: () => ({ phase: "idle" }),
}));

/** 活跃账户 = 本机助记词派生账户（金库 master + 金库 agent）。 */
function activeLocalAccount() {
  mocks.accounts = {
    accounts: [
      {
        address: LOCAL,
        source: { kind: "localSeed", vaultId: LOCAL, index: 0 },
        addedAt: 1,
        lastUsedAt: 1,
      },
    ],
    activeAddress: LOCAL,
  };
}

function fakeVault(): FakeKeyVault {
  return keyVault as unknown as FakeKeyVault;
}

function authed(provenance: "restored" | "live"): ReadIdentity {
  return { status: "authenticated", address: LOCAL, loginMethod: "localWallet", provenance };
}

beforeEach(() => {
  mocks.accounts = { accounts: [], activeAddress: undefined };
});

// providerReady 判据（SIGLA-1541）：无账户时只看读身份是否**确已**未登录，不读任何 SDK 就绪态。
describe("MobileAccountProvider — 无账户时的就绪判据", () => {
  async function stateFor(identity: ReadIdentity): Promise<string | undefined> {
    let stateKind: string | undefined;
    function Probe() {
      stateKind = useAccountContext().state.kind;
      return createElement("Probe");
    }
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <ReadIdentityContext.Provider value={identity}>
          <MobileAccountProvider>
            <Probe />
          </MobileAccountProvider>
        </ReadIdentityContext.Provider>,
      ),
    );
    await act(async () => renderer.unmount());
    return stateKind;
  }

  it("确已未登录 ⇒ SignedOut：首次使用直接可进", async () => {
    expect(await stateFor({ status: "unauthenticated", address: undefined })).toBe("SignedOut");
  });

  it("身份未定 ⇒ Initializing，不落 SignedOut", async () => {
    expect(await stateFor({ status: "loading", address: undefined })).toBe("Initializing");
  });

  it("非 live 身份（签名栈不吃）⇒ Initializing，不闪 SignedOut", async () => {
    activeLocalAccount();
    expect(await stateFor(authed("restored"))).toBe("Initializing");
  });
});

describe("MobileAccountProvider", () => {
  // 🔒 签名栈隔离（SIGLA-823 / ADR-0141 决策 4）：非 live 身份只走读路径。两例只差 `provenance`。
  async function capture(identity: ReadIdentity) {
    const captured: {
      masterWallet: { address: string; custody: string } | null;
    } = { masterWallet: null };
    function Probe() {
      const account = useAccountContext();
      captured.masterWallet = account.masterWallet;
      return createElement("Probe");
    }
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <ReadIdentityContext.Provider value={identity}>
          <MobileAccountProvider>
            <Probe />
          </MobileAccountProvider>
        </ReadIdentityContext.Provider>,
      ),
    );
    await act(async () => renderer.unmount());
    return captured;
  }

  it("restored → 金库 master 不被选取", async () => {
    activeLocalAccount();
    expect((await capture(authed("restored"))).masterWallet).toBeNull();
  });

  it("live → 同样的本地账户才被选取为 master（对照组）", async () => {
    activeLocalAccount();
    const captured = await capture(authed("live"));
    expect(captured.masterWallet).toMatchObject({ address: LOCAL, custody: "local" });
  });
});

// 槽位读失败（本机存储不可用）不再永卡 Resolving——错误经 refreshError 可见，refresh 重试。
describe("MobileAccountProvider — agent 槽位读失败", () => {
  it("读失败 ⇒ refreshError 可见；refresh 重新读金库与索引，成功后清错", async () => {
    activeLocalAccount();
    (agentKeyIndex as unknown as { failNextGet: Error | null }).failNextGet = new Error(
      "kv unavailable",
    );

    const seen: { error: Error | null; refresh: (() => Promise<void>) | null } = {
      error: null,
      refresh: null,
    };
    function Probe() {
      const account = useAccountContext();
      seen.error = account.refreshError;
      seen.refresh = account.refresh;
      return createElement("Probe");
    }
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <ReadIdentityContext.Provider value={authed("live")}>
          <MobileAccountProvider>
            <Probe />
          </MobileAccountProvider>
        </ReadIdentityContext.Provider>,
      ),
    );

    expect(seen.error?.message).toBe("kv unavailable");

    await act(async () => {
      await seen.refresh?.();
    });

    expect(seen.error).toBeNull();
    await act(async () => renderer.unmount());
  });

  it("登出 = 经账户切换命令从本设备移除活跃账户（agent key / 落位归命令编排）", async () => {
    mocks.remove.mockClear();
    activeLocalAccount();

    let logout: (() => Promise<void>) | null = null;
    function Probe() {
      logout = useAccountContext().logout;
      return createElement("Probe");
    }
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <MobileAccountProvider>
          <Probe />
        </MobileAccountProvider>,
      ),
    );
    await act(async () => {
      await logout?.();
    });

    expect(mocks.remove).toHaveBeenCalledWith(LOCAL);
    await act(async () => renderer.unmount());
  });
});

describe("MobileAccountProvider — 已开通交易的 agent 槽位", () => {
  it("槽位里没有 agent ⇒ 离开 Initializing，不把「还没开通」报成读密钥失败", async () => {
    activeLocalAccount();
    await forgetVaultAgentKeysWith({
      keyVault,
      index: agentKeyIndex,
      masterAddress: asAddress(LOCAL),
    });
    const seen: { error: Error | null; state: SessionState | null; agent: unknown } = {
      error: null,
      state: null,
      agent: "unset",
    };
    function Probe() {
      const account = useAccountContext();
      seen.error = account.refreshError;
      seen.state = account.state;
      seen.agent = account.agentWallet;
      return createElement("Probe");
    }
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <ReadIdentityContext.Provider value={authed("live")}>
          <MobileAccountProvider>
            <Probe />
          </MobileAccountProvider>
        </ReadIdentityContext.Provider>,
      ),
    );

    expect(seen.agent).toBeNull();
    expect(seen.state?.kind).not.toBe("Initializing");
    expect(seen.error).toBeNull();
    await act(async () => renderer.unmount());
  });

  it("listAccounts 被确认档 SEP 拒绝时仍装上已有 agent，不卡在读密钥失败", async () => {
    activeLocalAccount();
    const existing = await (
      await createVaultAgentSourceWith({
        keyVault,
        index: agentKeyIndex,
        network: platformRuntime.network.getCurrentNetwork(),
        masterAddress: asAddress(LOCAL),
        chainId: platformRuntime.network.getChainId(),
      })
    ).provisionAgent();
    fakeVault().failNext("listAccounts", "ERR_VAULT_AUTH_FAILED", "InteractionNotAllowed");

    const seen: {
      agent: { address: string } | null;
      error: Error | null;
      state: SessionState | null;
    } = { agent: null, error: null, state: null };
    function Probe() {
      const account = useAccountContext();
      seen.agent = account.agentWallet;
      seen.error = account.refreshError;
      seen.state = account.state;
      return createElement("Probe");
    }
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <ReadIdentityContext.Provider value={authed("live")}>
          <MobileAccountProvider>
            <Probe />
          </MobileAccountProvider>
        </ReadIdentityContext.Provider>,
      ),
    );

    expect(seen.agent?.address).toBe(existing.address);
    // providerReady 被 agent 源挡住时会话停在 Initializing，门被折成 Resolving + 密钥 toast。
    expect(seen.state?.kind).not.toBe("Initializing");
    expect(seen.error?.message ?? "").not.toMatch(/listAccounts|InteractionNotAllowed/);
    await expect(fakeVault().listAccounts()).rejects.toThrow(/fake listAccounts failure/);
    await act(async () => renderer.unmount());
  });
});

describe("MobileAccountProvider — 本地账户的签名身份", () => {
  it("master = 金库确认档句柄；agent 取金库里那把", async () => {
    activeLocalAccount();
    // 上次会话已在本机金库落了这个账户的 agent（静默档 + 槽位索引）。
    const existing = await (
      await createVaultAgentSourceWith({
        keyVault,
        index: agentKeyIndex,
        network: platformRuntime.network.getCurrentNetwork(),
        masterAddress: asAddress(LOCAL),
        chainId: platformRuntime.network.getChainId(),
      })
    ).provisionAgent();

    const seen: {
      master: { address: string; custody: string } | null;
      agent: { address: string } | null;
    } = { master: null, agent: null };
    function Probe() {
      const account = useAccountContext();
      seen.master = account.masterWallet;
      seen.agent = account.agentWallet;
      return createElement("Probe");
    }
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <ReadIdentityContext.Provider value={authed("live")}>
          <MobileAccountProvider>
            <Probe />
          </MobileAccountProvider>
        </ReadIdentityContext.Provider>,
      ),
    );

    expect(seen.master).toMatchObject({ address: LOCAL, custody: "local" });
    expect(seen.agent?.address).toBe(existing.address);
    await act(async () => renderer.unmount());
  });
});
