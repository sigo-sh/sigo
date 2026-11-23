import { createContext, createElement, use, type ReactNode } from "react";

import type { Address } from "@sigla/shared-kernel";

import type { SessionWallet } from "../../application/authPorts";
import type {
  AuthCommandState,
  AuthSession,
  EnableTradingState,
} from "../../application/AuthSession";
import type { SessionState } from "../../domain/onboarding";

export interface AccountContextValue {
  readonly session?: Pick<AuthSession, "getSnapshot" | "subscribe">;
  readonly state: SessionState;
  readonly masterWallet: SessionWallet | null;
  readonly agentWallet: SessionWallet | null;
  readonly refreshError: Error | null;
  readonly enable: EnableTradingState;
  readonly builderFee: AuthCommandState;
  readonly logout: () => Promise<void>;
  readonly canClearLocalAgent: boolean;
  readonly disconnectAndClearLocalAgent: () => Promise<void>;
  readonly refresh: () => Promise<void>;
  readonly invalidateAgent: (agentAddress: Address) => Promise<void>;
  readonly enableTrading: () => Promise<boolean>;
  readonly cancelEnableTrading: () => void;
  readonly approveBuilderFee: () => Promise<void>;
  readonly revokeBuilderFee: () => Promise<void>;
  /** 所有 master wallet user-signed actions 共用的单调 nonce 源。 */
  readonly nextMasterNonce: () => number;
  /** 壳注入自己的连接钱包入口；内核只消费中性命令。 */
  readonly connect: () => void;
}

export const AccountContext = createContext<AccountContextValue | null>(null);

/**
 * 壳的 auth adapter 发布会话值的唯一入口（ADR-0323 §5：包根不出 `AccountContext` 本体）。
 * web 配对手机腿 / DEV 自动登录、mobile 账户树各自算出 `AccountContextValue` 后经它下发。
 */
export function AccountSessionProvider({
  value,
  children,
}: {
  readonly value: AccountContextValue;
  readonly children?: ReactNode;
}) {
  return createElement(AccountContext, { value }, children);
}

/** 无 Provider 时回 null 的读法（单测 / 未接线面要退回默认文案的少数调用点）。 */
export function useOptionalAccountContext(): AccountContextValue | null {
  return use(AccountContext);
}

export function useAccountContext(): AccountContextValue {
  const value = use(AccountContext);
  if (value === null) {
    throw new Error("useAccountContext must be used inside AccountContext.Provider");
  }
  return value;
}
