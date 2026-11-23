// 群发送前的同步规则（ADR-0282 §2 R1–R6 + R11 媒体档，SIGLA-2302）：全部是确定性纯函数，跑在群 DO 里、
// 落库之前，零网络 I/O。规则用到的外部事实（成员行的信任档快照、群配置、令牌桶 / 重复正文的落库状态）
// 都由调用方先读好传进来；这里只算「放不放行、拒绝码、还要等几秒」。
//
// 阈值来源：自建群 / 官方群 = 建群时写进群 DO `group_profile.moderation_json` 的配置；自动群 = 按引用读模板当前版本
//（连接时注入群 DO）+ 单群覆盖（ADR-0280 §6，SIGLA-2346），只有频道名与默认频道慢速是落地时一次性用的。
// 规则顺序与豁免照 ADR-0282 §2：先命中先拒；R6 密钥对所有人无豁免（保护发送者自己）。
import type { ChannelAudience, ChannelPostPolicy, GroupRole } from "../social.types";
import type { GroupMentionEntity } from "../value-objects/groupProtocol";
import { groupPostDenialOf, type GroupPostDenial } from "./groupChannels";
import { groupLinkHostAllowed, groupLinkHostOf, type GroupLinkEntity } from "./groupLinks";
import { groupMentionDenialOf } from "./groupMentions";
import { groupRoleRank, isGroupStaff } from "./groupRoles";
import type { GroupTrustTier } from "./groupTrustTier";

/** 群审核配置：模板 / 自建群默认配置的字段（ADR-0282 §2 §3）。 */
export interface GroupModerationConfig {
  /** R2 入群冷静期（秒）。 */
  readonly joinCooldownSeconds: number;
  /** R3 令牌桶窗口（秒）与窗口内条数；新成员档单独一档。 */
  readonly rateLimitWindowSeconds: number;
  readonly rateLimitMessages: number;
  readonly newMemberRateLimitMessages: number;
  /** R5 重复正文的窗口（秒）。 */
  readonly duplicateWindowSeconds: number;
  /** AutoMod：窗口（秒）内被拒达到阈值 → 自动禁言（秒）。 */
  readonly autoModWindowSeconds: number;
  readonly autoModDenials: number;
  readonly autoModMuteSeconds: number;
  /** 落地时默认频道的慢速模式（秒，ADR-0282 §2 R4 档位）。 */
  readonly defaultSlowModeSeconds: number;
  /** 防突袭阈值（ADR-0282 §2）：1 分钟加入数、相对前 1 小时均值的倍数、自动开启时长（秒）。 */
  readonly raidJoinPerMinute: number;
  readonly raidJoinMultiplier: number;
  readonly raidDurationSeconds: number;
  /** R9 提及上限（ADR-0282 §2）：单条 @ 用户数，普通成员 / 新成员档。 */
  readonly mentionLimit: number;
  readonly newMemberMentionLimit: number;
  /** 被这么多位非新成员举报即自动待审（ADR-0282 §5）。 */
  readonly autoHoldReports: number;
}

/** 慢速模式档位（ADR-0282 §2 R4，照 Discord，6 小时上限）。0 = 不开。 */
export const GROUP_SLOW_MODE_TIERS = [0, 5, 10, 30, 60, 300, 900, 3_600, 21_600] as const;

/** 自建群默认配置：冷静期 / 限速 / 重复 / AutoMod 都用 ADR 的默认值，慢速模式默认不开。 */
export const USER_GROUP_MODERATION: GroupModerationConfig = {
  joinCooldownSeconds: 10 * 60,
  rateLimitWindowSeconds: 10,
  rateLimitMessages: 5,
  newMemberRateLimitMessages: 1,
  duplicateWindowSeconds: 60,
  autoModWindowSeconds: 60,
  autoModDenials: 5,
  autoModMuteSeconds: 10 * 60,
  defaultSlowModeSeconds: 0,
  raidJoinPerMinute: 100,
  raidJoinMultiplier: 10,
  raidDurationSeconds: 30 * 60,
  mentionLimit: 5,
  newMemberMentionLimit: 1,
  autoHoldReports: 3,
};

