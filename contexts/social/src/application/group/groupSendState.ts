// 群发送规则在群 DO 里的落库状态（ADR-0282 §1 §2，SIGLA-2302）：令牌桶、重复正文指纹、慢速模式的上一发时刻、
// AutoMod 的拒绝计数与自动禁言。全部与消息落库同一个事务；都是每人每群的小行，不做跨群信誉。
// 被拒的正文不落库：重复判定只存归一化正文的指纹（`groupDuplicateKeyOf`）。
import {
  BUILT_IN_AUTO_GROUP_TEMPLATES,
  effectiveAutoGroupTemplate,
  parseAutoGroupOverrides,
  parseAutoGroupTemplate,
  type AutoGroupTemplate,
} from "../../domain/group/autoGroupTemplate";
import {
  AUTO_GROUP_MODERATION,
  groupAutoModAfterDenial,
  parseGroupModerationConfig,
  USER_GROUP_MODERATION,
  type GroupDenialCounter,
  type GroupModerationConfig,
  type GroupRateBucketState,
} from "../../domain/group/groupSendRules";
import {
  groupTrustTierOfStored,
  groupTrustTierSnapshotStale,
  type GroupTrustTier,
} from "../../domain/group/groupTrustTier";
import type { GroupOrigin, GroupRole } from "../../domain/social.types";
import type { ChannelStorage, SqlRow } from "../../infrastructure/sqlite/sqlStorage";

interface ModerationProfileRow extends SqlRow {
  readonly origin: GroupOrigin;
  readonly moderation_json: string | null;
  readonly template_kind: "asset" | "outcome" | null;
  readonly template_overrides_json: string | null;
}

interface SendStateRow extends SqlRow {
  readonly tokens: number;
  readonly bucket_at: number;
  readonly duplicate_key: string | null;
  readonly duplicate_at: number | null;
  readonly deny_window_at: number | null;
  readonly deny_count: number;
}

interface MemberRow extends SqlRow {
  readonly user_id: string;
  readonly role: GroupRole;
  readonly joined_at: string;
  readonly trust_tier: string | null;
  readonly trust_tier_at: string | null;
  readonly timed_out_until: string | null;
  readonly social_suspended: number;
  readonly social_suspended_until: string | null;
  readonly terms_accepted: number;
}

function moderationProfileOf(storage: ChannelStorage): ModerationProfileRow | null {
  return (
    storage.sql
      .exec<ModerationProfileRow>(
        "SELECT origin, moderation_json, template_kind, template_overrides_json FROM group_profile WHERE id = 1",
      )
      .toArray()[0] ?? null
  );
}

function snapshotModerationOf(profile: ModerationProfileRow | null): GroupModerationConfig {
  const fallback =
    profile === null || profile.origin === "user" ? USER_GROUP_MODERATION : AUTO_GROUP_MODERATION;
  const json = profile?.moderation_json ?? null;
  if (json === null) return fallback;
  try {
    return parseGroupModerationConfig(JSON.parse(json), fallback);
  } catch {
    return fallback;
  }
}

/**
 * 自动群的有效模板（ADR-0280 §6 按引用，SIGLA-2346）：连接时注入的模板当前版本 + 本群覆盖。
 * 还没注入过（升级前就在线的连接）= 落地时的审核快照 + 内置 v1 的其余字段，覆盖照样生效。非自动群 = null。
 */
export function groupEffectiveAutoTemplate(storage: ChannelStorage): AutoGroupTemplate | null {
  const profile = moderationProfileOf(storage);
  if (profile === null || profile.template_kind === null) return null;
  const injected = storage.sql
    .exec<{ template_json: string | null }>(
      "SELECT template_json FROM group_platform_config WHERE id = 1",
    )
    .toArray()[0]?.template_json;
  const base = (injected == null
    ? null
    : parseInjectedTemplate(profile.template_kind, injected)) ?? {
    ...BUILT_IN_AUTO_GROUP_TEMPLATES[profile.template_kind],
    moderation: snapshotModerationOf(profile),
  };
  return effectiveAutoGroupTemplate(base, parseAutoGroupOverrides(profile.template_overrides_json));
}

function parseInjectedTemplate(kind: "asset" | "outcome", json: string): AutoGroupTemplate | null {
  try {
    const value = JSON.parse(json) as { version?: unknown; body?: unknown };
    const version = typeof value.version === "number" ? value.version : 0;
    return parseAutoGroupTemplate(kind, version, JSON.stringify(value.body));
  } catch {
    return null;
  }
}

/**
 * 群的有效审核配置：自动群 = 模板当前版本（按引用）+ 单群覆盖；自建群 / 官方群 = 建群时写进群资料的配置。
 */
export function groupModerationConfig(storage: ChannelStorage): GroupModerationConfig {
  const auto = groupEffectiveAutoTemplate(storage);
  if (auto !== null) return auto.moderation;
  return snapshotModerationOf(moderationProfileOf(storage));
}

