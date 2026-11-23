// AuthGate 分支判定（SIGLA-822/824，父票 SIGLA-820；承 ADR-0141 / ADR-0055 Addendum）—— 把
// `ReadIdentity` 的 4 态收敛成壳级渲染门的 3 分支。纯函数、React-free，与 `resolveReadIdentity` 同处同测。
//
// 🔒 「连接钱包」CTA 只属于**确已未认证**那一态（ADR-0055 Addendum：`SignedOut` 是唯一该显示
// 连接钱包的态，登录后绝不退化成 `SignedOut`）。身份**未定**时该渲染什么，Addendum 没写，
// 由 ADR-0141 补上：渲染骨架，不渲染 CTA。首页此前把「未定」塌进 guest 分支，就是该条文的违反。
//
// @see docs/adr/0141-optimistic-restored-identity-not-optimistic-financial-values.md
import type { Address } from "@sigla/shared-kernel";

import type { ReadIdentity } from "./readIdentityContext";

/**
 * 渲染门的三分支。`authed` 带出地址，消费点不必再从 `ReadIdentity` 里二次收窄
 * ——「消费点各自发明分支」正是本次缺陷的成因（ADR-0141 决策 3）。
 *
 * `guest.reason` 是 SIGLA-824 全屏迁移时补的：`unconfigured`（SIGLA-824 时 = 登录未配置；SIGLA-1541 起账户树
 * 恒挂，只剩「不在 provider 树内」一种来源，生产不可达）与 `unauthenticated`（用户确已登出）对**渲染 CTA**这件事等价（ADR-0141
 * 「罩面外」第一条），但 Deposit/Withdraw/Portfolio 这类屏在 `unconfigured` 下要出的是「登录未配置」
 * 诊断文案，而不是一个点了也签不了的「登录」CTA——两者塌成一个不带 reason 的 `guest` 会让后者
 * 悄悄消失。`reason` 不是 `status` 的马甲：只有 guest 分支带它，字面量也从 4 态收成 2 态，
 * 不构成 `screen-identity-gate` 规则想拦的「裸读判别式」。
 */
export type AuthGateBranch =
  | { readonly kind: "pending" }
  | { readonly kind: "guest"; readonly reason: "unconfigured" | "unauthenticated" }
  | { readonly kind: "authed"; readonly address: Address };

export function selectAuthGateBranch(identity: ReadIdentity): AuthGateBranch {
  // `unconfigured`（不在账户 provider 树内）与 `unauthenticated` 同归 guest：
  // 前者恒不会再有身份到来，等骨架等不到东西（ADR-0141「罩面外」第一条，行为与今日一致）。
  // `reason` 只留给需要区分「未配置」与「确已登出」两种诊断文案的消费点，CTA 型消费点忽略即可。
  if (identity.status === "unconfigured") {
    return { kind: "guest", reason: "unconfigured" };
  }
  if (identity.status === "unauthenticated") {
    return { kind: "guest", reason: "unauthenticated" };
  }
  // `loading` 与「已认证但地址未就位」是同一件事：**还不知道**。
  if (identity.status === "loading" || identity.address === undefined) {
    return { kind: "pending" };
  }
  return { kind: "authed", address: identity.address };
}
