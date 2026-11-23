/**
 * AuthSession — 唯一真聚合的整机测试（ADR-0055，承接原 OnboardingEngine.test.ts 场景并扩展）。
 *
 * 注入 fake info（可变链上态）+ fake exchange（approve 即写回链上态）+ 假 `AgentSource`，
 * 整机驱动「输入注入 → 自动 refresh → 状态迁移 → Enable Trading 连签 → Ready」全流程，
 * 不 mock 内部协作者（domain 纯函数真跑）。接口即测试面。
 *
 * master 由壳直接给定（`masterWallet`）；agent 源经 port 注入（#110）：默认装测试内的候选源
 * `candidateSource`（候选 + 供给队列，形如设备 / 金库 agent 源），「无 agent 源」用**不注**来表达。
 */
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";

import { asAddress, NetworkConfig, normalizeAddress, type Address } from "@sigla/shared-kernel";

import type { ExtraAgentInfo } from "../domain/onboarding";
import type { WalletCustody } from "../domain/walletCapabilities";
import { NoAgentSourceError, type AgentSource } from "./agentSource";
import type {
  AuthSessionInputs,
  OnboardingExchangeFactory,
  OnboardingInfoSource,
  SessionWallet,
} from "./authPorts";
import { createAuthSession, type AuthSessionDeps, type AuthSessionScheduler } from "./AuthSession";

// shared-kernel 不再导出网络单例（ADR-0323 §3）：测试自持实例，缺省网同旧单例（mainnet）。
const networkConfig = new NetworkConfig(null);

const MASTER = asAddress("0x" + "a".repeat(40));
const AGENT = asAddress("0x" + "b".repeat(40));
const MASTER_B = asAddress("0x" + "e".repeat(40));
const PROVISIONED_1 = asAddress("0x" + "1".repeat(40));
const PROVISIONED_2 = asAddress("0x" + "2".repeat(40));
const BUILDER = networkConfig.getBuilderAddress();
const BUILDER_FEE = networkConfig.getBuilderFeeTenthsOfBp();
const NOW = 1_000_000;
const DAY_MS = 86_400_000;
const AUTHORIZATION_VALID_UNTIL = NOW + 180 * DAY_MS;
const MASTER_PRIVATE_KEY = `0x${"3".repeat(64)}` as const;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((innerResolve) => {
    resolve = innerResolve;
  });
  return { promise, resolve };
}

function fakeScheduler() {
  const scheduled: Array<{
    readonly id: number;
    readonly callback: () => void;
    readonly delayMs: number;
    cancelled: boolean;
  }> = [];
  const scheduler: AuthSessionScheduler = {
    schedule: (callback, delayMs) => {
      const entry = { id: scheduled.length + 1, callback, delayMs, cancelled: false };
      scheduled.push(entry);
      return entry.id;
    },
    cancel: (handle) => {
      const entry = scheduled.find((item) => item.id === handle);
      if (entry) entry.cancelled = true;
    },
  };
  return { scheduled, scheduler };
}

function mkWallet(address: Address, custody: WalletCustody = "local"): SessionWallet {
  return {
    address,
    custody,
    label: custody === "local" ? "Local" : "Sigla App",
    getEthereumProvider: () =>
      Promise.resolve({ request: () => Promise.resolve("0x" + "1".repeat(130)) }),
    switchChain: () => Promise.resolve(),
  };
}

/** 可变 fake 链上态：exchange 的 approve 即写回，refresh 读到最新。 */
function fakeChain(
  overrides: Partial<{
    role: string;
    multiSigSigners: object | null;
    agents: Array<{ address: Address; name: string; validUntil: number | null }>;
    approvedBuilders: Address[];
    maxBuilderFeeTenthsOfBp: number;
    usedAgents: Set<string>;
    approveBuilderFeeError: Error | null;
  }> = {},
) {
  const state = {
    role: "user",
    multiSigSigners: null as object | null,
    agents: [] as Array<{ address: Address; name: string; validUntil: number | null }>,
    approvedBuilders: [] as Address[],
    maxBuilderFeeTenthsOfBp: 0,
    usedAgents: new Set<string>(),
    approveBuilderFeeError: null as Error | null,
    ...overrides,
  };
  const calls: Array<{ method: string; args: unknown }> = [];
  const info: OnboardingInfoSource = {
    userRole: () => Promise.resolve({ role: state.role }),
    userToMultiSigSigners: () => Promise.resolve(state.multiSigSigners),
    approvedBuilders: () => Promise.resolve(state.approvedBuilders),
    maxBuilderFee: () => Promise.resolve(state.maxBuilderFeeTenthsOfBp),
    extraAgents: () => Promise.resolve(state.agents),
  };
  const exchangeFactory: OnboardingExchangeFactory = () => ({
    approveAgent: (args) => {
      calls.push({ method: "approveAgent", args });
      if (state.usedAgents.has(args.agentAddress.toLowerCase())) {
        return Promise.reject(new Error("Extra agent already used."));
      }
      const authorization = args.agentName?.match(/^(.+) valid_until (\d+)$/);
      const name = authorization?.[1] ?? args.agentName ?? "";
      const validUntil = authorization?.[2] ? Number(authorization[2]) : null;
      state.agents = [
        ...state.agents.filter((agent) => agent.name !== name),
        { address: args.agentAddress, name, validUntil },
      ];
      return Promise.resolve();
    },
    approveBuilderFee: (args) => {
      calls.push({ method: "approveBuilderFee", args });
      if (state.approveBuilderFeeError) return Promise.reject(state.approveBuilderFeeError);
      if (args.maxFeeRate === "0%") {
        state.approvedBuilders = [];
        state.maxBuilderFeeTenthsOfBp = 0;
      } else {
        state.approvedBuilders = [BUILDER];
        state.maxBuilderFeeTenthsOfBp = BUILDER_FEE;
      }
      return Promise.resolve();
    },
  });
  return { state, calls, info, exchangeFactory };
}

/**
 * 测试内的候选 agent 源（形如设备 / 金库 agent 源）：`candidates` = 本源持有的 agent 签名句柄，
 * `queue` = `provisionAgent` 依次交出的地址（空 = 本用例不该走到新建），新建那把随即成为候选。
 * 选取：多个候选时优先链上 alive 的那把，否则取第一把；与 master 同址 / 已失效的不选（ADR-0045 角色纯度）。
 */
function candidateSource(
  candidates: SessionWallet[] = [],
  queue: Address[] = [],
): AgentSource & { readonly candidates: SessionWallet[] } {
  const pool = [...candidates];
  const pending = [...queue];
  const invalidated = new Set<string>();
  return {
    candidates: pool,
    selectAgent: ({ masterAddress, extraAgents, now }) => {
      const eligible = pool.filter(
        (wallet) =>
          normalizeAddress(wallet.address) !== normalizeAddress(masterAddress) &&
          !invalidated.has(normalizeAddress(wallet.address)),
      );
      const alive = new Set(
        extraAgents
          .filter((agent) => agent.validUntil > now)
          .map((agent) => normalizeAddress(agent.address)),
      );
      return (
        eligible.find((wallet) => alive.has(normalizeAddress(wallet.address))) ??
        eligible[0] ??
        null
      );
    },
    invalidateAgent: ({ agentAddress }) => {
      invalidated.add(normalizeAddress(agentAddress));
      return Promise.resolve();
    },
    provisionAgent: () => {
      const next = pending.shift();
      if (!next) return Promise.reject(new Error("本用例未排队待新建的 agent 钱包"));
      pool.push(mkWallet(next));
      return Promise.resolve({ address: next });
    },
  };
}

