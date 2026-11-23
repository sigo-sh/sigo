/**
 * 切换账户一实例语义（ADR-0177 / SIGLA-1488，原型场景 ⑧）整机测试：真 `accountSwitcher` + 真 `AuthSession`
 * + fake 金库（确认档 master / 静默档 agent）+ 按地址分账的 fake HyperCore。
 *
 * 壳装配照 mobile `MobileAccountProvider` 写成一个纯函数：活跃账户经 `MasterSignerProvider` 产 master、
 * 能持 agent 的来源每 master 一个金库 agent 源、本机没有 master 的来源（关联桌面）以 `masterAddress` 给账户地址；
 * 切换中身份未定 ⇒ 不认证。切换命令的 `invalidateSession` 就是 `session.disconnect`。
 *
 * 「一账户一实例」= 切换是会话的实例边界：旧账户在途连签作废（在途调用方拿 false、原生确认面晚回的签名丢弃、之后
 * 的提交一律不再发出），新账户的就绪态只从链上（`extraAgents` / `maxBuilderFee`）重查，不沿用旧账户的任何本地裁决。
 * 本地钱包 master 走原生确认面 + 原子批签（SIGLA-1504）：fake 金库没有确认面，`holdConfirmations` 让
 * `confirmAndSign` 挂住，模拟「原生确认面亮着」。
 */
import { verifyTypedData } from "viem";
import { describe, expect, it, vi } from "vitest";

import {
  asAddress,
  NetworkConfig,
  normalizeAddress,
  type Address,
  type SigningWallet,
} from "@sigla/shared-kernel";
import type { TypedDataPayload } from "@sigla/wallet";
import { createFakeKeyVault, type FakeKeyVault } from "@sigla/wallet/testing";

import { MOBILE_AGENT_NAME } from "../domain/agentAuthorization";
import { sessionAccountAddress } from "../domain/onboarding";
import { canHoldAgent } from "../domain/saved-accounts/accountSource";
import { deriveTradingGateKind } from "../domain/tradingReadiness";
import { createVaultAgentSourceWith } from "../infrastructure/key-vault/vaultAgentKeyCustody";
import { createVaultMasterWallet } from "../infrastructure/key-vault/vaultMasterWallet";
import type { AgentSource } from "./agentSource";
import type { OnboardingExchangeFactory, OnboardingInfoSource, SessionWallet } from "./authPorts";
import { createAuthSession, type AuthSession } from "./AuthSession";
import { createMasterSignerProvider } from "./master-signing/masterSignerProvider";
import { createAccountSwitcher, type AccountSwitcher } from "./saved-accounts/accountSwitcher";
import { createSavedAccountRegistry } from "./saved-accounts/savedAccountRegistry";

// shared-kernel 不再导出网络单例（ADR-0323 §3）：测试自持实例，缺省网同旧单例（mainnet）。
const networkConfig = new NetworkConfig(null);

const NOW = 1_700_000_000_000;
const BUILDER = networkConfig.getBuilderAddress();
const BUILDER_FEE = networkConfig.getBuilderFeeTenthsOfBp();
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function hlSigningTier(typedData: TypedDataPayload) {
  if (typedData.primaryType === "Agent") return "silent" as const;
  if (typedData.primaryType.startsWith("HyperliquidTransaction:")) return "confirmed" as const;
  return undefined;
}

function userSignedAction(primaryType: string, fields: Record<string, string>, nonce: number) {
  return {
    domain: {
      name: "HyperliquidSignTransaction",
      version: "1",
      chainId: networkConfig.getChainId(),
      verifyingContract: "0x0000000000000000000000000000000000000000" as Address,
    },
    types: {
      [`HyperliquidTransaction:${primaryType}`]: [
        { name: "hyperliquidChain", type: "string" },
        ...Object.keys(fields).map((name) => ({ name, type: "string" })),
        { name: "nonce", type: "uint64" },
      ],
    },
    primaryType: `HyperliquidTransaction:${primaryType}`,
    message: { hyperliquidChain: "Testnet", ...fields, nonce },
  };
}

interface AccountChainState {
  agents: Array<{ address: string; name: string; validUntil: number | null }>;
  approvedBuilders: Address[];
  maxBuilderFeeTenthsOfBp: number;
}

/**
 * 按地址分账的 HyperCore：`/info` 按 `user` 读该账户的链上态；`/exchange` 先让 master 真签一份（验签取签名人），
 * 再写回签名人那个账户。`holdAfterApproveAgent` = approveAgent 落链后 HL 的应答挂住（模拟慢应答：签名已交出、
 * 结果未回）。
 */