/** 自动群默认配置：其余同自建群，默认频道慢速 5 秒（ADR-0282 §2 默认值）。 */
export const AUTO_GROUP_MODERATION: GroupModerationConfig = {
  ...USER_GROUP_MODERATION,
  defaultSlowModeSeconds: 5,
};

function intIn(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

/**
 * 模板正文 / 单群覆盖里的审核配置 → 完整配置；缺项与坏值逐项退回 `fallback`，不让一项坏值拖垮整群。
 * `slowMode` 单独钳到档位集合（不是档位就退回默认档）。
 */
export function parseGroupModerationConfig(
  value: unknown,
  fallback: GroupModerationConfig,
): GroupModerationConfig {
  if (typeof value !== "object" || value === null) return fallback;
  const record = value as Record<string, unknown>;
  const slowMode = GROUP_SLOW_MODE_TIERS.includes(
    record["defaultSlowModeSeconds"] as (typeof GROUP_SLOW_MODE_TIERS)[number],
  )
    ? (record["defaultSlowModeSeconds"] as number)
    : fallback.defaultSlowModeSeconds;
  return {
    joinCooldownSeconds: intIn(
      record["joinCooldownSeconds"],
      0,
      7 * 24 * 60 * 60,
      fallback.joinCooldownSeconds,
    ),
    rateLimitWindowSeconds: intIn(
      record["rateLimitWindowSeconds"],
      1,
      3_600,
      fallback.rateLimitWindowSeconds,
    ),
    rateLimitMessages: intIn(record["rateLimitMessages"], 1, 100, fallback.rateLimitMessages),
    newMemberRateLimitMessages: intIn(
      record["newMemberRateLimitMessages"],
      1,
      100,
      fallback.newMemberRateLimitMessages,
    ),
    duplicateWindowSeconds: intIn(
      record["duplicateWindowSeconds"],
      0,
      3_600,
      fallback.duplicateWindowSeconds,
    ),
    autoModWindowSeconds: intIn(
      record["autoModWindowSeconds"],
      1,
      3_600,
      fallback.autoModWindowSeconds,
    ),
    autoModDenials: intIn(record["autoModDenials"], 1, 100, fallback.autoModDenials),
    autoModMuteSeconds: intIn(
      record["autoModMuteSeconds"],
      1,
      28 * 24 * 60 * 60,
      fallback.autoModMuteSeconds,
    ),
    defaultSlowModeSeconds: slowMode,
    raidJoinPerMinute: intIn(record["raidJoinPerMinute"], 1, 100_000, fallback.raidJoinPerMinute),
    raidJoinMultiplier: intIn(record["raidJoinMultiplier"], 1, 1_000, fallback.raidJoinMultiplier),
    raidDurationSeconds: intIn(
      record["raidDurationSeconds"],
      60,
      7 * 24 * 60 * 60,
      fallback.raidDurationSeconds,
    ),
    mentionLimit: intIn(record["mentionLimit"], 1, 20, fallback.mentionLimit),
    newMemberMentionLimit: intIn(
      record["newMemberMentionLimit"],
      1,
      20,
      fallback.newMemberMentionLimit,
    ),
    autoHoldReports: intIn(record["autoHoldReports"], 1, 100, fallback.autoHoldReports),
  };
}

/** 审核配置字段的允许范围（与 `parseGroupModerationConfig` 的钳位一致；运营台保存用严格版）。 */
const MODERATION_RANGES: Readonly<Record<keyof GroupModerationConfig, readonly [number, number]>> =
  {
    joinCooldownSeconds: [0, 7 * 24 * 60 * 60],
    rateLimitWindowSeconds: [1, 3_600],
    rateLimitMessages: [1, 100],
    newMemberRateLimitMessages: [1, 100],
    duplicateWindowSeconds: [0, 3_600],
    autoModWindowSeconds: [1, 3_600],
    autoModDenials: [1, 100],
    autoModMuteSeconds: [1, 28 * 24 * 60 * 60],
    defaultSlowModeSeconds: [0, 6 * 60 * 60],
    raidJoinPerMinute: [1, 100_000],
    raidJoinMultiplier: [1, 1_000],
    raidDurationSeconds: [60, 7 * 24 * 60 * 60],
    mentionLimit: [1, 20],
    newMemberMentionLimit: [1, 20],
    autoHoldReports: [1, 100],
  };

/** 运营台显示字段允许范围（与保存校验同一份）。 */
export function groupModerationRangeOf(
  key: keyof GroupModerationConfig,
): readonly [number, number] {
  return MODERATION_RANGES[key];
}

/**
 * 运营台写模板 / 单群覆盖时的严格版（SIGLA-2314）：缺项保留 `fallback`，给了坏值整份拒绝——
 * 读路径仍用宽松解析（历史数据不因一项坏值作废），只有保存要保证写进去的每项都合法。
 */
export function validateGroupModerationPatch(
  value: unknown,
  fallback: GroupModerationConfig,
):
  | { readonly ok: true; readonly config: GroupModerationConfig }
  | { readonly ok: false; readonly error: "INVALID_MODERATION" } {
  if (value === undefined) return { ok: true, config: fallback };
  if (typeof value !== "object" || value === null)
    return { ok: false, error: "INVALID_MODERATION" };
  const record = value as Record<string, unknown>;
  const next: { -readonly [K in keyof GroupModerationConfig]: GroupModerationConfig[K] } = {
    ...fallback,
  };
  for (const [key, range] of Object.entries(MODERATION_RANGES) as Array<
    [keyof GroupModerationConfig, readonly [number, number]]
  >) {
    const raw = record[key];
    if (raw === undefined) continue;
    if (key === "defaultSlowModeSeconds") {
      if (!GROUP_SLOW_MODE_TIERS.includes(raw as (typeof GROUP_SLOW_MODE_TIERS)[number]))
        return { ok: false, error: "INVALID_MODERATION" };
      next[key] = raw as number;
      continue;
    }
    if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < range[0] || raw > range[1])
      return { ok: false, error: "INVALID_MODERATION" };
    next[key] = raw;
  }
  return { ok: true, config: next };
}