/** 固定交出一把 agent、没有供给能力的源：只测选取 / 授权时序的用例用。 */
function fixedAgentSource(agent: SessionWallet): AgentSource {
  return {
    selectAgent: () => agent,
    provisionAgent: () => Promise.reject(new Error("本用例不该新建 agent")),
  };
}

function mkSession(chain: ReturnType<typeof fakeChain>, deps: Partial<AuthSessionDeps> = {}) {
  return createAuthSession(networkConfig, {
    info: chain.info,
    exchangeFactory: chain.exchangeFactory,
    now: () => NOW,
    scheduler: fakeScheduler().scheduler,
    // 默认装空候选源（选不出 agent、不能新建）；需要 agent 的用例显式传 `agentSource`，「无源」传 `null`。
    agentSource: candidateSource(),
    ...deps,
  });
}

function connectedInputs(
  masterWallet: SessionWallet | null,
  extra: Partial<AuthSessionInputs> = {},
): AuthSessionInputs {
  return { providerReady: true, authenticated: true, masterWallet, ...extra };
}

/** 持有 AGENT 一把候选的源：链上已批 / 待批那把 agent 的用例用。 */
function agentSourceWithAgent(): AgentSource {
  return candidateSource([mkWallet(AGENT)]);
}

describe("AuthSession — 输入驱动的基础状态", () => {
  it("providerReady=false → Initializing；未认证 → SignedOut；认证但 master 未就绪 → Preparing", () => {
    const session = mkSession(fakeChain());
    expect(session.getSnapshot().state.kind).toBe("Initializing");

    session.setInputs({ ...connectedInputs(null), authenticated: false });
    expect(session.getSnapshot().state.kind).toBe("SignedOut");

    // 登录瞬间 authenticated 先翻 true、master 句柄尚未到位 → Preparing，
    // 绝不退化成 SignedOut 闪「Log in」（ADR-0055 Addendum）。
    session.setInputs(connectedInputs(null));
    expect(session.getSnapshot().state.kind).toBe("Preparing");
  });

  it("Ready 后同账户输入复述（新引用）与重注同一 agent 源：不离开 Ready、不重读链上", async () => {
    const chain = fakeChain();
    const reads = vi.fn();
    const info: OnboardingInfoSource = {
      userRole: (...args) => (reads("userRole"), chain.info.userRole(...args)),
      userToMultiSigSigners: (...args) => (
        reads("userToMultiSigSigners"),
        chain.info.userToMultiSigSigners(...args)
      ),
      approvedBuilders: (...args) => (
        reads("approvedBuilders"),
        chain.info.approvedBuilders(...args)
      ),
      maxBuilderFee: (...args) => (reads("maxBuilderFee"), chain.info.maxBuilderFee(...args)),
      extraAgents: (...args) => (reads("extraAgents"), chain.info.extraAgents(...args)),
    };
    const agentSource = agentSourceWithAgent();
    const session = mkSession(chain, { info, agentSource });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    chain.state.agents = [{ address: AGENT, name: "sigla", validUntil: AUTHORIZATION_VALID_UNTIL }];
    chain.state.approvedBuilders = [BUILDER];
    chain.state.maxBuilderFeeTenthsOfBp = BUILDER_FEE;
    await session.refresh();
    expect(session.getSnapshot().state.kind).toBe("Ready");
    reads.mockClear();
    const kinds: string[] = [];
    session.subscribe(() => kinds.push(session.getSnapshot().state.kind));

    session.setInputs(connectedInputs(mkWallet(MASTER)));
    session.setAgentSource(agentSource);
    await flush();

    expect(kinds.every((kind) => kind === "Ready")).toBe(true);
    expect(session.getSnapshot().state).toMatchObject({
      kind: "Ready",
      masterAddress: MASTER,
      agentAddress: AGENT,
    });
    expect(reads).not.toHaveBeenCalled();
  });

  // SIGLA-1395：授权在页外被撤销 / 降额，快照陈旧仍是 Ready；拒单后壳调 refresh()，闸必须翻转。
  it.each([
    { name: "外部撤销到 0", max: 0, builders: [] as Address[] },
    { name: "外部降额 0 < max < f", max: 10, builders: [BUILDER] },
  ])("Ready 后 $name：refresh 后闸翻成 NeedsApproval{builderFee}", async ({ max, builders }) => {
    const chain = fakeChain();
    const session = mkSession(chain, { agentSource: agentSourceWithAgent() });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    chain.state.agents = [{ address: AGENT, name: "sigla", validUntil: AUTHORIZATION_VALID_UNTIL }];
    chain.state.approvedBuilders = [BUILDER];
    chain.state.maxBuilderFeeTenthsOfBp = BUILDER_FEE;
    await session.refresh();
    expect(session.getSnapshot().state.kind).toBe("Ready");

    chain.state.approvedBuilders = builders;
    chain.state.maxBuilderFeeTenthsOfBp = max;
    expect(session.getSnapshot().state.kind).toBe("Ready"); // 不轮询：快照仍陈旧
    await session.refresh();

    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      missing: ["builderFee"],
      builderFeeApprovedTenthsOfBp: max,
    });
  });

  it("Preparing → 钱包到位后进 Resolving（登录后不闪 SignedOut）", () => {
    const session = mkSession(fakeChain());
    session.setInputs(connectedInputs(null));
    expect(session.getSnapshot().state.kind).toBe("Preparing");

    session.setInputs(connectedInputs(mkWallet(MASTER)));
    expect(session.getSnapshot().state).toEqual({ kind: "Resolving", masterAddress: MASTER });
  });

  it("master 出现 → 先 Resolving，refresh 落地 → NeedsApproval（自动触发，无需壳层编排）", async () => {
    const session = mkSession(fakeChain());
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    expect(session.getSnapshot().state).toEqual({ kind: "Resolving", masterAddress: MASTER });

    await flush();
    expect(session.getSnapshot().state).toEqual({
      kind: "NeedsApproval",
      masterAddress: MASTER,
      missing: ["agent", "builderFee"],
      agentAddress: null,
      builderFeeApprovedTenthsOfBp: 0,
    });
  });

  it("role=agent → WrongRole", async () => {
    const session = mkSession(fakeChain({ role: "agent" }));
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    expect(session.getSnapshot().state).toEqual({
      kind: "WrongRole",
      address: MASTER,
      role: "agent",
    });
  });

  it("多签用户（userRole=user 但 signers 非 null）→ WrongRole(multiSig)，不产生签名请求", async () => {
    const chain = fakeChain({ multiSigSigners: { authorizedUsers: [], threshold: 1 } });
    const session = mkSession(chain);
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    expect(session.getSnapshot().state).toEqual({
      kind: "WrongRole",
      address: MASTER,
      role: "multiSig",
    });
    expect(chain.calls).toEqual([]);
  });

  it("输入未变（同引用）→ 不重复通知订阅者", () => {
    const session = mkSession(fakeChain());
    let notified = 0;
    session.subscribe(() => {
      notified += 1;
    });
    const inputs = connectedInputs(null);
    session.setInputs(inputs);
    const after = notified;
    session.setInputs(inputs);
    expect(notified).toBe(after);
  });
});

