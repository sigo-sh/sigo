/**
 * 测试用账户会话（ADR-0323 §5）：壳测试不再 `vi.mock("@sigla/account")`，而是用 `TestAccountProvider`
 * 摆一份 `AccountContext`，让**真** `useMasterAddress` / `useTradingSigner` / `useTradingWriteIntent`… 跑在假会话上。
 *
 * - 会话：`createTestAccountContext` 按 `account` / `agent` / `state` 拼出 `AccountContextValue`，
 *   缺省 = Ready（master + agent + builder fee 已批），命令全是 no-op（`overrides` 覆盖单项）。
 * - 写口：给了 `signer`（`createTestTradingSigner`）就预置进本 platform runtime 的 `TradingSignerRegistry`，
 *   真 `useTradingSigner` 直接读到它；不给 = 无 signer（同未就绪）。
 * - account mode：给了 `accountMode`（HL `userAbstraction` / `userSetAbstraction` 替身）就预置进本 runtime 的
 *   `AccountModeRepository`，真 `useAccountMode` / `useChangeAccountType` 读写它；不给 = 走真 HL。
 * - platform runtime：`platform` 省略即 `createTestPlatformRuntime()`（testnet 锁网）；本 Provider 自己绑到
 *   `platformRuntimeSlot`，外层已绑的其余 slot 原样透传。
 */
import { createElement, useState, type ReactElement, type ReactNode } from "react";
import type { ExchangeClient } from "@nktkas/hyperliquid";

import {
  bindRuntime,
  platformRuntimeSlot,
  RuntimeRegistryProvider,
  type PlatformRuntime,
} from "@sigla/runtime-registry";
import { asAddress, type Address, type L1ActionDispatcher } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { SessionWallet } from "../../application/authPorts";
import type { SessionState } from "../../domain/onboarding";
import type { WalletCustody } from "../../domain/walletCapabilities";
import {
  AccountModeRepository,
  type AccountModeExchange,
  type AccountModeInfo,
} from "../../infrastructure/AccountModeRepository";
import type { TradingSigner } from "../../TradingSigner";
import { seedAccountModeRepository } from "../hooks/useAccountMode";
import { tradingSignerRegistryFor } from "../hooks/useTradingSigner";
import { AccountContext, type AccountContextValue } from "../providers/accountContext";

export const TEST_MASTER_ADDRESS: Address = asAddress("0x1111111111111111111111111111111111111111");
export const TEST_AGENT_ADDRESS: Address = asAddress("0x2222222222222222222222222222222222222222");

// 测试钱包的展示标签（按托管形态查表，免得在摆设里裸比较 custody）。
const TEST_WALLET_LABEL: Record<WalletCustody, string> = { local: "Local", phone: "Sigla App" };

/**
 * 测试钱包句柄。缺省 provider **拒绝**：测试里不该真签名（agent 写口走预置的 `signer`，
 * master 签名路径要测就传 `provider` 替身），未预置 signer 时 `useTradingSigner` 因此稳定回 undefined。
 */
export function createTestSessionWallet(
  address: Address,
  custody: WalletCustody = "local",
  provider?: Awaited<ReturnType<SessionWallet["getEthereumProvider"]>>,
): SessionWallet {
  return {
    address,
    custody,
    label: TEST_WALLET_LABEL[custody],
    getEthereumProvider: () =>
      provider
        ? Promise.resolve(provider)
        : Promise.reject(new Error("TestSessionWallet: no EIP-1193 provider double provided")),
    switchChain: () => Promise.resolve(),
  };
}

export interface TestAccountOptions {
  /** 账户（master）地址；`null` = 未连接（SignedOut）。缺省 `TEST_MASTER_ADDRESS`。 */
  readonly account?: Address | null;
  /** agent 地址；`null` = 无 agent。缺省 `TEST_AGENT_ADDRESS`。 */
  readonly agent?: Address | null;
  /** master 钱包托管形态；`null` = 本机无 master 签名器（观察 / 关联桌面账户）。缺省 `"local"`。 */
  readonly custody?: WalletCustody | null;
  /** 直接给会话状态（缺省按 account / agent 推：都有 = Ready，只有 account = NeedsApproval，无 = SignedOut）。 */
  readonly state?: SessionState;
  /** 单项覆盖（命令替身 `vi.fn()` 等）。 */
  readonly overrides?: Partial<AccountContextValue>;
}

const IDLE = { pending: false, error: null } as const;

function defaultState(account: Address | null, agent: Address | null): SessionState {
  if (account === null) return { kind: "SignedOut" };
  if (agent === null)
    return {
      kind: "NeedsApproval",
      masterAddress: account,
      missing: ["agent"],
      agentAddress: null,
    };
  return {
    kind: "Ready",
    masterAddress: account,
    agentAddress: agent,
    builderFeeApprovedTenthsOfBp: 10,
  };
}