/**
 * 读路径的单群覆盖（群 DO 里存的）：只保留显式给过且合法的字段，坏值逐项丢掉——
 * 部分覆盖不能被补成整份覆盖，否则没覆盖的字段就再也跟不上模板（SIGLA-2346 复核 SIGLA-2314）。
 */
export function parseGroupModerationOverrides(value: unknown): Partial<GroupModerationConfig> {
  if (typeof value !== "object" || value === null) return {};
  const record = value as Record<string, unknown>;
  const overrides: { -readonly [K in keyof GroupModerationConfig]?: GroupModerationConfig[K] } = {};
  for (const [key, range] of Object.entries(MODERATION_RANGES) as Array<
    [keyof GroupModerationConfig, readonly [number, number]]
  >) {
    const raw = record[key];
    if (raw === undefined) continue;
    if (key === "defaultSlowModeSeconds") {
      if (GROUP_SLOW_MODE_TIERS.includes(raw as (typeof GROUP_SLOW_MODE_TIERS)[number]))
        overrides[key] = raw as number;
      continue;
    }
    if (typeof raw === "number" && Number.isSafeInteger(raw) && raw >= range[0] && raw <= range[1])
      overrides[key] = raw;
  }
  return overrides;
}

/**
 * 单群覆盖只冻结显式给过的字段（其余继续跟随模板）；坏值整份拒绝。
 */
