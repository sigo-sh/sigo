import type {
  CredentialStatus,
  ModelAccessMode,
  ModelSlot,
  RunFailureReason,
  RunSource,
  RunStatus,
} from "@sigla/agent-tooling";

import type { DailyUsageRatio } from "../entities/allowance";
import type { RoutineRunPayload } from "../entities/run";
import type { BotAvatar } from "./botAvatar";
import type { TemplateKey } from "./enums";

// apps/bot ↔ mobile 的聊天 / bot 管理契约（SIGLA-1656）。HTTP 面与 WS 面的线上形状都在这里，两端同读一份。
//
// 零运行时依赖：本文件经 `.` 门进 mobile，只放类型与字面量常量。

/**
 * WS 关闭码（4000–4999 为应用自定义段，RFC 6455 §7.4.2）：
 * - `sessionInvalid`：用户发起的一轮里复验 users 会话失败（撤销 / 30 天到期），客户端提示重新签名；
 * - `accessRevoked`：连接期间平台全局暂停（SIGLA-1664），客户端重读 `/me` 渲染「维护中」；
 * - `botDeleted`：连接所属 bot 已被删除（含「删除全部 Bot 数据」）。
 *
 * 桌面节点连接另用四个码（ADR-0262 §6，语义见 `desktopNodeProtocol.ts` 的 `DESKTOP_NODE_CLOSE`）：
 * `nodeRemoved` / `nodeDisabled` / `nodeReplaced` / `appOutdated`，执行器收到都不自动重连。
 */
export const BOT_WS_CLOSE = {
  sessionInvalid: 4001,
  accessRevoked: 4003,
  botDeleted: 4004,
  nodeRemoved: 4005,
  nodeDisabled: 4006,
  nodeReplaced: 4007,
  appOutdated: 4008,
} as const;

/**
 * 每个用户发起的聊天帧（`useAgentChat` 的 request body）里带 users 会话 token 的字段名：服务端逐轮复验，
 * 失效以 `BOT_WS_CLOSE.sessionInvalid` 断开。长 token 永不进 URL，只走 TLS 内的帧体（SIGLA-1617）。
 */
export const CHAT_SESSION_TOKEN_FIELD = "sessionToken";

/**
 * 服务端在**提交前**拒掉一条消息时，done 帧 `body` 里的原因码（不产生 Run、消息不落线程）：
 * - `no_credential`：还没接模型；
 * - `invalid_key` / `out_of_credit`：凭证不可用（修好后自动恢复，CONTEXT.md 不变量「没有可用凭证 ⇒ 不产生 Run」）；
 * - `allowance_exhausted`：托管模式下当日平台额度已用完（ADR-0239 §4）；done 帧另带 `resetsAt`（{@link CHAT_REJECT_RESETS_AT_FIELD}）；
 * - `hosted_unavailable`：托管熔断（平台当日总花费到预算，ADR-0239 §8）；接自己的 key 即可继续；
 * - `owner_storage_full`：所有者存储越过硬上限（ADR-0328 §4）：删掉不用的 bot / 文件腾出空间后自动恢复，读与审批照常；
 * - `service_unavailable`：会话复验时 server 不可达（不当成会话失效）。
 */
export const CHAT_REJECT_REASONS = [
  "no_credential",
  "invalid_key",
  "out_of_credit",
  "allowance_exhausted",
  "hosted_unavailable",
  "owner_storage_full",
  "service_unavailable",
] as const;
export type ChatRejectReason = (typeof CHAT_REJECT_REASONS)[number];

/** `allowance_exhausted` 拒绝时 done 帧上的额度重置时刻（ISO）字段名。 */
export const CHAT_REJECT_RESETS_AT_FIELD = "resetsAt";

/**
 * `GET /model-access`（ADR-0239 §3 / §10）：所有者的模型接入方式 + 平台额度用量。只给比例与时刻，**不含美元数、provider、
 * 模型 id**——托管模型对外不起名，额度对外叫 Usage、显示已用比例（ADR-0239「修订」）。
 */
export interface ModelAccessView {
  readonly mode: ModelAccessMode;
  /**
   * 托管熔断中（ADR-0239 §8，SIGLA-1951）：平台级事实，与方式无关地下发；托管模式下发消息会被 `hosted_unavailable` 拒，
   * BYOK 不受影响。壳在熔断期间定时重读，解除即解锁输入栏。
   */
  readonly hostedUnavailable: boolean;
  readonly usage: ModelUsageView;
}