describe("AuthSession — Enable Trading 连签", () => {
  it("并发调用复用同一个 enableTrading operation，只批准一次 agent", async () => {
    const chain = fakeChain({ approvedBuilders: [BUILDER], maxBuilderFeeTenthsOfBp: BUILDER_FEE });
    const provisionAgent = vi.fn(() => Promise.resolve({ address: PROVISIONED_1 }));
    const session = mkSession(chain, {
      agentSource: { selectAgent: () => null, provisionAgent },
    });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();

    const first = session.enableTrading();
    const second = session.enableTrading();

    expect(first).toBe(second);
    expect(session.getSnapshot().enable.pending).toBe(true);
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(provisionAgent).toHaveBeenCalledTimes(1);
    expect(chain.calls.filter((call) => call.method === "approveAgent")).toHaveLength(1);
  });

  /** 首次 approveAgent 挂住（钱包不回），之后照常走 fake 链上态。 */
  function hangFirstApproveAgent(chain: ReturnType<typeof fakeChain>) {
    const firstApprove = createDeferred<void>();
    let approveAgentCalls = 0;
    const exchangeFactory: OnboardingExchangeFactory = (deps) => {
      const exchange = chain.exchangeFactory(deps);
      return {
        ...exchange,
        approveAgent: (args) => {
          approveAgentCalls += 1;
          return approveAgentCalls === 1 ? firstApprove.promise : exchange.approveAgent(args);
        },
      };
    };
    return { exchangeFactory, firstApprove };
  }

  it("钱包挂住时登出 → 在途连签作废，重连后可重新发起；旧签名晚到不回写", async () => {
    const chain = fakeChain({ approvedBuilders: [BUILDER], maxBuilderFeeTenthsOfBp: BUILDER_FEE });
    const { exchangeFactory, firstApprove } = hangFirstApproveAgent(chain);
    const provisionAgent = vi
      .fn<AgentSource["provisionAgent"]>()
      .mockResolvedValueOnce({ address: PROVISIONED_1 })
      .mockResolvedValueOnce({ address: PROVISIONED_2 });
    const session = mkSession(chain, {
      exchangeFactory,
      agentSource: { selectAgent: () => null, provisionAgent },
    });
    const inputs = connectedInputs(mkWallet(MASTER));
    session.setInputs(inputs);
    await flush();

    const first = session.enableTrading();
    await flush();
    expect(session.getSnapshot().enable.pending).toBe(true);

    session.disconnect();
    expect(session.getSnapshot().enable.pending).toBe(false);
    await expect(first).resolves.toBe(false);

    session.setInputs(inputs);
    await flush();
    const second = session.enableTrading();
    expect(second).not.toBe(first);
    await expect(second).resolves.toBe(true);
    expect(session.getSnapshot().state.kind).toBe("Ready");

    const listener = vi.fn();
    session.subscribe(listener);
    firstApprove.resolve();
    await flush();
    expect(listener).not.toHaveBeenCalled();
    expect(session.getSnapshot().state.kind).toBe("Ready");
    expect(session.getSnapshot().enable).toEqual({
      pending: false,
      step: null,
      phase: null,
      error: null,
    });
  });

  /** 真签名的 master（固定私钥过验签）；`beforeSign(n)` 可让第 n 次签名挂住，模拟钱包不回。 */
  function signingMaster(beforeSign: (request: number) => Promise<void> = () => Promise.resolve()) {
    const account = privateKeyToAccount(MASTER_PRIVATE_KEY);
    const master = mkWallet(asAddress(account.address));
    let requests = 0;
    master.getEthereumProvider = () =>
      Promise.resolve({
        request: async ({ method, params }) => {
          if (method !== "eth_signTypedData_v4" || !Array.isArray(params)) {
            throw new Error(`Unexpected provider request: ${method}`);
          }
          requests += 1;
          await beforeSign(requests);
          return account.signTypedData(JSON.parse(String(params[1])));
        },
      });
    return master;
  }

  /** fake exchange 里真走一遍签名器（钱包 → 验签 → 相位），与 SDK 先签后提交同序。 */
  function signProbe(wallet: Parameters<OnboardingExchangeFactory>[0]["wallet"], value: number) {
    return wallet.signTypedData({
      domain: {
        name: "Exchange",
        version: "1",
        chainId: networkConfig.getChainId(),
        verifyingContract: "0x0000000000000000000000000000000000000000",
      },
      types: { Action: [{ name: "value", type: "uint256" }] },
      primaryType: "Action",
      message: { value },
    });
  }

  it("作废后钱包才回签名 → 丢弃，不提交上链", async () => {
    const walletResponds = createDeferred<void>();
    const master = signingMaster(() => walletResponds.promise);
    const submitted: string[] = [];
    let signSettled = false;
    const chain = fakeChain({ approvedBuilders: [BUILDER], maxBuilderFeeTenthsOfBp: BUILDER_FEE });
    const session = mkSession(chain, {
      agentSource: fixedAgentSource(mkWallet(AGENT)),
      exchangeFactory: ({ wallet }) => ({
        approveAgent: async () => {
          try {
            await signProbe(wallet, 1);
            submitted.push("approveAgent");
          } finally {
            signSettled = true;
          }
        },
        approveBuilderFee: async () => {
          submitted.push("approveBuilderFee");
        },
      }),
    });
    session.setInputs(connectedInputs(master));
    await flush();

    const operation = session.enableTrading();
    await flush();
    expect(session.getSnapshot().enable.phase).toBe("awaitingSignature");

    session.disconnect();
    await expect(operation).resolves.toBe(false);

    walletResponds.resolve();
    await vi.waitFor(() => expect(signSettled).toBe(true));
    expect(submitted).toEqual([]);
  });

  it("等签名时 cancelEnableTrading → 作废连签并复核链上态（已批那道不重签），晚回的签名不提交", async () => {
    const feeWalletResponds = createDeferred<void>();
    const master = signingMaster((request) =>
      request === 2 ? feeWalletResponds.promise : Promise.resolve(),
    );
    const submitted: string[] = [];
    let feeSignSettled = false;
    const chain = fakeChain();
    const session = mkSession(chain, {
      agentSource: fixedAgentSource(mkWallet(AGENT)),
      exchangeFactory: ({ wallet }) => ({
        approveAgent: async ({ agentAddress }) => {
          await signProbe(wallet, 1);
          submitted.push("approveAgent");
          chain.state.agents.push({ address: agentAddress, name: "sigla-agent", validUntil: null });
        },
        approveBuilderFee: async () => {
          try {
            await signProbe(wallet, 2);
            submitted.push("approveBuilderFee");
          } finally {
            feeSignSettled = true;
          }
        },
      }),
    });
    session.setInputs(connectedInputs(master));
    await flush();

    const operation = session.enableTrading();
    await vi.waitFor(() =>
      expect(session.getSnapshot().enable).toMatchObject({
        step: "builderFee",
        phase: "awaitingSignature",
      }),
    );

    session.cancelEnableTrading();
    await expect(operation).resolves.toBe(false);
    expect(session.getSnapshot().enable).toEqual({
      pending: false,
      step: null,
      phase: null,
      error: null,
    });
    await vi.waitFor(() =>
      expect(session.getSnapshot().state).toMatchObject({
        kind: "NeedsApproval",
        missing: ["builderFee"],
      }),
    );

    feeWalletResponds.resolve();
    await vi.waitFor(() => expect(feeSignSettled).toBe(true));
    expect(submitted).toEqual(["approveAgent"]);
  });

  it("签名已交出（submitting）时 cancelEnableTrading 无效，连签照常完成", async () => {
    const submission = createDeferred<void>();
    const chain = fakeChain({ approvedBuilders: [BUILDER], maxBuilderFeeTenthsOfBp: BUILDER_FEE });
    const session = mkSession(chain, {
      agentSource: fixedAgentSource(mkWallet(AGENT)),
      exchangeFactory: ({ wallet }) => ({
        approveAgent: async ({ agentAddress }) => {
          await signProbe(wallet, 1);
          await submission.promise;
          chain.state.agents.push({ address: agentAddress, name: "sigla-agent", validUntil: null });
        },
        approveBuilderFee: () => Promise.resolve(),
      }),
    });
    session.setInputs(connectedInputs(signingMaster()));
    await flush();

    const operation = session.enableTrading();
    await vi.waitFor(() => expect(session.getSnapshot().enable.phase).toBe("submitting"));

    session.cancelEnableTrading();
    expect(session.getSnapshot().enable.pending).toBe(true);

    submission.resolve();
    await expect(operation).resolves.toBe(true);
    expect(session.getSnapshot().state.kind).toBe("Ready");
  });

  it("在途连签期间换到另一个 master → 作废旧连签；master 短暂缺席不作废", async () => {
    const chain = fakeChain({ approvedBuilders: [BUILDER], maxBuilderFeeTenthsOfBp: BUILDER_FEE });
    const { exchangeFactory } = hangFirstApproveAgent(chain);
    const session = mkSession(chain, {
      exchangeFactory,
      agentSource: {
        selectAgent: () => null,
        provisionAgent: () => Promise.resolve({ address: PROVISIONED_1 }),
      },
    });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();

    const first = session.enableTrading();
    await flush();

    // master 句柄短暂缺席（壳层重建签名器中）：仍是同一次连签。
    session.setInputs(connectedInputs(null));
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    expect(session.getSnapshot().enable.pending).toBe(true);
    expect(session.enableTrading()).toBe(first);

    session.setInputs(connectedInputs(mkWallet(MASTER_B)));
    expect(session.getSnapshot().enable.pending).toBe(false);
    await expect(first).resolves.toBe(false);
    await flush();
    expect(session.enableTrading()).not.toBe(first);
  });

  it("最终 refresh 尚未 settle 时保持 pending，完成后才解锁", async () => {
    const chain = fakeChain({ approvedBuilders: [BUILDER], maxBuilderFeeTenthsOfBp: BUILDER_FEE });
    const postEnableRefresh =
      createDeferred<
        ReadonlyArray<{ address: Address; name: string; validUntil: number | null }>
      >();
    const originalExtraAgents = chain.info.extraAgents;
    let extraAgentReads = 0;
    const info: OnboardingInfoSource = {
      ...chain.info,
      extraAgents: (args) => {
        extraAgentReads += 1;
        return extraAgentReads === 1 ? originalExtraAgents(args) : postEnableRefresh.promise;
      },
    };
    const session = mkSession(chain, {
      info,
      agentSource: {
        selectAgent: () => null,
        provisionAgent: () => Promise.resolve({ address: PROVISIONED_1 }),
      },
    });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();

    const operation = session.enableTrading();
    await flush();
    expect(session.getSnapshot().enable.pending).toBe(true);

    postEnableRefresh.resolve(chain.state.agents);
    await expect(operation).resolves.toBe(true);
    expect(session.getSnapshot().enable.pending).toBe(false);
  });

  it("逐签 master 连续两次授权各自发布等待签名 → 提交中子相位（不切链）", async () => {
    const account = privateKeyToAccount(MASTER_PRIVATE_KEY);
    const master = mkWallet(asAddress(account.address), "phone");
    master.getEthereumProvider = () =>
      Promise.resolve({
        request: async ({ method, params }) => {
          if (method !== "eth_signTypedData_v4" || !Array.isArray(params)) {
            throw new Error(`Unexpected provider request: ${method}`);
          }
          return account.signTypedData(JSON.parse(String(params[1])));
        },
      });
    const phases: Array<unknown> = [];
    const chain = fakeChain();
    const signOperation = async (
      wallet: Parameters<OnboardingExchangeFactory>[0]["wallet"],
      value: number,
    ) => {
      await wallet.signTypedData({
        domain: {
          name: "Exchange",
          version: "1",
          chainId: networkConfig.getChainId(),
          verifyingContract: "0x0000000000000000000000000000000000000000",
        },
        types: { Action: [{ name: "value", type: "uint256" }] },
        primaryType: "Action",
        message: { value },
      });
    };
    const session = mkSession(chain, {
      agentSource: fixedAgentSource(mkWallet(AGENT)),
      exchangeFactory: ({ wallet }) => ({
        approveAgent: async ({ agentAddress }) => {
          await signOperation(wallet, 1);
          chain.state.agents.push({ address: agentAddress, name: "sigla-agent", validUntil: null });
        },
        approveBuilderFee: async () => {
          await signOperation(wallet, 2);
          chain.state.approvedBuilders = [BUILDER];
          chain.state.maxBuilderFeeTenthsOfBp = BUILDER_FEE;
        },
      }),
    });
    session.setInputs(connectedInputs(master));
    await flush();
    let lastPhaseKey: string | null = null;
    session.subscribe(() => {
      const { enable } = session.getSnapshot();
      const phaseKey = enable.phase === null ? null : `${enable.step}:${enable.phase}`;
      if (phaseKey !== null && phaseKey !== lastPhaseKey) {
        phases.push({ step: enable.step, phase: enable.phase });
      }
      lastPhaseKey = phaseKey;
    });

    const result = await session.enableTrading();
    expect(phases).toEqual([
      { step: "agent", phase: "awaitingSignature" },
      { step: "agent", phase: "submitting" },
      { step: "builderFee", phase: "awaitingSignature" },
      { step: "builderFee", phase: "submitting" },
    ]);

    expect(result).toBe(true);
    expect(session.getSnapshot().enable).toEqual({
      pending: false,
      step: null,
      phase: null,
      error: null,
    });
  });

  it("提交失败清空旧相位，重试从 awaitingSignature 重新闭环", async () => {
    const account = privateKeyToAccount(MASTER_PRIVATE_KEY);
    const master = mkWallet(asAddress(account.address), "phone");
    master.getEthereumProvider = () =>
      Promise.resolve({
        request: async ({ method, params }) => {
          if (method !== "eth_signTypedData_v4" || !Array.isArray(params)) {
            throw new Error(`Unexpected provider request: ${method}`);
          }
          return account.signTypedData(JSON.parse(String(params[1])));
        },
      });
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: NOW + 8 * DAY_MS }],
    });
    let attempt = 0;
    const session = mkSession(chain, {
      agentSource: fixedAgentSource(mkWallet(AGENT)),
      exchangeFactory: ({ wallet }) => ({
        approveAgent: () => Promise.reject(new Error("不该重复批准 agent")),
        approveBuilderFee: async () => {
          await wallet.signTypedData({
            domain: {
              name: "Exchange",
              version: "1",
              chainId: networkConfig.getChainId(),
              verifyingContract: "0x0000000000000000000000000000000000000000",
            },
            types: { Action: [{ name: "value", type: "uint256" }] },
            primaryType: "Action",
            message: { value: attempt + 1 },
          });
          attempt += 1;
          if (attempt === 1) {
            // 提交失败：重试必须从签名重新闭环（而不是沿用上一次的相位）。
            throw new Error("submit failed");
          }
          chain.state.approvedBuilders = [BUILDER];
          chain.state.maxBuilderFeeTenthsOfBp = BUILDER_FEE;
        },
      }),
    });
    session.setInputs(connectedInputs(master));
    await flush();
    const phases: string[] = [];
    session.subscribe(() => {
      const phase = session.getSnapshot().enable.phase;
      if (phase) phases.push(phase);
    });

    expect(await session.enableTrading()).toBe(false);
    expect(session.getSnapshot().enable).toMatchObject({
      pending: false,
      step: null,
      phase: null,
      error: new Error("submit failed"),
    });
    expect(await session.enableTrading()).toBe(true);
    expect(phases).toEqual(["awaitingSignature", "submitting", "awaitingSignature", "submitting"]);
  });

  it("签名拒绝后清空 operation 子相位", async () => {
    const account = privateKeyToAccount(MASTER_PRIVATE_KEY);
    const master = mkWallet(asAddress(account.address), "phone");
    master.getEthereumProvider = () =>
      Promise.resolve({ request: () => Promise.reject(new Error("signature rejected")) });
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: NOW + 8 * DAY_MS }],
    });
    const session = mkSession(chain, {
      agentSource: fixedAgentSource(mkWallet(AGENT)),
      exchangeFactory: ({ wallet }) => ({
        approveAgent: () => Promise.reject(new Error("不该重复批准 agent")),
        approveBuilderFee: async () => {
          await wallet.signTypedData({
            domain: {
              name: "Exchange",
              version: "1",
              chainId: networkConfig.getChainId(),
              verifyingContract: "0x0000000000000000000000000000000000000000",
            },
            types: { Action: [{ name: "value", type: "uint256" }] },
            primaryType: "Action",
            message: { value: 1 },
          });
        },
      }),
    });
    session.setInputs(connectedInputs(master));
    await flush();
    const phases: string[] = [];
    session.subscribe(() => {
      const phase = session.getSnapshot().enable.phase;
      if (phase) phases.push(phase);
    });

    expect(await session.enableTrading()).toBe(false);
    expect(phases).toEqual(["awaitingSignature"]);
    expect(session.getSnapshot().enable).toMatchObject({
      pending: false,
      step: null,
      phase: null,
      error: expect.any(Error),
    });
  });

  it("agent 名按设备现读、有效期可配（配对电脑设备 agent 30 天，ADR-0207 §5）", async () => {
    const chain = fakeChain();
    let deviceAgentName = "sigla-aaaaaa";
    const session = mkSession(chain, {
      agentSource: agentSourceWithAgent(),
      agentName: () => deviceAgentName,
      agentValidityMs: 30 * DAY_MS,
    });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    deviceAgentName = "sigla-bbbbbb";

    expect(await session.enableTrading()).toBe(true);
    expect(chain.calls[0]?.args).toEqual({
      agentAddress: AGENT,
      agentName: `sigla-bbbbbb valid_until ${NOW + 30 * DAY_MS}`,
    });
  });

  it("全缺：approveAgent(既有候选) + approveBuilderFee 连签 → Ready", async () => {
    const chain = fakeChain();
    const session = mkSession(chain, { agentSource: agentSourceWithAgent() });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    expect(session.getSnapshot().state.kind).toBe("NeedsApproval");

    const ok = await session.enableTrading();
    expect(ok).toBe(true);
    expect(chain.calls.map((c) => c.method)).toEqual(["approveAgent", "approveBuilderFee"]);
    expect(chain.calls[0]?.args).toEqual({
      agentAddress: AGENT,
      agentName: `sigla-agent valid_until ${AUTHORIZATION_VALID_UNTIL}`,
    });
    expect(chain.calls[1]?.args).toEqual({
      maxFeeRate: networkConfig.getBuilderMaxFeeRate(),
      builder: BUILDER,
    });
    const snap = session.getSnapshot();
    expect(snap.state).toEqual({
      kind: "Ready",
      masterAddress: MASTER,
      agentAddress: AGENT,
      builderFeeApprovedTenthsOfBp: BUILDER_FEE,
    });
    expect(snap.agentWallet?.address).toBe(AGENT);
    expect(snap.enable).toEqual({ pending: false, step: null, phase: null, error: null });
  });

  it("agent alive 只缺 fee → 只签 builderFee 一道", async () => {
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: NOW + 8 * DAY_MS }],
    });
    const session = mkSession(chain, { agentSource: agentSourceWithAgent() });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      missing: ["builderFee"],
    });

    await session.enableTrading();
    expect(chain.calls.map((c) => c.method)).toEqual(["approveBuilderFee"]);
    expect(session.getSnapshot().state.kind).toBe("Ready");
  });

  it("候选与新地址连续碰撞时每次调用只供给一把，明确重试后才再换一把", async () => {
    const chain = fakeChain({
      usedAgents: new Set([AGENT.toLowerCase(), PROVISIONED_1.toLowerCase()]),
    });
    const session = mkSession(chain, {
      agentSource: candidateSource([mkWallet(AGENT)], [PROVISIONED_1, PROVISIONED_2]),
    });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();

    expect(await session.enableTrading()).toBe(false);
    expect(
      chain.calls
        .filter((c) => c.method === "approveAgent")
        .map((c) => (c.args as { agentAddress: Address }).agentAddress),
    ).toEqual([AGENT, PROVISIONED_1]);

    expect(await session.enableTrading()).toBe(true);
    const allAgentAttempts = chain.calls
      .filter((c) => c.method === "approveAgent")
      .map((c) => (c.args as { agentAddress: Address }).agentAddress);
    expect(allAgentAttempts).toEqual([AGENT, PROVISIONED_1, AGENT, PROVISIONED_2]);

    const snap = session.getSnapshot();
    // 链上 Ready（我们批的 PROVISIONED_2 alive）；句柄钉死已批那把，不错拿源里别的候选
    expect(snap.state).toMatchObject({ kind: "Ready", agentAddress: PROVISIONED_2 });
    expect(snap.agentWallet?.address).toBe(PROVISIONED_2);
  });

  it("setAgentSource：agent 源可由壳层 effect 后注入（session 单例不重建，源内无候选走新建）", async () => {
    const chain = fakeChain();
    const session = mkSession(chain, { agentSource: null }); // 创建时无 agent 源
    session.setAgentSource(candidateSource([], [PROVISIONED_1]));
    session.setInputs(connectedInputs(mkWallet(MASTER, "phone")));
    await flush();

    const ok = await session.enableTrading();
    expect(ok).toBe(true);
    expect(session.getSnapshot().state).toMatchObject({
      kind: "Ready",
      agentAddress: PROVISIONED_1,
    });
  });

  // AgentSource port 的对外契约（#110）：聚合只认 port，不认它背后是设备 key 还是金库 key。
  it("假 AgentSource：选出的 agent 直接连签 → NeedsApproval → Ready", async () => {
    const chain = fakeChain();
    const fakeAgent = mkWallet(AGENT);
    const session = mkSession(chain, {
      agentSource: {
        selectAgent: () => fakeAgent,
        provisionAgent: () => Promise.reject(new Error("不该走到新建")),
      },
    });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      agentAddress: AGENT,
    });

    expect(await session.enableTrading()).toBe(true);
    expect(session.getSnapshot().state).toMatchObject({ kind: "Ready", agentAddress: AGENT });
  });

  it("假 AgentSource 无候选 → 走 provisionAgent 新建那把 → Ready", async () => {
    const chain = fakeChain();
    const session = mkSession(chain, {
      agentSource: {
        selectAgent: () => null,
        provisionAgent: () => Promise.resolve({ address: PROVISIONED_1 }),
      },
    });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();

    expect(await session.enableTrading()).toBe(true);
    expect(session.getSnapshot().state).toMatchObject({
      kind: "Ready",
      agentAddress: PROVISIONED_1,
    });
  });

  it("AgentSource provision 后由源直接提供签名句柄", async () => {
    const chain = fakeChain();
    let localAgent: SessionWallet | null = null;
    const source: AgentSource = {
      selectAgent: () => localAgent,
      provisionAgent: () => {
        localAgent = mkWallet(PROVISIONED_1);
        return Promise.resolve({ address: localAgent.address });
      },
    };
    const session = mkSession(chain, { agentSource: source });
    session.setInputs(connectedInputs(mkWallet(MASTER, "phone")));
    await flush();

    expect(await session.enableTrading()).toBe(true);
    expect(session.getSnapshot().agentWallet).toBe(localAgent);
  });

  // 🔴 agent 源比输入晚到一拍（壳层 agent key 读完晚于 master 到位）：装源换出的那把 agent
  // 若不重判链上就绪，用户会对着一把**已批且 alive** 的 agent 再被要一次 approveAgent 签名。
  it("setAgentSource 换出另一把 agent → 作废旧链上裁决并重判（NeedsApproval → Ready，零额外签名）", async () => {
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: NOW + 8 * DAY_MS }],
      approvedBuilders: [BUILDER],
      maxBuilderFeeTenthsOfBp: BUILDER_FEE,
    });
    const session = mkSession(chain, { agentSource: null }); // 源还没装
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    // 没有源 ⇒ 选不出 agent ⇒ 链上裁决按「我们没有 agent」得出 NeedsApproval。
    expect(session.getSnapshot().agentWallet).toBeNull();
    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      missing: ["agent"],
    });

    session.setAgentSource(agentSourceWithAgent());
    await flush();

    expect(session.getSnapshot().agentWallet?.address).toBe(AGENT);
    expect(session.getSnapshot().state).toMatchObject({ kind: "Ready", agentAddress: AGENT });
    expect(chain.calls).toEqual([]); // 一道签名都没发生
  });

  it("invalidateAgent 仅撤销当前身份，并回到 agent 授权门", async () => {
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: NOW + 8 * DAY_MS }],
      approvedBuilders: [BUILDER],
      maxBuilderFeeTenthsOfBp: BUILDER_FEE,
    });
    let invalidated = false;
    const agentWallet = mkWallet(AGENT);
    const agentSource: AgentSource = {
      selectAgent: () => (invalidated ? null : agentWallet),
      invalidateAgent: ({ agentAddress }) => {
        expect(agentAddress).toBe(AGENT);
        invalidated = true;
        return Promise.resolve();
      },
      provisionAgent: () => Promise.resolve({ address: PROVISIONED_1 }),
    };
    const session = mkSession(chain, { agentSource });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    expect(session.getSnapshot().state.kind).toBe("Ready");

    await session.invalidateAgent(AGENT);

    expect(session.getSnapshot().agentWallet).toBeNull();
    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      missing: ["agent"],
    });
  });

  it("invalidateAgent 清理失败仍关闭写门，并把持久层错误正交暴露", async () => {
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: NOW + 8 * DAY_MS }],
      approvedBuilders: [BUILDER],
      maxBuilderFeeTenthsOfBp: BUILDER_FEE,
    });
    let invalidated = false;
    const agentWallet = mkWallet(AGENT);
    const agentSource: AgentSource = {
      selectAgent: () => (invalidated ? null : agentWallet),
      invalidateAgent: () => {
        invalidated = true;
        return Promise.reject(new Error("storage unavailable"));
      },
      provisionAgent: () => Promise.resolve({ address: PROVISIONED_1 }),
    };
    const session = mkSession(chain, { agentSource });
    session.setInputs(connectedInputs(mkWallet(MASTER, "phone")));
    await flush();

    await session.invalidateAgent(AGENT);

    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      missing: ["agent"],
    });
    expect(session.getSnapshot().refreshError?.message).toBe("storage unavailable");
  });

  // 🔴 壳层还没注入 agent 源（如设备 agent key 仍在加载）时点 Enable Trading 必须停在**明确的错误分类**
  // （带 kind 的 NoAgentSourceError），而不是裸 throw 一句字符串让壳去嗅探文案。
  it("无 agent 源 → enable.error = NoAgentSourceError，不裸 throw、状态不塌", async () => {
    const chain = fakeChain();
    const session = mkSession(chain, { agentSource: null });
    session.setInputs(connectedInputs(mkWallet(MASTER, "phone")));
    await flush();
    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      missing: ["agent", "builderFee"],
    });

    const ok = await session.enableTrading();
    expect(ok).toBe(false);
    const snap = session.getSnapshot();
    expect(snap.enable.error).toBeInstanceOf(NoAgentSourceError);
    expect((snap.enable.error as NoAgentSourceError).kind).toBe("noAgentSource");
    // 连签失败不该把已认证的会话打回 SignedOut：master 还在，仍是 NeedsApproval。
    expect(snap.state).toMatchObject({ kind: "NeedsApproval", masterAddress: MASTER });
    expect(chain.calls.filter((c) => c.method === "approveAgent")).toEqual([]);
  });

  it("agent 成功、fee 拒签 → enable.error + missing 收窄到 [builderFee]", async () => {
    const chain = fakeChain({ approveBuilderFeeError: new Error("User rejected the request") });
    const session = mkSession(chain, { agentSource: agentSourceWithAgent() });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();

    const ok = await session.enableTrading();
    expect(ok).toBe(false);
    const snap = session.getSnapshot();
    expect(snap.enable.error?.message).toBe("User rejected the request");
    expect(snap.state).toMatchObject({ kind: "NeedsApproval", missing: ["builderFee"] });
  });

  it("固定 agent 源：直批且不走供给", async () => {
    const chain = fakeChain();
    const fixedAgent = mkWallet(asAddress("0x" + "d".repeat(40)));
    const session = mkSession(chain, { agentSource: fixedAgentSource(fixedAgent) });
    session.setInputs(connectedInputs(mkWallet(MASTER, "phone")));
    await flush();

    await session.enableTrading();
    expect(chain.calls.filter((c) => c.method === "approveAgent").map((c) => c.args)).toEqual([
      {
        agentAddress: fixedAgent.address,
        agentName: `sigla-agent valid_until ${AUTHORIZATION_VALID_UNTIL}`,
      },
    ]);
    expect(session.getSnapshot().state.kind).toBe("Ready");
    expect(session.getSnapshot().agentWallet).toBe(fixedAgent);
  });
});