export function validateGroupModerationOverrides(
  value: unknown,
):
  | { readonly ok: true; readonly overrides: Partial<GroupModerationConfig> }
  | { readonly ok: false; readonly error: "INVALID_MODERATION" } {
  if (value === undefined) return { ok: true, overrides: {} };
  if (typeof value !== "object" || value === null)
    return { ok: false, error: "INVALID_MODERATION" };
  const record = value as Record<string, unknown>;
  const overrides: { -readonly [K in keyof GroupModerationConfig]?: GroupModerationConfig[K] } = {};
  for (const [key, range] of Object.entries(MODERATION_RANGES) as Array<
    [keyof GroupModerationConfig, readonly [number, number]]
  >) {
    const raw = record[key];
    if (raw === undefined) continue;
    if (key === "defaultSlowModeSeconds") {
      if (!GROUP_SLOW_MODE_TIERS.includes(raw as (typeof GROUP_SLOW_MODE_TIERS)[number]))
        return { ok: false, error: "INVALID_MODERATION" };
      overrides[key] = raw as number;
      continue;
    }
    if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < range[0] || raw > range[1])
      return { ok: false, error: "INVALID_MODERATION" };
    overrides[key] = raw;
  }
  return { ok: true, overrides };
}

/** 发送被拒的码（ADR-0282 §2 R1–R11；R7–R10 随 SIGLA-2303 加入）。 */
export type GroupSendDenial =
  | GroupPostDenial
  | "JOIN_COOLDOWN"
  | "RATE_LIMITED"
  | "SLOW_MODE"
  | "DUPLICATE"
  | "SECRET_DETECTED"
  | "LINK_NOT_ALLOWED"
  | "ADDRESS_NOT_ALLOWED"
  | "TOO_MANY_MENTIONS"
  | "MENTION_ALL_FORBIDDEN"
  | "BLOCKED_TERM"
  | "RAID_MODE"
  | "MEDIA_NOT_ALLOWED";

/** 发送路径读到的成员行快照（信任档 / 禁言 / 社交撤权 / 社区规则同意）。 */
export interface GroupSendMemberFacts {
  readonly role: GroupRole;
  readonly joinedAtMs: number | null;
  readonly trustTier: GroupTrustTier;
  /** AutoMod 自动禁言的到期时刻；null = 没被禁言。 */
  readonly timedOutUntilMs: number | null;
  /** 平台级社交撤权（ADR-0282 §8）的快照。 */
  readonly suspended: boolean;
  /** 社区规则同意的快照（ADR-0282 §8）。 */
  readonly termsAccepted: boolean;
}

/** 令牌桶的落库状态：`tokens` 是当前可用条数，`updatedAtMs` 是上次结算时刻。 */
export interface GroupRateBucketState {
  readonly tokens: number;
  readonly updatedAtMs: number;
}

/** 正文类规则读到的事实（R6–R10，ADR-0282 §2）：由调用方先抽好 entity、查好词表再传进来。 */
export interface GroupContentFacts {
  /** 服务端抽出的外链 entity（规范化 URL）。 */
  readonly links: readonly GroupLinkEntity[];
  /** 平台白名单 + 群白名单（已合并、已规范化）。 */
  readonly linkWhitelist: readonly string[];
  readonly addressDetected: boolean;
  /** 平台词表命中（对所有人无豁免）。 */
  readonly platformBlockedTermHit: boolean;
  /** 群词表命中（admin 及以上 / 运营豁免）。 */
  readonly groupBlockedTermHit: boolean;
  /** 这条要 @ 的 entity（R9 计数只算 user，`@全体` 由 `normalizeGroupMentions` 判权限）。 */
  readonly mentions: readonly GroupMentionEntity[];
  /** R9 本群的提及上限（模板 / 单群覆盖；缺省 = ADR 默认值）。 */
  readonly mentionLimits?: { readonly standard: number; readonly newMember: number };
  /** 链接区间之外的正文命中密钥强证据（R6）。 */
  readonly secretDetected: boolean;
}

/**
 * R6–R10 的判定（发送与编辑共用）：先命中先拒。返回 null = 这批内容放行。
 * staff 一词不豁免内容规则：R6 对所有人；R7 / R8 / R10（群词表）只豁免 admin 及以上与运营账号（ADR-0282 §4）。
 */