function fakeHyperCore() {
  const accounts = new Map<string, AccountChainState>();
  const signed: Array<{ primaryType: string; signer: Address }> = [];
  let hold: Promise<void> | null = null;
  const of = (user: string): AccountChainState => {
    const key = normalizeAddress(asAddress(user));
    let state = accounts.get(key);
    if (!state) {
      state = { agents: [], approvedBuilders: [], maxBuilderFeeTenthsOfBp: 0 };
      accounts.set(key, state);
    }
    return state;
  };
  const info: OnboardingInfoSource = {
    userRole: () => Promise.resolve({ role: "user" }),
    userToMultiSigSigners: () => Promise.resolve(null),
    approvedBuilders: ({ user }) => Promise.resolve(of(user).approvedBuilders),
    maxBuilderFee: ({ user }) => Promise.resolve(of(user).maxBuilderFeeTenthsOfBp),
    extraAgents: ({ user }) => Promise.resolve(of(user).agents),
  };
  const sign = async (wallet: SigningWallet, typedData: ReturnType<typeof userSignedAction>) => {
    const [signer] = await wallet.getAddresses();
    const signature = await wallet.signTypedData(typedData);
    if (!signer || !(await verifyTypedData({ ...typedData, address: signer, signature }))) {
      throw new Error("bad master signature");
    }
    signed.push({
      primaryType: typedData.primaryType,
      signer: normalizeAddress(asAddress(signer)),
    });
    return signer;
  };
  const exchangeFactory: OnboardingExchangeFactory = ({ wallet, nonceManager }) => ({
    approveAgent: async ({ agentAddress, agentName }) => {
      const signer = await sign(
        wallet,
        userSignedAction(
          "ApproveAgent",
          { agentAddress, agentName: agentName ?? "" },
          nonceManager(),
        ),
      );
      const [, name = "", validUntil] = /^(.+) valid_until (\d+)$/.exec(agentName ?? "") ?? [];
      const state = of(signer);
      state.agents = [
        ...state.agents.filter((agent) => agent.name !== name),
        { address: agentAddress, name, validUntil: validUntil ? Number(validUntil) : null },
      ];
      if (hold) await hold;
    },
    approveBuilderFee: async ({ maxFeeRate, builder }) => {
      const signer = await sign(
        wallet,
        userSignedAction("ApproveBuilderFee", { maxFeeRate, builder }, nonceManager()),
      );
      const state = of(signer);
      state.approvedBuilders = [BUILDER];
      state.maxBuilderFeeTenthsOfBp = BUILDER_FEE;
    },
  });
  return {
    info,
    exchangeFactory,
    signed,
    of,
    holdAfterApproveAgent() {
      let release!: () => void;
      hold = new Promise<void>((resolve) => (release = resolve));
      return () => {
        hold = null;
        release();
      };
    },
  };
}