describe("AuthSession — agent GRACE 主动调度", () => {
  it("Ready 会话跨过 GRACE 边界主动翻为只缺 agent；重授权不重复签 builder fee", async () => {
    let currentNow = NOW;
    const timers = fakeScheduler();
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: NOW + 8 * DAY_MS }],
      approvedBuilders: [BUILDER],
      maxBuilderFeeTenthsOfBp: BUILDER_FEE,
    });
    const session = mkSession(chain, {
      agentSource: agentSourceWithAgent(),
      now: () => currentNow,
      scheduler: timers.scheduler,
    });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();

    expect(session.getSnapshot().state.kind).toBe("Ready");
    const boundaryTimer = timers.scheduled.at(-1);
    expect(boundaryTimer?.delayMs).toBe(DAY_MS);

    currentNow += DAY_MS;
    boundaryTimer?.callback();
    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      missing: ["agent"],
    });

    expect(await session.enableTrading()).toBe(true);
    expect(chain.calls.map((call) => call.method)).toEqual(["approveAgent"]);
    expect(chain.calls[0]?.args).toEqual({
      agentAddress: AGENT,
      agentName: `sigla-agent valid_until ${currentNow + 180 * DAY_MS}`,
    });
  });

  it("master 切换会取消旧调度；已进入队列的旧 callback 也不能污染新身份", async () => {
    const timers = fakeScheduler();
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: NOW + 8 * DAY_MS }],
      approvedBuilders: [BUILDER],
      maxBuilderFeeTenthsOfBp: BUILDER_FEE,
    });
    const session = mkSession(chain, {
      scheduler: timers.scheduler,
      agentSource: agentSourceWithAgent(),
    });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    const staleTimer = timers.scheduled.at(-1);

    session.setInputs(connectedInputs(mkWallet(MASTER_B)));
    expect(staleTimer?.cancelled).toBe(true);
    expect(session.getSnapshot().state).toEqual({
      kind: "Resolving",
      masterAddress: MASTER_B,
    });

    staleTimer?.callback();
    expect(session.getSnapshot().state).toEqual({
      kind: "Resolving",
      masterAddress: MASTER_B,
    });
  });

  it("同一 master 换源换出另一把 agent 时取消旧调度并按新 agent 重建", async () => {
    const timers = fakeScheduler();
    const chain = fakeChain({
      agents: [
        { address: AGENT, name: "sigla-agent", validUntil: NOW + 8 * DAY_MS },
        { address: PROVISIONED_1, name: "sigla-agent", validUntil: NOW + 9 * DAY_MS },
      ],
      approvedBuilders: [BUILDER],
      maxBuilderFeeTenthsOfBp: BUILDER_FEE,
    });
    const master = mkWallet(MASTER, "phone");
    const session = mkSession(chain, {
      scheduler: timers.scheduler,
      agentSource: fixedAgentSource(mkWallet(AGENT)),
    });
    session.setInputs(connectedInputs(master));
    await flush();
    const staleTimer = timers.scheduled.at(-1);

    session.setAgentSource(fixedAgentSource(mkWallet(PROVISIONED_1)));
    expect(staleTimer?.cancelled).toBe(true);
    expect(session.getSnapshot().state.kind).toBe("Resolving");
    staleTimer?.callback();
    expect(session.getSnapshot().state.kind).toBe("Resolving");

    await flush();
    expect(session.getSnapshot().state).toMatchObject({
      kind: "Ready",
      agentAddress: PROVISIONED_1,
    });
    expect(timers.scheduled.at(-1)?.delayMs).toBe(2 * DAY_MS);
  });

  it("同一地址的会话身份变化也会取消旧调度并重新裁决", async () => {
    const timers = fakeScheduler();
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: NOW + 8 * DAY_MS }],
      approvedBuilders: [BUILDER],
      maxBuilderFeeTenthsOfBp: BUILDER_FEE,
    });
    const master = mkWallet(MASTER);
    const session = mkSession(chain, {
      scheduler: timers.scheduler,
      agentSource: agentSourceWithAgent(),
    });
    session.setInputs(connectedInputs(master));
    await flush();
    const staleTimer = timers.scheduled.at(-1);

    // 会话来源重新就绪（providerReady 翻转）= 会话边界：同址也要作废旧裁决。
    session.setInputs(connectedInputs(master, { providerReady: false }));
    session.setInputs(connectedInputs(master));
    expect(staleTimer?.cancelled).toBe(true);
    expect(session.getSnapshot().state.kind).toBe("Resolving");

    staleTimer?.callback();
    expect(session.getSnapshot().state.kind).toBe("Resolving");
    await flush();
    expect(session.getSnapshot().state.kind).toBe("Ready");
  });
});