export function groupContentDenialOf(
  content: GroupContentFacts,
  role: GroupRole | null,
  tier: GroupTrustTier,
  /** 运营账号（ADR-0283 §6）：R7 / R8 / R10 群词表豁免（ADR-0282 §4）。 */
  operator = false,
): GroupSendDenial | null {
  if (content.secretDetected) return "SECRET_DETECTED";
  const bypass = operator || (role !== null && groupRoleRank(role) >= groupRoleRank("admin"));
  if (content.links.length > 0) {
    // 新成员档连白名单链接也不能发；admin 及以上（含自建群 owner）豁免（ADR-0282 §2 R7）。
    if (!bypass && tier === "new") return "LINK_NOT_ALLOWED";
    if (
      !bypass &&
      !content.links.every((link) => {
        const host = groupLinkHostOf(link.href);
        return host !== null && groupLinkHostAllowed(host, content.linkWhitelist);
      })
    )
      return "LINK_NOT_ALLOWED";
  }
  if (content.addressDetected && !bypass) return "ADDRESS_NOT_ALLOWED";
  const mentionDenial = groupMentionDenialOf(content.mentions, tier, content.mentionLimits);
  if (mentionDenial !== null) return mentionDenial;
  if (content.platformBlockedTermHit) return "BLOCKED_TERM";
  // admin 及以上只豁免群词表，平台词表照拦（ADR-0282 §4）。
  if (content.groupBlockedTermHit && !bypass) return "BLOCKED_TERM";
  return null;
}

export interface GroupSendFacts {
  readonly role: GroupRole | null;
  readonly audience: ChannelAudience;
  readonly postPolicy: ChannelPostPolicy;
  readonly archived: boolean;
  readonly member: GroupSendMemberFacts | null;
  /** 本频道当前的慢速模式（秒）。 */
  readonly slowModeSeconds: number;
  /** 同一人在本频道上一次成功发言的时刻（慢速模式用）。 */
  readonly channelLastSentAtMs: number | null;
  /** 本群的令牌桶状态；null = 还没有记录（满桶）。 */
  readonly bucket: GroupRateBucketState | null;
  /** 同一人 60 秒内上一次成功发言的正文指纹与时刻（R5）。 */
  readonly duplicateKey: string | null;
  readonly duplicateAtMs: number | null;
  /** 这次要发的正文指纹；null = 纯图片 / 卡片，不参与 R5。 */
  readonly bodyKey: string | null;
  /** 这次要发图片（R11：新成员档不能发图）。 */
  readonly hasAttachments: boolean;
  /** 正文命中私信密钥强证据（R6）。`content` 给了时以 content 为准（链接区间之外扫）。 */
  readonly secretDetected: boolean;
  /** 正文类事实（R6–R10）；卡片 / 纯图片消息没有正文 → null / 省略。 */
  readonly content?: GroupContentFacts | null;
  /** 运营账号（ADR-0283 §6）：R7 / R8 / R10 群词表豁免。 */
  readonly operator?: boolean;
  /** 防突袭开启后加入的成员（Raid Mode）：不论信任档都不能发言。 */
  readonly raidRestricted?: boolean;
  readonly config: GroupModerationConfig;
  readonly nowMs: number;
}

export interface GroupSendDecision {
  readonly allowed: boolean;
  readonly code: GroupSendDenial | null;
  /** 还要等几秒（RATE_LIMITED / SLOW_MODE / DUPLICATE / JOIN_COOLDOWN / TIMED_OUT）；其余为 null。 */
  readonly retryAfterSeconds: number | null;
  /** 放行时已扣掉这一条的令牌桶状态（调用方落库）；被拒时是结算后的当前状态。 */
  readonly bucket: GroupRateBucketState;
}

function secondsUntil(targetMs: number, nowMs: number): number {
  // 秒数向上取整（把「还要等」算够）：+999 后截断，避开浮点取整的精度闸。
  return Math.max(0, Math.trunc((targetMs - nowMs + 999) / 1000));
}

/** 这一档的令牌桶容量与回填速率（每秒）。新成员档更低（ADR-0282 §2 R3）。 */
export function groupRateBucketLimits(
  config: GroupModerationConfig,
  tier: GroupTrustTier,
): { readonly capacity: number; readonly refillPerSecond: number } {
  const capacity = tier === "new" ? config.newMemberRateLimitMessages : config.rateLimitMessages;
  return { capacity, refillPerSecond: capacity / config.rateLimitWindowSeconds };
}

