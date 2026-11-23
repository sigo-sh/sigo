// Bot 的「运行时注入」端口（SIGLA-1814）：壳与 context 之间平台差异的全部接缝。
// 两壳各自在装配根注册（slot 见 headless/providers/botRuntimeSlot.ts）；context 内不碰 RN / 浏览器 API。
// 住 infrastructure：`withOwnerSession` 与 headless hook 共用同一份类型，依赖方向只能是 headless → infrastructure。

import type { UIMessage } from "ai";

import type { ConversationReplicaPort } from "@sigla/conversation-store";
import type { UserFlowScope } from "@sigla/users";

/**
 * 所有者会话的非 secret 身份作用域 = users context 的 flow scope + 已就绪会话的身份字段（**不含 token**）。
 * `revision` 必须参与 queryKey / 作废判定：同钱包 signOut→login 后身份相同，但旧请求已不属于新会话。
 */
export type BotOwnerSession = UserFlowScope & {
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

/** 前后台可见性信号：RN `AppState` ↔ 浏览器 `visibilitychange`。 */
export interface BotVisibility {
  readonly isVisible: () => boolean;
  /** 订阅可见性变化，返回取消订阅。 */
  readonly subscribe: (listener: (visible: boolean) => void) => () => void;
}

/**
 * [[本地副本]]的落盘端口（ADR-0230 / ADR-0237）：契约在 `@sigla/conversation-store`，Bot 线程的消息是 `UIMessage`。
 * 壳实现加密存储（web / desktop = IndexedDB + WebCrypto AES-GCM；mobile = kv-store 密文 + Keychain 钥），headless 只读 / 写 / 清。
 */
export type ThreadReplicaPort = ConversationReplicaPort<UIMessage>;

/**
 * [[首页快照]]的落盘端口（ADR-0240）：壳实现与线程副本同库同钥，线程副本 `clear` 时一并清掉，不另开清理路径。
 * 记录内容的形状与解码归 headless，壳只管加密存取。
 */
export interface BotHomeSnapshotPort {
  readonly read: (owner: string, record: string) => Promise<unknown>;
  readonly write: (owner: string, record: string, value: unknown) => Promise<void>;
  readonly remove: (owner: string, record: string) => Promise<void>;
}

/**
 * 本地副本写入前去掉不能留在设备上的内容（ADR-0299 §4，SIGLA-2398：不可训练 connector 的内容）：规则归 connectors，壳把它的实现接进来（SIG-234）。
 * `strip` 原样返回 = 没动；动过的副本按 `strippedVersion` 落版本，下次握手强制整帧补回这些 tool part。
 */
export interface ReplicaContentFilter {
  readonly strip: (message: UIMessage) => UIMessage;
  readonly strippedVersion: number;
}

export interface BotRuntime {
  /** 当前网络的 apps/bot origin（函数：网络可切；开发期覆盖也在壳里解析）。 */
  readonly botOrigin: () => string;
  readonly readOwnerCredential: (session: BotOwnerSession) => Promise<OwnerCredentialRead>;
  /** 服务端明确拒绝（401 / WS 4001）时结束**发起这次请求的那条**会话；旧 401 不动新会话。 */
  readonly settleRejectedSession: (session: BotOwnerSession) => Promise<RejectedSessionOutcome>;
  readonly visibility: BotVisibility;
  readonly randomId: () => string;
  /** 本地副本端口；null = 只用内存（冷启动没有副本，经「骨架 → 内容」一次切换）。 */
  readonly threadReplica: ThreadReplicaPort | null;
  /** 副本写入前的内容过滤（必给：漏接会把不可训练内容留在设备上）。 */
  readonly replicaContentFilter: ReplicaContentFilter;
  /** 首页快照端口；null = 只用内存（冷启动没有快照，经骨架到内容）。 */
  readonly homeSnapshot: BotHomeSnapshotPort | null;
}