export interface ModelUsageView {
  /** 生效额度桶的已用比例，十进制串、夹在 [0, 1]（服务端 domain calculator 算好，壳只格式化）。 */
  readonly usedRatio: string;
  /** 可用余额 ≤ 0：托管模式下发消息会被 `allowance_exhausted` 拒。 */
  readonly exhausted: boolean;
  /** 每日额度下一次重置（下一个 UTC 0 点，ISO）。 */
  readonly resetsAt: string;
  /**
   * 托管模式下 Routine 当日花费已到上限、Routine 停到何时（= 下一次重置，ISO）；没停 / BYOK / 总额度已耗尽（另有耗尽卡）→ null。
   * 线程内「Routines are paused until HH:mm」提示读它（SIGLA-1949）。
   */
  readonly routinesPausedUntil: string | null;
  /** 起步额度（含入金加赠）到期时刻：生效且还有余额才有，否则 null（壳的「新人加赠 · N 天后到期」随之消失）。 */
  readonly starterExpiresAt: string | null;
  /** 近 7 个 UTC 日（今天在最后）每日额度的已用比例（托管用量柱，SIGLA-1948）。 */
  readonly history: readonly DailyUsageRatio[];
  /**
   * 今天（UTC）云电脑运行的秒数（十进制串，SIGLA-2201，ADR-0255 §3）：用量页「今日云电脑运行 N 分钟」读它，只给时长、不给金额。
   * 所有者没有云电脑权益 → null（那一行不显示）。
   */
  readonly computerRunSecondsToday: string | null;
}

/** 凭证闸：没有可用凭证 ⇒ 不提交、不产生 Run（聊天与服务端派活同一判据）。null = 放行。 */
export function credentialRejectReason(
  credential: { readonly status: CredentialStatus } | null,
): Exclude<ChatRejectReason, "service_unavailable"> | null {
  if (credential === null) return "no_credential";
  return credential.status === "ok" ? null : credential.status;
}

/** `GET /bots` / `POST /bots` / `PATCH /bots/:botId` 回的 bot 摘要。 */
export interface BotView {
  readonly botId: string;
  readonly name: string;
  readonly instructions: string;
  readonly avatar: BotAvatar;
  readonly templateKey: TemplateKey | null;
  readonly notificationsMuted: boolean;
  /** 最后一条消息（user / assistant 皆可）的 ISO 时间；从未对话 = null（SIGLA-1674）。 */
  readonly lastMessageAt: string | null;
  /** 最后一条有文字的消息，折叠空白后服务端截到 140 字符；2 行截断归客户端。 */
  readonly lastMessagePreview: string | null;
  /** 账户级未读：最后一条 assistant 消息晚于上次打开线程。 */
  readonly unread: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** 运行详情里的一次 tool 调用：名字 + 成败 + 错误码 + 耗时（HL 权重只给运营看，不下发）。 */
export interface RunToolCallView {
  readonly seq: number;
  readonly tool: string;
  readonly ok: boolean;
  readonly errorCode: string | null;
  readonly durationMs: number;
  /** 网页类 tool 读过的来源 URL（运行详情的「来源链接」，SIGLA-1659）；非网页类 / 没读到 → null。 */
  readonly sourceUrls: readonly string[] | null;
}

/**
 * `GET /bots/:botId/runs` 的一项：线程里每条 bot 产出的「运行详情」。只有元数据，不含任何对话内容——
 * 「复制诊断信息」就复制这些字段（SIGLA-1646）。
 */
export interface RunView {
  readonly runId: string;
  readonly source: RunSource;
  readonly routineId: string | null;
  readonly status: RunStatus;
  readonly failureReason: RunFailureReason | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly modelSlot: ModelSlot;
  /** 自带 key 的 Run 才有；托管 Run 恒 null（不对用户暴露模型，ADR-0239 §3）。 */
  readonly provider: string | null;
  readonly modelId: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  /** 十进制字符串，展示时标「约」；null = 估不出价。 */
  readonly costEstimateUsd: string | null;
  /** 十进制字符串（美元）：占订阅套餐额度约多少（ADR-0287 §8），展示「占套餐额度约 $x」；null = 不在套餐上。 */
  readonly planAllowanceUsd: string | null;
  readonly toolCallCount: number;
  /** 调了检索供应商的次数（`web_search` + `fetch_url`，计入每日检索配额）。 */
  readonly searchCount: number;
  /**
   * 本 Run 读过网页内容（harness 打的污染标记，SIGLA-1659）：确认卡据此显示「本次回答读过网页内容」+ 来源域名
   *（域名取自 `toolCalls[].sourceUrls`）。
   */
  readonly readUntrusted: boolean;
  /** 本 Run 调过的 tool，按调用顺序（运行详情的「调用的 tool」）。只有名字与结果元数据，不含入参 / 结果。 */
  readonly toolCalls: readonly RunToolCallView[];
  /** 条件命中（仅条件 Routine 发起的 Run，SIGLA-1661，形状归 routines）：线程在 routine 输入消息上展示 observed 与阈值；其余 null。 */
  readonly hits: readonly RoutineRunPayload[] | null;
  /** 这次 Run 的输入消息（用户消息或 routine 输入）。 */
  readonly firstMessageId: string | null;
  /** 这次 Run 写下的 bot 消息；线程里按它把运行详情挂到对应气泡下。 */
  readonly lastMessageId: string | null;
}