/** 一台装了 mobile 签名栈的设备：已保存账户 + 切换命令 + 一个 AuthSession，装配照 `MobileAccountProvider`。 */
async function device(accounts: ReadonlyArray<{ readonly kind: "localSeed" }>) {
  const fakeVault: FakeKeyVault = createFakeKeyVault({ requiredTier: hlSigningTier });
  // `confirmAndSign` 可被挂住（= 原生确认面亮着、用户还没拍板）。
  let confirmationHold: Promise<void> | null = null;
  let confirmationsPending = 0;
  const keyVault: FakeKeyVault = {
    ...fakeVault,
    async confirmAndSign(address, batch) {
      if (confirmationHold) {
        confirmationsPending += 1;
        await confirmationHold;
        confirmationsPending -= 1;
      }
      return fakeVault.confirmAndSign(address, batch);
    },
  };
  const core = fakeHyperCore();
  const index = new Map<string, string>();
  const registry = createSavedAccountRegistry({
    store: { load: () => undefined, save: () => undefined },
    now: () => NOW,
  });
  const masters = new Map<string, SessionWallet>();
  for (let n = 0; n < accounts.length; n += 1) {
    const created = await keyVault.createMnemonic();
    masters.set(
      created.address,
      createVaultMasterWallet(keyVault, created.address, {
        label: "Sigla wallet",
        chainId: networkConfig.getChainId(),
        transactions: {
          readSenderState: () => Promise.reject(new Error("no chain reads in onboarding")),
          estimateGas: () => Promise.reject(new Error("no chain reads in onboarding")),
          broadcast: () => Promise.reject(new Error("no broadcasts in onboarding")),
        },
      }),
    );
    registry.add({
      address: created.address,
      source: { kind: "localSeed", vaultId: created.vaultId, index: 0 },
    });
  }

  const session: AuthSession = createAuthSession(networkConfig, {
    info: core.info,
    exchangeFactory: core.exchangeFactory,
    now: () => NOW,
    agentName: MOBILE_AGENT_NAME,
  });
  const signers = createMasterSignerProvider({
    local: ({ address }) => masters.get(address) ?? null,
  });
  const switcher: AccountSwitcher = createAccountSwitcher({
    registry,
    invalidateSession: session.disconnect,
  });

  // 每 master 一个金库 agent 源（壳按 master 重建：新源从持久化槽位重读，不继承旧源的任何内存态）。
  const agentSourceFor = (master: Address): Promise<AgentSource> =>
    createVaultAgentSourceWith({
      keyVault,
      index: {
        get: (key) => Promise.resolve(index.get(key) ?? null),
        set: (key, address) => Promise.resolve(void index.set(key, address)),
        remove: (key) => Promise.resolve(void index.delete(key)),
      },
      network: "testnet",
      masterAddress: master,
      chainId: networkConfig.getChainId(),
    });

  /** 切换 / 添加之后壳的那一轮装配（`MobileAccountProvider` 的两个 effect）。 */
  async function assemble(): Promise<void> {
    const account = switcher.publishedAccount();
    if (account === undefined) {
      session.setAgentSource(null);
      session.setInputs({
        providerReady: false,
        authenticated: false,
        masterWallet: null,
      });
      return;
    }
    session.setAgentSource(
      canHoldAgent(account.source) ? await agentSourceFor(account.address) : null,
    );
    session.setInputs({
      providerReady: true,
      authenticated: true,
      masterWallet: signers.masterFor(account),
    });
    await flush();
  }

  // 每一帧会话快照都记下「会话对着谁 / 此刻发布的活跃账户是谁」：两者不符就是「新头像 + 旧状态」帧。
  const frames: Array<{ session: Address | null; published: Address | undefined }> = [];
  session.subscribe(() =>
    frames.push({
      session: sessionAccountAddress(session.getSnapshot().state),
      published: switcher.publishedAccount()?.address,
    }),
  );

  const saved = registry.snapshot().accounts;
  const gateKind = () => deriveTradingGateKind(session.getSnapshot().state);
  /** 原生确认面上真正签出的批（挂住期间不算）。 */
  const masterSigns = (address: Address) =>
    fakeVault.callsOf("confirmAndSign").filter((call) => call.address === address);
  const holdConfirmations = () => {
    let release!: () => void;
    confirmationHold = new Promise<void>((resolve) => (release = resolve));
    return () => {
      confirmationHold = null;
      release();
    };
  };
  const confirmationShowing = () => confirmationsPending > 0;

  return {
    session,
    switcher,
    keyVault,
    core,
    saved,
    assemble,
    frames,
    gateKind,
    masterSigns,
    holdConfirmations,
    confirmationShowing,
  };
}

async function switchAndAssemble(env: Awaited<ReturnType<typeof device>>, to: Address) {
  const switching = env.switcher.switchTo(to);
  await env.assemble(); // 切换中：身份未定
  await switching;
  await env.assemble();
}

/** 新身份帧：会话对着的账户只能是此刻发布的活跃账户（或还没有账户）。 */
function expectNoStaleFrames(
  frames: ReadonlyArray<{ session: Address | null; published: Address | undefined }>,
) {
  for (const frame of frames) {
    if (frame.session === null) continue;
    expect(frame.session).toBe(frame.published);
  }
}