/** 把桶结算到 `nowMs`（单调回填、封顶容量）。时钟回拨不让桶倒退。 */
export function groupRateBucketAt(
  previous: GroupRateBucketState | null,
  limits: { readonly capacity: number; readonly refillPerSecond: number },
  nowMs: number,
): GroupRateBucketState {
  if (previous === null) return { tokens: limits.capacity, updatedAtMs: nowMs };
  // 时钟回拨不让桶倒退：结算时刻也不往回写。
  if (nowMs <= previous.updatedAtMs) return previous;
  const elapsedMs = nowMs - previous.updatedAtMs;
  const tokens = Math.min(
    limits.capacity,
    Math.max(0, previous.tokens) + (elapsedMs / 1000) * limits.refillPerSecond,
  );
  return { tokens, updatedAtMs: nowMs };
}

/** 桶里不够一条时还要等几秒。 */
export function groupRateRetryAfterSeconds(
  bucket: GroupRateBucketState,
  refillPerSecond: number,
): number {
  if (bucket.tokens >= 1) return 0;
  const missing = 1 - bucket.tokens;
  // 回填到一条所需毫秒（向上取整到秒），再加一毫秒保证不会提前放行。
  const retryMs = (missing / refillPerSecond) * 1000;
  return Math.max(1, Math.trunc((retryMs + 999) / 1000));
}

/**
 * 正文指纹（R5）：NFKC + 去首尾空白 + 压空白 + 小写，再做 64 位（两个 32 位 FNV-1a 拼起来）指纹。
 * 只落指纹不落正文——被拒的消息不保留内容（ADR-0282 §5 保留表）。
 */
