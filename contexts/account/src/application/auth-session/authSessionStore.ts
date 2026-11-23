/**
 * AuthSession 各阶段共用的可变状态。refresh epoch、已批 agent、链上裁决只有这一份；
 * 阶段模块改它，不各自再持有一份。
 */
import { normalizeAddress, type Address } from "@sigla/shared-kernel";

import type { ChainReadiness, ChainReadinessInputs, ExtraAgentInfo } from "../../domain/onboarding";
import type { AgentSource } from "../agentSource";
import type { AuthSessionInputs, SessionWallet } from "../authPorts";
import type { AuthCommandState, EnableTradingState } from "./authSessionTypes";

export const IDLE_ENABLE: EnableTradingState = {
  pending: false,
  step: null,
  phase: null,
  error: null,
};
export const IDLE_COMMAND: AuthCommandState = { pending: false, error: null };

const EMPTY_INPUTS: AuthSessionInputs = {
  providerReady: false,
  authenticated: false,
  masterWallet: null,
};

export interface Selection {
  /**
   * 账户（master）地址：取本机 master 签名器的地址，没有签名器 ⇒ null。链上就绪、agent 选取都按它。
   */
  readonly account: Address | null;
  readonly master: SessionWallet | null;
  readonly agent: SessionWallet | null;
}

export interface ChainAssessment {
  readonly masterKey: string;
  readonly inputs: Omit<ChainReadinessInputs, "now">;
  readonly readiness: ChainReadiness;
}

export interface AuthSessionStore {
  inputs: AuthSessionInputs;
  selection: Selection;
  extraAgents: ReadonlyArray<ExtraAgentInfo>;
  chain: ChainAssessment | null;
  refreshError: Error | null;
  enable: EnableTradingState;
  builderFee: AuthCommandState;
  /** 已链上批准的 agent 地址（按 master 归档）——「待钱包列表收敛」记录，选取时钉死目标。 */
  readonly approvedAgents: Map<string, Address>;
  agentSource: AgentSource | null;
  refreshEpoch: number;
  refreshInFlight: boolean;
  refreshPromise: Promise<void> | null;
  refreshRecoveryAttempt: number;
}

export function createAuthSessionStore(agentSource: AgentSource | null): AuthSessionStore {
  return {
    inputs: EMPTY_INPUTS,
    selection: { account: null, master: null, agent: null },
    extraAgents: [],
    chain: null,
    refreshError: null,
    enable: IDLE_ENABLE,
    builderFee: IDLE_COMMAND,
    approvedAgents: new Map(),
    agentSource,
    refreshEpoch: 0,
    refreshInFlight: false,
    refreshPromise: null,
    refreshRecoveryAttempt: 0,
  };
}

export function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

export function masterKeyOf(selection: Selection): string | null {
  return selection.account ? normalizeAddress(selection.account) : null;
}
