// strategy 的「运行时注入」端口（SIGLA-1978）：壳与 context 之间平台差异的全部接缝——strategy Worker 的 origin、users 会话
// token 的即时读取与 401 收口。两壳各自在装配根注册（slot 见 headless/providers/strategyRuntimeSlot.ts）；context 内不碰 RN /
// 浏览器 API。契约由使用方定义（2026-11-05 大佬裁决：不与 Bot 共用一份类型），形状与 Bot 的 `BotRuntime` 的会话部分一致，
// 壳里同一份 token 读取与 401 收口可以同时注入两边。
// 住 infrastructure：`withOwnerSession` 与 headless hook 共用同一份类型，依赖方向只能是 headless → infrastructure。

import type { UserFlowScope } from "@sigla/users";

import type { StrategyApi } from "./strategyApi";

/**
 * 所有者会话的非 secret 身份作用域 = users context 的 flow scope + 已就绪会话的身份字段（**不含 token**）。
 * `revision` 参与 queryKey：同钱包 signOut→login 后身份相同，但旧会话的缓存与请求已不属于新会话。
 */
export type StrategyOwnerSession = UserFlowScope & {
  readonly status: "ready";
  readonly apiOrigin: string;
  readonly walletAddress: string;
  readonly userId: string;
  readonly sessionPresent: true;
};

/**
 * 即时读 access token 的结果（只给请求当场用，不得进 state / queryKey / 日志）：
 * `stale` = 实时 scope 已不是这次意图（切身份 / 重新登录 / 已退出）；`missing` = scope 当前但本机没有有效记录。
 */
export type OwnerCredentialRead =
  | { readonly kind: "ok"; readonly accessToken: string }
  | { readonly kind: "missing" }
  | { readonly kind: "stale" };

/** 401 收口结果：`stale` = 会话仍在（期间已换新会话，或刷新换出了新 access），什么都没清；`cleared` = 会话已结束。 */
export type RejectedSessionOutcome = "cleared" | "stale";

export interface StrategyRuntime {
  /** 当前网络的 apps/strategy origin（函数：网络可切；开发期覆盖也在壳里解析）。 */
  readonly strategyOrigin: () => string;
  readonly readOwnerCredential: (session: StrategyOwnerSession) => Promise<OwnerCredentialRead>;
  /** 服务端明确拒绝（401）时结束**发起这次请求的那条**会话；旧 401 不动新会话。 */
  readonly settleRejectedSession: (
    session: StrategyOwnerSession,
  ) => Promise<RejectedSessionOutcome>;
  /**
   * strategy Worker 的 HTTP 客户端工厂；缺省走 `createStrategyApi`（ky 直连 origin）。两壳不注入，只给 `/testing` 的 fake
   * runtime 换成内存替身，让真 hook 跑在假数据上（ADR-0323 §5）。
   */
  readonly createApi?: (origin: string, accessToken: string) => StrategyApi;
}