/** 建群 / 落地时写进群资料的审核配置（自建群与官方群的权威；自动群只作模板注入前的兜底）。 */
export function groupModerationConfigJson(
  config: GroupModerationConfig | undefined,
  origin: GroupOrigin,
): string {
  return JSON.stringify(
    config ?? (origin === "user" ? USER_GROUP_MODERATION : AUTO_GROUP_MODERATION),
  );
}

function memberRow(storage: ChannelStorage, userId: string): MemberRow | null {
  return (
    storage.sql
      .exec<MemberRow>(
        "SELECT user_id, role, joined_at, trust_tier, trust_tier_at, timed_out_until, social_suspended, social_suspended_until, terms_accepted FROM group_members WHERE user_id = ?",
        userId,
      )
      .toArray()[0] ?? null
  );
}

/** 发送路径读的成员行快照（ADR-0282 §3：只读快照，不现查 HL / USER_DB）。 */
export interface GroupMemberSendState {
  readonly role: GroupRole;
  readonly joinedAtMs: number | null;
  readonly trustTier: GroupTrustTier;
  readonly trustTierAtMs: number | null;
  readonly timedOutUntilMs: number | null;
  readonly suspended: boolean;
  readonly termsAccepted: boolean;
}

function millisOf(value: string | null): number | null {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** 成员行镜像此刻是否撤权：位 = 1 且没有到期或还没到期（SIGLA-2345，到期惰性比较、不占 alarm）。 */
function rowSuspended(row: MemberRow, nowMs: number): boolean {
  if (row.social_suspended !== 1) return false;
  const until = millisOf(row.social_suspended_until);
  return row.social_suspended_until === null || until === null || until > nowMs;
}

export function groupMemberSendStateOf(
  storage: ChannelStorage,
  userId: string,
  nowMs: number = Date.now(),
): GroupMemberSendState | null {
  const row = memberRow(storage, userId);
  if (row === null) return null;
  return {
    role: row.role,
    joinedAtMs: millisOf(row.joined_at),
    trustTier: groupTrustTierOfStored(row.trust_tier),
    trustTierAtMs: millisOf(row.trust_tier_at),
    timedOutUntilMs: millisOf(row.timed_out_until),
    suspended: rowSuspended(row, nowMs),
    termsAccepted: row.terms_accepted === 1,
  };
}

/** 自己看到的 AutoMod 禁言到期（群视图用）；非成员 / 没被禁言 = null。 */
export function groupMemberTimedOutUntil(
  storage: ChannelStorage,
  userId: string | null,
  nowMs: number = Date.now(),
): string | null {
  if (userId === null) return null;
  const row = memberRow(storage, userId);
  if (row === null || row.timed_out_until === null) return null;
  const until = millisOf(row.timed_out_until);
  return until !== null && until > nowMs ? row.timed_out_until : null;
}

/** 成员此刻是否被社交撤权（成员行镜像，SIGLA-2331 群视图下发）；不是成员 = undefined。 */
export function groupMemberSocialSuspended(
  storage: ChannelStorage,
  userId: string | null,
  nowMs: number = Date.now(),
): boolean | undefined {
  if (userId === null) return undefined;
  const row = memberRow(storage, userId);
  return row === null ? undefined : rowSuspended(row, nowMs);
}

/**
 * 领票 / 加入时刷新成员行的信任档与合规快照（ADR-0282 §3 §8）。
 * 信任档只在没有 / 超过 24 小时时重写；撤权与社区规则同意每次都按最新事实覆盖（便宜的布尔位）。
 */
export function refreshGroupMemberSnapshot(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly trustTier: GroupTrustTier;
    readonly snapshotAtMs: number;
    readonly suspended: boolean;
    /** 撤权到期时刻（SIGLA-2345）；省略 / null = 无期限。 */
    readonly suspendedUntil?: string | null;
    readonly termsAccepted: boolean;
  },
): void {
  const existing = memberRow(storage, input.userId);
  if (existing === null) return;
  const stale =
    existing.trust_tier === null ||
    groupTrustTierSnapshotStale(millisOf(existing.trust_tier_at), input.snapshotAtMs);
  storage.sql.exec(
    `UPDATE group_members
       SET trust_tier = ?, trust_tier_at = ?, social_suspended = ?, social_suspended_until = ?,
         terms_accepted = ?
     WHERE user_id = ?`,
    stale ? input.trustTier : existing.trust_tier,
    stale ? new Date(input.snapshotAtMs).toISOString() : existing.trust_tier_at,
    input.suspended ? 1 : 0,
    input.suspended ? (input.suspendedUntil ?? null) : null,
    input.termsAccepted ? 1 : 0,
    input.userId,
  );
}

function bucketOf(row: SendStateRow | null): GroupRateBucketState | null {
  return row === null ? null : { tokens: row.tokens, updatedAtMs: row.bucket_at };
}

