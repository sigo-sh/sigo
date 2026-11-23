/**
 * sessionDisplay — 会话态 → My Predictions 的两个显示判据。
 *
 * 抽成纯函数（而非埋在组件里）是为了让下面这三条**反直觉的裁决**能被测试钉住——
 * 它们每一条都对应一个真实踩过的坑：
 *
 * 1. 🔴 `NeedsApproval` **照常出数**——只读查询 key 在 master 地址上、**不等 `TradingSigner`**
 *    （ADR-0013）。把它当「未就绪」= 把一个只读的 Polymarket 面**门控在 Hyperliquid 交易就绪背后**。
 * 2. 🔴 `Initializing`/`Preparing`/`Resolving` → **骨架，绝不闪连接 CTA**（ADR-0055 Addendum：
 *    会话态未定时闪 CTA 会让已登录用户看到「连接钱包」）。
 * 3. `WrongRole` → **照常出数**。那是 **HL 概念**（用户拿 agent 当 master 连进来了），对只读
 *    Polymarket 面不该拦：那个地址依然是个合法的、可查询的地址，我们本就只拿它当查询参数。
 */
import type { SessionStateKind } from "@sigla/account";

export interface SessionDisplay {
  /** 出连接钱包 CTA。**⟺ 确信用户未登录**（ADR-0055 Addendum 的硬不变量）。 */
  readonly isSignedOut: boolean;
  /** 出骨架（会话态未定，说不清登没登）。 */
  readonly isSessionResolving: boolean;
}

export function sessionDisplay(kind: SessionStateKind): SessionDisplay {
  return {
    isSignedOut: kind === "SignedOut",
    isSessionResolving: kind === "Initializing" || kind === "Preparing" || kind === "Resolving",
  };
}

/**
 * 「该不该把这个用户当**未登录**看」——`sessionDisplay(kind).isSignedOut` 再叠一条 DEV 覆盖豁免。
 *
 * 🔴 收成一处而非各面各写一遍：**DEV 覆盖生效时会话态不该遮蔽数据**（覆盖的意义就是脱离身份验数据链），
 * 而这条规则现在有两个消费面——mine 整页与顶栏账户下拉。两份拷贝迟早漂成「一个面能验、另一个面
 * 空着」，那正是本仓踩过的 seam bug 形状（调试路径与真实路径在测两种不同的东西，ADR-0065 Addendum 6）。
 *
 * 它同时是「未登录 ⇒ 余额块整块不渲」那条判据的真正裁决点（ADR-0065 A-19.4）：组件测守的是
 * 拿到 `true` 之后渲什么，这里守的是**什么时候是 `true`**。
 */
export function isSignedOutForAccountData(
  kind: SessionStateKind,
  { isDebugOverride }: { readonly isDebugOverride: boolean },
): boolean {
  return sessionDisplay(kind).isSignedOut && !isDebugOverride;
}