describe("AuthSession × 账户切换：一账户一实例（SIGLA-1488）", () => {
  it("原生确认面亮着时切到另一个可签账户 ⇒ 在途 enableTrading 返回 false，晚回的签名丢弃、不提交", async () => {
    const env = await device([{ kind: "localSeed" }, { kind: "localSeed" }]);
    const [local, other] = env.saved.map((account) => account.address);
    if (!local || !other) throw new Error("expected two local accounts");
    await switchAndAssemble(env, local);
    expect(env.session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      masterAddress: local,
      missing: ["agent", "builderFee"],
    });

    const release = env.holdConfirmations();
    const operation = env.session.enableTrading();
    await vi.waitFor(() => expect(env.confirmationShowing()).toBe(true));

    await switchAndAssemble(env, other);
    await expect(operation).resolves.toBe(false);

    // 用户在原生确认面上晚一步点了确认：签名回来了，但连签已作废，不提交上链。
    release();
    await flush();
    await flush();
    expect(env.masterSigns(local)).toHaveLength(1);
    expect(env.core.signed).toEqual([]);
    expect(env.masterSigns(other)).toEqual([]);

    // 新账户的会话对着自己的 master，就绪态从链上重查。
    expect(env.session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      masterAddress: other,
      missing: ["agent", "builderFee"],
    });
    expectNoStaleFrames(env.frames);
  });

  it("首签已提交、HL 应答未回时切到另一个可签账户 ⇒ 第二签（builder fee）不再提交，新账户的 master 也不被借去签；切回以链上为准", async () => {
    const env = await device([{ kind: "localSeed" }, { kind: "localSeed" }]);
    const [local, other] = env.saved.map((account) => account.address);
    if (!local || !other) throw new Error("expected two local accounts");
    await switchAndAssemble(env, local);

    const release = env.core.holdAfterApproveAgent();
    const operation = env.session.enableTrading();
    await vi.waitFor(() => expect(env.core.signed).toHaveLength(1));

    await switchAndAssemble(env, other);
    await expect(operation).resolves.toBe(false);
    release();
    await flush();
    await flush();

    // 旧实例的后续提交一律不发出：整批签名里只有 ApproveAgent 上了链，新账户的 master 一次都没被动用。
    expect(env.core.signed).toEqual([
      { primaryType: "HyperliquidTransaction:ApproveAgent", signer: local },
    ]);
    expect(env.masterSigns(other)).toEqual([]);
    expect(env.session.getSnapshot().enable).toEqual({
      pending: false,
      step: null,
      phase: null,
      error: null,
    });
    expect(env.session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      masterAddress: other,
      missing: ["agent", "builderFee"],
    });

    // 切回：按链上重查——agent 已在 extraAgents 里（金库槽位也还挂着那把），只缺 fee。
    await switchAndAssemble(env, local);
    const agentOnChain = env.core.of(local).agents[0]?.address;
    expect(env.session.getSnapshot().state).toEqual({
      kind: "NeedsApproval",
      masterAddress: local,
      missing: ["builderFee"],
      agentAddress: agentOnChain,
      builderFeeApprovedTenthsOfBp: 0,
    });
    expect(env.gateKind()).toBe("NeedsEnableTrading");
    expectNoStaleFrames(env.frames);
  });

  it("切到链上已就绪的另一个本地账户 ⇒ 直接 Ready（extraAgents 有它的 sigla-mobile、fee 已批），不重签", async () => {
    const env = await device([{ kind: "localSeed" }, { kind: "localSeed" }]);
    const [first, second] = env.saved.map((account) => account.address);
    if (!first || !second) throw new Error("expected two local accounts");

    // 先把第二个账户开好交易。
    await switchAndAssemble(env, second);
    await expect(env.session.enableTrading()).resolves.toBe(true);
    const readyAgent = env.session.getSnapshot().agentWallet?.address;
    expect(env.session.getSnapshot().state.kind).toBe("Ready");

    await switchAndAssemble(env, first);
    expect(env.session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      masterAddress: first,
      missing: ["agent", "builderFee"],
    });

    const signedBefore = env.core.signed.length;
    await switchAndAssemble(env, second);
    expect(env.session.getSnapshot().state).toEqual({
      kind: "Ready",
      masterAddress: second,
      agentAddress: readyAgent,
      builderFeeApprovedTenthsOfBp: BUILDER_FEE,
    });
    expect(env.core.signed).toHaveLength(signedBefore);
    expectNoStaleFrames(env.frames);
  });

  it("离开期间 agent 在链上被摘掉（桌面撤销 / 被别的设备顶替）⇒ 切回不沿用旧 Ready，落 NeedsApproval", async () => {
    const env = await device([{ kind: "localSeed" }, { kind: "localSeed" }]);
    const [local, other] = env.saved.map((account) => account.address);
    if (!local || !other) throw new Error("expected two local accounts");
    await switchAndAssemble(env, local);
    await expect(env.session.enableTrading()).resolves.toBe(true);
    expect(env.session.getSnapshot().state.kind).toBe("Ready");

    await switchAndAssemble(env, other);
    env.core.of(local).agents = [];

    await switchAndAssemble(env, local);
    expect(env.session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      masterAddress: local,
      missing: ["agent"],
      builderFeeApprovedTenthsOfBp: BUILDER_FEE,
    });
    expect(env.gateKind()).toBe("NeedsEnableTrading");
    expectNoStaleFrames(env.frames);
  });
});