describe("AuthSession — refresh 并发防护与错误正交", () => {
  it("同一身份的并发 refresh 复用一次链上读取", async () => {
    const chain = fakeChain();
    const gate = createDeferred<{ role: string }>();
    const userRole = vi.fn(() => gate.promise);
    const session = mkSession(chain, { info: { ...chain.info, userRole } });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();

    const first = session.refresh();
    const second = session.refresh();
    expect(userRole).toHaveBeenCalledTimes(1);

    gate.resolve({ role: "user" });
    await Promise.all([first, second]);
    expect(session.getSnapshot().refreshError).toBeNull();
  });

  it("冷启动读取失败后按退避自动恢复，不需要 reload", async () => {
    const timers = fakeScheduler();
    const chain = fakeChain();
    const userRole = vi
      .fn<OnboardingInfoSource["userRole"]>()
      .mockRejectedValueOnce(new Error("rate limited"))
      .mockResolvedValue({ role: "user" });
    const session = mkSession(chain, {
      info: { ...chain.info, userRole },
      scheduler: timers.scheduler,
    });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();

    expect(session.getSnapshot().state).toEqual({
      kind: "Resolving",
      masterAddress: MASTER,
    });
    expect(session.getSnapshot().refreshError?.message).toBe("rate limited");
    const recovery = timers.scheduled.find((timer) => timer.delayMs === 1_000);
    expect(recovery).toBeDefined();

    recovery?.callback();
    await flush();
    expect(userRole).toHaveBeenCalledTimes(2);
    expect(session.getSnapshot().refreshError).toBeNull();
    expect(session.getSnapshot().state.kind).toBe("NeedsApproval");
  });

  it("master 切换使在途 refresh 失效（陈旧响应不覆盖新状态）", async () => {
    const chain = fakeChain({ role: "agent" }); // master A 的响应=WrongRole，用于验证「没被采纳」
    let releaseFirst: (() => void) | undefined;
    let call = 0;
    const gatedInfo: OnboardingInfoSource = {
      ...chain.info,
      userRole: () => {
        call += 1;
        if (call === 1) {
          return new Promise((resolve) => {
            releaseFirst = () => resolve({ role: "agent" });
          });
        }
        return Promise.resolve({ role: "user" });
      },
    };
    const session = mkSession(chain, { info: gatedInfo });

    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush(); // 第一次 refresh 挂起（userRole gated）
    session.setInputs(connectedInputs(mkWallet(MASTER_B)));
    await flush(); // 第二次 refresh（master B）落地
    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      masterAddress: MASTER_B,
    });

    releaseFirst?.();
    await flush();
    // 陈旧的 WrongRole（master A）被 epoch 守卫丢弃
    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      masterAddress: MASTER_B,
    });
  });

  it("master 切换使在途 userToMultiSigSigners 失效（陈旧多签响应不覆盖新状态）", async () => {
    const chain = fakeChain();
    let releaseFirst: (() => void) | undefined;
    let call = 0;
    const gatedInfo: OnboardingInfoSource = {
      ...chain.info,
      userToMultiSigSigners: () => {
        call += 1;
        if (call === 1) {
          return new Promise((resolve) => {
            releaseFirst = () => resolve({ authorizedUsers: [], threshold: 1 });
          });
        }
        return Promise.resolve(null);
      },
    };
    const session = mkSession(chain, { info: gatedInfo });

    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    session.setInputs(connectedInputs(mkWallet(MASTER_B)));
    await flush();
    releaseFirst?.();
    await flush();
    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      masterAddress: MASTER_B,
    });
  });

  it("Ready 后瞬时 /info 失败 → 保持 Ready + refreshError 正交暴露；恢复后清除", async () => {
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: null }],
      approvedBuilders: [BUILDER],
      maxBuilderFeeTenthsOfBp: BUILDER_FEE,
    });
    let fail = false;
    const flakyInfo: OnboardingInfoSource = {
      ...chain.info,
      userRole: () =>
        fail ? Promise.reject(new Error("info down")) : Promise.resolve({ role: "user" }),
    };
    const session = mkSession(chain, { info: flakyInfo, agentSource: agentSourceWithAgent() });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    expect(session.getSnapshot().state.kind).toBe("Ready");

    fail = true;
    await session.refresh();
    expect(session.getSnapshot().state.kind).toBe("Ready");
    expect(session.getSnapshot().refreshError?.message).toBe("info down");

    fail = false;
    await session.refresh();
    expect(session.getSnapshot().refreshError).toBeNull();
  });
});

