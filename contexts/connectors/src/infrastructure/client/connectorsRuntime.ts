import type { UserFlowScope } from "@sigla/users";

// connectors 的「运行时注入」端口（ADR-0323 §5 `*RuntimeSlot` 形态）：Skill 管理的 headless hook 只认本 context
// 声明的最小形状，由壳用同一份所有者会话实现（与 bot 的 `BotRuntime` 同源，connectors 不 import bot）。

/**
 * 所有者会话的非 secret 身份作用域 = users context 的 flow scope + 已就绪会话的身份字段（**不含 token**）。与 bot 的 `BotOwnerSession`
 * 同形（各使用方自定义契约，users 是身份基座、只取类型）；`revision` 等作用域字段由壳的会话带着，原样回交给 runtime。
 */
export type OwnerSessionRef = UserFlowScope & {
  readonly status: "ready";
  readonly apiOrigin: string;
  readonly walletAddress: string;
  readonly userId: string;
  readonly sessionPresent: true;
};

/**
 * 即时读 access token 的结果（只给请求当场用，不得进 state / queryKey / 日志）：
 * `stale` = 实时 scope 已不是这次意图；`missing` = scope 当前但本机没有有效记录。
 */
export type OwnerCredentialRead =
  | { readonly kind: "ok"; readonly accessToken: string }
  | { readonly kind: "missing" }
  | { readonly kind: "stale" };

/** 401 收口结果：`stale` = 什么都没清；`cleared` = 会话已结束。 */
export type RejectedSessionOutcome = "cleared" | "stale";

/** 前台可见性信号：RN `AppState` ↔ 浏览器 `visibilitychange`（授权返回后据此刷新连接状态）。 */
export interface ConnectorsVisibility {
  readonly isVisible: () => boolean;
  /** 订阅可见性变化，返回取消订阅。 */
  readonly subscribe: (listener: (visible: boolean) => void) => () => void;
}

export interface ConnectorsRuntime {
  /** 当前网络的 apps/bot origin（函数：网络可切）。 */
  botOrigin(): string;
  readOwnerCredential(session: OwnerSessionRef): Promise<OwnerCredentialRead>;
  /** 服务端明确拒绝（401）时结束**发起这次请求的那条**会话；旧 401 不动新会话。 */
  settleRejectedSession(session: OwnerSessionRef): Promise<RejectedSessionOutcome>;
  readonly visibility: ConnectorsVisibility;
}