export function normalizeGroupDuplicateText(text: string): string {
  return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function fnv1a32(text: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function groupDuplicateKeyOf(text: string): string {
  const normalized = normalizeGroupDuplicateText(text);
  if (normalized === "") return "";
  const high = fnv1a32(normalized, 0x811c9dc5);
  const low = fnv1a32(normalized, 0x050c5d1f);
  return `${high.toString(16).padStart(8, "0")}${low.toString(16).padStart(8, "0")}:${normalized.length}`;
}

/**
 * R1–R6 + R11 的判定。返回拒绝码与剩余秒数；放行时带上已扣一条的桶。
 * staff（moderator 及以上）豁免 R2 / R3 / R4 / R5；R6 密钥与 R11 媒体不豁免。
 */
export function groupSendDecisionOf(facts: GroupSendFacts): GroupSendDecision {
  const config = facts.config;
  const tier = facts.member?.trustTier ?? "new";
  const limits = groupRateBucketLimits(config, tier);
  const bucket = groupRateBucketAt(facts.bucket, limits, facts.nowMs);
  const staff = facts.role !== null && isGroupStaff(facts.role);

  const deny = (code: GroupSendDenial, retryAfterSeconds: number | null): GroupSendDecision => ({
    allowed: false,
    code,
    retryAfterSeconds,
    bucket,
  });

  // R1 资格：归档 / 非成员 / 频道权限 / 禁言 / 社交撤权 / 社区规则同意。
  const eligibility = groupPostDenialOf({
    role: facts.role,
    audience: facts.audience,
    postPolicy: facts.postPolicy,
    archived: facts.archived,
    timedOutUntilMs: facts.member?.timedOutUntilMs ?? null,
    suspended: facts.member?.suspended ?? false,
    termsAccepted: facts.member?.termsAccepted ?? true,
    nowMs: facts.nowMs,
  });
  if (eligibility === "TIMED_OUT") {
    return deny(
      eligibility,
      facts.member?.timedOutUntilMs == null
        ? null
        : secondsUntil(facts.member.timedOutUntilMs, facts.nowMs),
    );
  }
  if (eligibility !== null) return deny(eligibility, null);

  // 防突袭（ADR-0282 §2）：开启期间新加入的成员不论信任档都不能发言；staff 不豁免（防的是新号），
  // 但运营账号的平台角色豁免（ADR-0283 §6，SIGLA-2314 与 R7 / R8 / R10 群词表同一口径）。
  if (facts.raidRestricted === true && facts.operator !== true) return deny("RAID_MODE", null);

  // R2 入群冷静期：公开群里入群不满 10 分钟不能发言；可信与 staff 豁免。
  const member = facts.member;
  if (!staff && tier !== "verified" && member?.joinedAtMs != null) {
    const readyAtMs = member.joinedAtMs + config.joinCooldownSeconds * 1000;
    if (facts.nowMs < readyAtMs) return deny("JOIN_COOLDOWN", secondsUntil(readyAtMs, facts.nowMs));
  }

  // R3 每人每群令牌桶（跨频道合计）：不够一条就带 retryAfter。
  if (!staff && bucket.tokens < 1)
    return deny("RATE_LIMITED", groupRateRetryAfterSeconds(bucket, limits.refillPerSecond));

  // R4 慢速模式（频道级最小间隔）：staff 豁免。
  if (!staff && facts.slowModeSeconds > 0 && facts.channelLastSentAtMs !== null) {
    const readyAtMs = facts.channelLastSentAtMs + facts.slowModeSeconds * 1000;
    if (facts.nowMs < readyAtMs) return deny("SLOW_MODE", secondsUntil(readyAtMs, facts.nowMs));
  }

  // R5 60 秒内同样的归一化正文：staff 豁免；只在有正文时判（纯图片 / 卡片不比正文）。
  if (!staff && facts.bodyKey !== null && facts.bodyKey !== "") {
    if (facts.duplicateKey === facts.bodyKey && facts.duplicateAtMs !== null) {
      const readyAtMs = facts.duplicateAtMs + config.duplicateWindowSeconds * 1000;
      if (facts.nowMs < readyAtMs) return deny("DUPLICATE", secondsUntil(readyAtMs, facts.nowMs));
    }
  }

  // R6 密钥强证据 + R7–R10 正文规则：对所有人无豁免的只有平台词表与密钥。
  if (facts.content === undefined || facts.content === null) {
    if (facts.secretDetected) return deny("SECRET_DETECTED", null);
  } else {
    const contentDenial = groupContentDenialOf(
      facts.content,
      facts.role,
      tier,
      facts.operator === true,
    );
    if (contentDenial !== null) return deny(contentDenial, null);
  }

  // R11 媒体：新成员档不能发图片（SIGLA-2294 遗留接入点）。
  if (facts.hasAttachments && tier === "new") return deny("MEDIA_NOT_ALLOWED", null);

  return {
    allowed: true,
    code: null,
    retryAfterSeconds: null,
    // staff 豁免 R3 时桶可能不足一条：扣减夹到 0（落库 CHECK tokens >= 0，负数会让整条发送 INTERNAL_ERROR，SIGLA-2331）。
    bucket: { tokens: Math.max(0, bucket.tokens - 1), updatedAtMs: bucket.updatedAtMs },
  };
}

/** AutoMod 的拒绝计数（落库状态）。 */
export interface GroupDenialCounter {
  readonly windowStartedAtMs: number | null;
  readonly count: number;
}

/** 一次被拒之后的计数：窗口内累计；达到阈值 → 给出禁言到期时刻并清零重来。 */
export function groupAutoModAfterDenial(
  counter: GroupDenialCounter,
  config: GroupModerationConfig,
  nowMs: number,
): { readonly counter: GroupDenialCounter; readonly mutedUntilMs: number | null } {
  const windowMs = config.autoModWindowSeconds * 1000;
  const inWindow =
    counter.windowStartedAtMs !== null && nowMs - counter.windowStartedAtMs < windowMs;
  const count = inWindow ? counter.count + 1 : 1;
  const windowStartedAtMs =
    inWindow && counter.windowStartedAtMs !== null ? counter.windowStartedAtMs : nowMs;
  if (count >= config.autoModDenials)
    return {
      counter: { windowStartedAtMs: null, count: 0 },
      mutedUntilMs: nowMs + config.autoModMuteSeconds * 1000,
    };
  return { counter: { windowStartedAtMs, count }, mutedUntilMs: null };
}
