// 壳级单一渲染门（SIGLA-822/824，父票 SIGLA-820，落 ADR-0141）—— 三插槽：`pending`（身份未定，出骨架）/
// `guest`（确已未认证，才准出「连接钱包」CTA）/ `authed`（地址到位，带地址渲染）。
//
// 🔒 判定逻辑全在 `selectAuthGateBranch`（纯函数、可脱框架单测），本组件只剩三分支转发
// ——分支一旦散进各屏，就是 ADR-0141 决策 3 说的那个「消费点各自发明分支」的成因。
//
// SIGLA-824 把「screens/** 不得自判身份」从口头约定变成 ESLint 闸（`screen-identity-gate`）：
// `useReadIdentity` 与对 `status`/`provenance` 的裸比较只准活在这里与 `platform/auth/` 别处。
// 本文件因而是**全部**派生读法的家——`useAuthedAddress` 给只要地址的消费点，
// `useAuthedWalletIdentity` 给还要 `loginMethod`（显示名派生）的消费点，
// `useAuthGateBranch` 给要在 `pending`/`guest`/`authed` 之间自己分叉渲染（而非走 `<AuthGate>` 组件）
// 的消费点——三者都不重新发明分支，一律转发 `selectAuthGateBranch` 的判定。
import type { ReactNode } from "react";

import type { Address } from "@sigla/shared-kernel";

import { selectAuthGateBranch, type AuthGateBranch } from "./authGateBranch";
import type { LoginMethod } from "./loginIdentity";
import { useReadIdentity } from "./readIdentityContext";

/** `useAuthedWalletIdentity` 的返回形状——地址 + 进入方式同源同行，具名供调用点复用。 */
export interface AuthedWalletIdentity {
  readonly address: Address;
  readonly loginMethod: LoginMethod;
}

export function AuthGate({
  pending,
  guest,
  authed,
}: {
  readonly pending: ReactNode;
  readonly guest: ReactNode;
  readonly authed: (address: Address) => ReactNode;
}) {
  const branch = useAuthGateBranch();

  if (branch.kind === "pending") return <>{pending}</>;
  if (branch.kind === "guest") return <>{guest}</>;
  return <>{authed(branch.address)}</>;
}

/** `AuthGate` 判定的裸出口——消费点要自己在三分支间分叉渲染（不适合套 `<AuthGate>` 组件）时用。 */
export function useAuthGateBranch(): AuthGateBranch {
  return selectAuthGateBranch(useReadIdentity());
}

/**
 * 读路径取地址的单一出口：只有 `authed` 分支有地址，其余三态一律 `undefined`。
 * 用在「数据 hook 要地址、渲染分叉交给 `AuthGate`」的屏体上，避免为了取地址再比较一次 status。
 */
export function useAuthedAddress(): Address | undefined {
  const branch = useAuthGateBranch();
  return branch.kind === "authed" ? branch.address : undefined;
}

/**
 * `authed` 分支的身份摘要（地址 + 进入方式）——给要派生显示名
 * （`deriveWalletDisplayName`）的消费点，其余三态一律 `undefined`。
 * 与 `useAuthedAddress` 同源判定，只是多带一个字段；`address` 与 `AuthGateBranch.authed.address`
 * 同一个值（非 `undefined`），不是 `ReadIdentity.authenticated.address` 那个可能未就绪的原始字段。
 */
export function useAuthedWalletIdentity(): AuthedWalletIdentity | undefined {
  const branch = useAuthGateBranch();
  const identity = useReadIdentity();
  // 两次判定必然同步：`identity` 与 `branch` 同源于同一次 `useReadIdentity()` 调用图（React 同渲染
  // 内 context 值不变），`branch.kind === "authed"` 与 `identity.status === "authenticated"` 互为充要。
  if (branch.kind !== "authed" || identity.status !== "authenticated") return undefined;
  return { address: branch.address, loginMethod: identity.loginMethod };
}