export interface GroupSendStateSnapshot {
  readonly bucket: GroupRateBucketState | null;
  readonly duplicateKey: string | null;
  readonly duplicateAtMs: number | null;
  readonly denialCounter: GroupDenialCounter;
}

export function readGroupSendState(
  storage: ChannelStorage,
  userId: string,
): GroupSendStateSnapshot {
  const row =
    storage.sql
      .exec<SendStateRow>(
        "SELECT tokens, bucket_at, duplicate_key, duplicate_at, deny_window_at, deny_count FROM group_send_state WHERE user_id = ?",
        userId,
      )
      .toArray()[0] ?? null;
  return {
    bucket: bucketOf(row),
    duplicateKey: row?.duplicate_key ?? null,
    duplicateAtMs: row?.duplicate_at ?? null,
    denialCounter: {
      windowStartedAtMs: row?.deny_window_at ?? null,
      count: row?.deny_count ?? 0,
    },
  };
}

/** 上一次成功发言的慢速模式基线（每人每频道）。 */
export function readGroupChannelSentAt(
  storage: ChannelStorage,
  channelId: string,
  userId: string,
): number | null {
  const [row] = storage.sql
    .exec<{ last_sent_at: number }>(
      "SELECT last_sent_at FROM group_channel_send_state WHERE channel_id = ? AND user_id = ?",
      channelId,
      userId,
    )
    .toArray();
  return row?.last_sent_at ?? null;
}

function writeGroupSendState(
  storage: ChannelStorage,
  userId: string,
  state: {
    readonly bucket: GroupRateBucketState;
    readonly duplicateKey: string | null;
    readonly duplicateAtMs: number | null;
    readonly denialCounter: GroupDenialCounter;
  },
): void {
  storage.sql.exec(
    `INSERT INTO group_send_state (user_id, tokens, bucket_at, duplicate_key, duplicate_at, deny_window_at, deny_count)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET
       tokens = excluded.tokens, bucket_at = excluded.bucket_at,
       duplicate_key = excluded.duplicate_key, duplicate_at = excluded.duplicate_at,
       deny_window_at = excluded.deny_window_at, deny_count = excluded.deny_count`,
    userId,
    state.bucket.tokens,
    Math.trunc(state.bucket.updatedAtMs),
    state.duplicateKey,
    state.duplicateAtMs === null ? null : Math.trunc(state.duplicateAtMs),
    state.denialCounter.windowStartedAtMs === null
      ? null
      : Math.trunc(state.denialCounter.windowStartedAtMs),
    state.denialCounter.count,
  );
}

/** 放行一条之后：扣过的桶、这条的正文指纹、本频道的慢速基线一次写好。调用方负责事务。 */
export function noteGroupSendAccepted(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly channelId: string;
    readonly nowMs: number;
    readonly bucket: GroupRateBucketState;
    readonly bodyKey: string | null;
    readonly previous: GroupSendStateSnapshot;
  },
): void {
  writeGroupSendState(storage, input.userId, {
    bucket: input.bucket,
    duplicateKey: input.bodyKey ?? input.previous.duplicateKey,
    duplicateAtMs: input.bodyKey === null ? input.previous.duplicateAtMs : input.nowMs,
    denialCounter: input.previous.denialCounter,
  });
  storage.sql.exec(
    `INSERT INTO group_channel_send_state (channel_id, user_id, last_sent_at) VALUES (?, ?, ?)
     ON CONFLICT (channel_id, user_id) DO UPDATE SET last_sent_at = excluded.last_sent_at`,
    input.channelId,
    input.userId,
    Math.trunc(input.nowMs),
  );
}

/**
 * 一次被拒之后：累计 AutoMod 计数，达到阈值就把成员行的禁言到期写成 now + 10 分钟并清零计数。
 * 返回这次触发的禁言到期（epoch ms）；没触发 = null。非成员不写成员行（计数照记，防外人不计代价地刷）。
 */
export function noteGroupSendDenied(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly nowMs: number;
    readonly config: GroupModerationConfig;
    readonly previous: GroupSendStateSnapshot;
    /** 这次判定结算后的桶（有的话原样保留；没有说明还没跑令牌桶，按满桶写，不因被拒而扣额度）。 */
    readonly bucket?: GroupRateBucketState | null;
  },
): number | null {
  const next = groupAutoModAfterDenial(input.previous.denialCounter, input.config, input.nowMs);
  writeGroupSendState(storage, input.userId, {
    bucket: input.bucket ??
      input.previous.bucket ?? {
        tokens: input.config.rateLimitMessages,
        updatedAtMs: input.nowMs,
      },
    duplicateKey: input.previous.duplicateKey,
    duplicateAtMs: input.previous.duplicateAtMs,
    denialCounter: next.counter,
  });
  if (next.mutedUntilMs === null) return null;
  storage.sql.exec(
    "UPDATE group_members SET timed_out_until = ? WHERE user_id = ?",
    new Date(next.mutedUntilMs).toISOString(),
    input.userId,
  );
  return next.mutedUntilMs;
}
