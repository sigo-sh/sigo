import type { AccountProvider } from "@sigo/accounts/contract";
import { useEffect, useState } from "react";

import { forgetRelayConnections } from "../environment/relay.ts";
import { forgetGatewayInstallation } from "../push-credential.ts";
import { accountApi, type ServiceProbe } from "./account-api.ts";
import { deleteAccount, signIn, signInWithApple, signOut } from "./account-client.ts";

export type ServiceProblem = Extract<ServiceProbe, { ok: false }>;

export type AccountState =
  | { kind: "loading" }
  /** 连不上账号服务，或服务配错（不是 Sigo、地址不一致、没有登录方式）。 */
  | { kind: "unavailable"; problem: ServiceProblem }
  | { kind: "signed_out"; providers: AccountProvider[] }
  | { kind: "signed_in"; name: string; email: string };

async function readAccountState(service: URL, signal: AbortSignal): Promise<AccountState> {
  const api = accountApi(service);
  const session = await api.readSession(signal);
  if (session) return { kind: "signed_in", name: session.user.name, email: session.user.email };
  const probe = await api.probe(signal);
  if (!probe.ok) return { kind: "unavailable", problem: probe };
  return { kind: "signed_out", providers: probe.metadata.providers };
}

/** 本机的账号会话：读取、登录（系统浏览器）、退出。 */
export function useAccount(service: URL) {
  const [state, setState] = useState<AccountState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [signingIn, setSigningIn] = useState<AccountProvider>();
  const [signInFailed, setSignInFailed] = useState(false);
  const [accountDeleted, setAccountDeleted] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    readAccountState(service, controller.signal).then(
      (next) => {
        if (!controller.signal.aborted) setState(next);
      },
      () => {
        if (!controller.signal.aborted)
          setState({ kind: "unavailable", problem: { ok: false, reason: "unreachable" } });
      },
    );
    return () => controller.abort();
  }, [attempt, service]);

  async function startSignIn(provider: AccountProvider) {
    if (signingIn) return;
    setSigningIn(provider);
    setSignInFailed(false);
    setAccountDeleted(false);
    try {
      // iOS 上 Apple 走原生授权面板（idToken），其他方式走系统浏览器。
      const signedIn =
        provider === "apple" ? await signInWithApple(service) : await signIn(service, provider);
      setSignInFailed(!signedIn);
      if (signedIn) setAttempt((value) => value + 1);
    } catch (error) {
      // 系统浏览器、Apple 面板或账号服务失败（都是 Error）：提示「登录没有完成」，由用户重试。
      if (!(error instanceof Error)) throw error;
      setSignInFailed(true);
    } finally {
      setSigningIn(undefined);
    }
  }

  async function endSession() {
    try {
      // 退出自建服务的账号：官方网关上的推送凭据一并作废（SIGO-83）。
      await forgetGatewayInstallation(service);
      await signOut(service);
    } finally {
      forgetRelayConnections();
      setAttempt((value) => value + 1);
    }
  }

  /** 删除账号；失败时抛出（StaleSessionError / AppleRevokeError / 其他），由界面提示。 */
  async function removeAccount() {
    await deleteAccount(service);
    await forgetGatewayInstallation(service);
    forgetRelayConnections();
    setAccountDeleted(true);
    setAttempt((value) => value + 1);
  }

  return {
    state,
    accountDeleted,
    deleteAccount: removeAccount,
    signingIn,
    signInFailed,
    signIn: startSignIn,
    signOut: endSession,
    reload: () => setAttempt((value) => value + 1),
  };
}