/** 拼一份 `AccountContextValue`（见文件头）。 */
export function createTestAccountContext(options: TestAccountOptions = {}): AccountContextValue {
  const account = options.account === undefined ? TEST_MASTER_ADDRESS : options.account;
  const agent = options.agent === undefined ? TEST_AGENT_ADDRESS : options.agent;
  const custody = options.custody === undefined ? "local" : options.custody;
  const noop = () => Promise.resolve();
  return {
    state: options.state ?? defaultState(account, agent),
    masterWallet:
      account !== null && custody !== null ? createTestSessionWallet(account, custody) : null,
    agentWallet: account !== null && agent !== null ? createTestSessionWallet(agent) : null,
    refreshError: null,
    enable: { ...IDLE, step: null, phase: null },
    builderFee: IDLE,
    logout: noop,
    canClearLocalAgent: false,
    disconnectAndClearLocalAgent: noop,
    refresh: noop,
    invalidateAgent: noop,
    enableTrading: () => Promise.resolve(true),
    cancelEnableTrading: () => undefined,
    approveBuilderFee: noop,
    revokeBuilderFee: noop,
    nextMasterNonce: () => Date.now(),
    connect: () => undefined,
    ...options.overrides,
  };
}

export interface TestTradingSignerOptions {
  readonly accountAddress?: Address;
  readonly agentAddress?: Address;
  /** `ExchangeClient` 方法替身（`{ order: vi.fn(…) }`）；未给的方法调用即抛，暴露漏摆。 */
  readonly exchange?: Partial<Record<keyof ExchangeClient, unknown>>;
  readonly dispatchL1?: L1ActionDispatcher;
  readonly isCurrent?: () => boolean;
}

/** 测试 signer：写口全是替身，身份缺省同 `createTestAccountContext`。 */
export function createTestTradingSigner(options: TestTradingSignerOptions = {}): TradingSigner {
  const exchange = new Proxy(options.exchange ?? {}, {
    get: (target, method) => {
      if (method === "then") return undefined;
      if (method in target) return (target as Record<PropertyKey, unknown>)[method];
      return () =>
        Promise.reject(new Error(`TestTradingSigner: exchange.${String(method)} has no double`));
    },
  }) as ExchangeClient;
  return {
    accountAddress: options.accountAddress ?? TEST_MASTER_ADDRESS,
    agentAddress: options.agentAddress ?? TEST_AGENT_ADDRESS,
    exchange,
    dispatchL1: options.dispatchL1 ?? {
      dispatch: () => Promise.reject(new Error("TestTradingSigner: dispatchL1 has no double")),
    },
    isCurrent: options.isCurrent ?? (() => true),
  };
}

export interface TestAccountProviderProps extends TestAccountOptions {
  readonly children?: ReactNode;
  /** 整份会话值（给了就忽略 account / agent / state / overrides）。 */
  readonly value?: AccountContextValue;
  /** 预置到 registry 的 signer；身份须与会话里的 account / agent 一致才读得到。 */
  readonly signer?: TradingSigner;
  /** 缺省 `createTestPlatformRuntime()`。 */
  readonly platform?: PlatformRuntime;
  /** Account mode 的 HL 读写替身；`exchange` 缺省拒绝（同未摆替身即抛）。 */
  readonly accountMode?: {
    readonly info: AccountModeInfo;
    readonly exchange?: AccountModeExchange;
  };
}

export function TestAccountProvider({
  children,
  value,
  signer,
  platform,
  accountMode,
  ...options
}: TestAccountProviderProps): ReactElement {
  // 挂载时定一次（与真 Provider 同寿）；会话值随 props 走，测试可 rerender 换态。
  const [runtime] = useState(() => {
    const created = platform ?? createTestPlatformRuntime();
    if (signer) tradingSignerRegistryFor(created).seed(signer);
    if (accountMode) {
      const exchange: AccountModeExchange = accountMode.exchange ?? {
        userSetAbstraction: () =>
          Promise.reject(new Error("TestAccountProvider: accountMode.exchange has no double")),
      };
      seedAccountModeRepository(
        created.network,
        new AccountModeRepository({
          createInfo: () => accountMode.info,
          createExchange: () => exchange,
        }),
      );
    }
    return created;
  });
  const context = value ?? createTestAccountContext(options);
  return createElement(
    RuntimeRegistryProvider,
    { create: () => [bindRuntime(platformRuntimeSlot, runtime)] },
    createElement(AccountContext, { value: context }, children),
  );
}