describe("AuthSession — builder fee 命令与登出", () => {
  async function readySession() {
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: null }],
      approvedBuilders: [BUILDER],
      maxBuilderFeeTenthsOfBp: BUILDER_FEE,
    });
    const session = mkSession(chain, { agentSource: agentSourceWithAgent() });
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    expect(session.getSnapshot().state.kind).toBe("Ready");
    return { chain, session };
  }

  it("revokeBuilderFee 用 0%；随后 approveBuilderFee 恢复（fee 值唯一源 = NetworkConfig）", async () => {
    const { chain, session } = await readySession();
    await session.revokeBuilderFee();
    expect(session.getSnapshot().state).toMatchObject({
      kind: "NeedsApproval",
      missing: ["builderFee"],
    });
    await session.approveBuilderFee();
    expect(session.getSnapshot().state.kind).toBe("Ready");
    expect(chain.calls.filter((c) => c.method === "approveBuilderFee").map((c) => c.args)).toEqual([
      { maxFeeRate: "0%", builder: BUILDER },
      { maxFeeRate: networkConfig.getBuilderMaxFeeRate(), builder: BUILDER },
    ]);
  });

  it("builder fee 命令失败 → builderFee.error，状态不变", async () => {
    const { chain, session } = await readySession();
    chain.state.approveBuilderFeeError = new Error("User rejected the request");
    await session.revokeBuilderFee();
    expect(session.getSnapshot().builderFee.error?.message).toBe("User rejected the request");
    expect(session.getSnapshot().state.kind).toBe("Ready");
  });

  it("disconnect → 立即 SignedOut，本地会话清空", async () => {
    const { session } = await readySession();
    session.disconnect();
    const snap = session.getSnapshot();
    expect(snap.state.kind).toBe("SignedOut");
    expect(snap.extraAgents).toEqual([]);
    expect(snap.masterWallet).toBeNull();
  });

  it("登出后壳层回放残留 master 句柄（authenticated=false）→ masterWallet 不复活（私有数据面板归零）", async () => {
    const chain = fakeChain({
      approvedBuilders: [BUILDER],
      maxBuilderFeeTenthsOfBp: BUILDER_FEE,
    });
    const session = mkSession(chain, { agentSource: agentSourceWithAgent() });
    const master = mkWallet(MASTER, "phone");
    session.setInputs(connectedInputs(master));
    await flush();
    expect(session.getSnapshot().masterWallet?.address).toBe(MASTER);

    // 点 Disconnect：先本地登出，此刻确应归零。
    session.disconnect();
    expect(session.getSnapshot().masterWallet).toBeNull();

    // 随后壳层 effect 回放：authenticated=false 但 master 句柄仍在。
    // read-identity 不得越过 SignedOut——masterWallet 必须保持 null，否则面板重订旧账户。
    session.setInputs(connectedInputs(master, { authenticated: false }));
    const snap = session.getSnapshot();
    expect(snap.state.kind).toBe("SignedOut");
    expect(snap.masterWallet).toBeNull();
    expect(snap.agentWallet).toBeNull();
  });

  it("master 未注入 → 命令抛错（user-signed action 必须 master）", async () => {
    const session = mkSession(fakeChain());
    await session.approveBuilderFee();
    expect(session.getSnapshot().builderFee.error?.message).toContain("no master wallet");
  });

  it("refresh 后暴露链上 extraAgents（含 validUntil=null → 永不过期收敛）", async () => {
    const chain = fakeChain({
      agents: [{ address: AGENT, name: "sigla-agent", validUntil: null }],
    });
    const session = mkSession(chain);
    session.setInputs(connectedInputs(mkWallet(MASTER)));
    await flush();
    expect(session.getSnapshot().extraAgents).toEqual([
      {
        address: AGENT,
        name: "sigla-agent",
        validUntil: Number.POSITIVE_INFINITY,
      } satisfies ExtraAgentInfo,
    ]);
  });
});
