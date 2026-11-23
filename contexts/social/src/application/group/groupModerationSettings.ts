// 群审核设置与正文规则的应用层（ADR-0282 §2 R6–R10 + 防突袭，SIGLA-2303）：
// 词表 / 白名单住在群 DO 的 SQLite，读侧在发送路径现读（都在同一进程内存里，零网络 I/O）；
// 写侧只给 admin / moderator 开，所有写入都返回同一份可读快照（壳不用再拉一次）。
//
// 平台词表与平台白名单在群连接时注入（运营台维护，SIGLA-2314 / 2346）；自动群另叠模板与单群覆盖的两张表；
// 群白名单只能追加，且永远挡平台黑名单。
import { dmSecretBlockMessage } from "../../domain/dm/dmSecretScan";
import { groupAddressDetected } from "../../domain/group/groupAddresses";
import {
  groupBlockedTermHit,
  normalizeGroupBlockedTerms,
  parsePlatformBlockedTermEntries,
  PLATFORM_BLOCKED_TERM_ENTRIES,
  platformBlockedTermHitWith,
  type PlatformBlockedTermEntry,
} from "../../domain/group/groupBlockedTerms";
import {
  appendGroupLinkHost,
  groupLinkEntitiesOf,
  groupTextOutsideLinks,
  normalizeGroupLinkHost,
  PLATFORM_LINK_HOSTS,
  type GroupLinkEntity,
} from "../../domain/group/groupLinks";
import { groupRaidShouldAutoEnable, type GroupRaidConfig } from "../../domain/group/groupRaid";
import { groupRoleRank } from "../../domain/group/groupRoles";
import type { GroupContentFacts } from "../../domain/group/groupSendRules";
import type { GroupRole } from "../../domain/social.types";
import {
  GROUP_SYSTEM_SENDER_ID,
  type GroupJoinRateSnapshot,
  type GroupModerationSettingsView,
  type GroupLinkEntity as ProtocolLinkEntity,
} from "../../domain/value-objects/groupProtocol";
import type { ChannelStorage, SqlRow } from "../../infrastructure/sqlite/sqlStorage";
import { groupMemberRole, readGroupProfileRow } from "./groupAuthority";
import { groupEffectiveAutoTemplate, groupModerationConfig } from "./groupSendState";

function hasRank(role: GroupRole | null, minimum: GroupRole): boolean {
  return role !== null && groupRoleRank(role) >= groupRoleRank(minimum);
}

function isIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** 群白名单的追加项（不含平台项）。 */
export function readGroupLinkHosts(storage: ChannelStorage): readonly string[] {
  return storage.sql
    .exec<{ host: string }>("SELECT host FROM group_link_hosts ORDER BY host")
    .toArray()
    .map((row) => row.host);
}

/** 群屏蔽词（字面 + `*`）。 */
export function readGroupBlockedTerms(storage: ChannelStorage): readonly string[] {
  return storage.sql
    .exec<{ term: string }>("SELECT term FROM group_blocked_terms ORDER BY term")
    .toArray()
    .map((row) => row.term);
}

/** 防突袭的当前状态（过期 = 没开）。 */
export interface GroupRaidState {
  readonly startedAtMs: number | null;
  readonly untilMs: number | null;
  readonly active: boolean;
  /** 自动开启那一刻的加入速率快照（SIGLA-2331，staff 横幅用）；手动开启 = null。 */
  readonly auto: GroupJoinRateSnapshot | null;
}

interface RaidProfileRow extends SqlRow {
  readonly raid_mode_started_at: string | null;
  readonly raid_mode_until: string | null;
  readonly raid_auto_joins_minute: number | null;
  readonly raid_auto_joins_prior_hour: number | null;
}

function millisOf(value: string | null): number | null {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function readGroupRaidState(storage: ChannelStorage, nowMs: number): GroupRaidState {
  const row =
    storage.sql
      .exec<RaidProfileRow>(
        "SELECT raid_mode_started_at, raid_mode_until, raid_auto_joins_minute, raid_auto_joins_prior_hour FROM group_profile WHERE id = 1",
      )
      .toArray()[0] ?? null;
  const startedAtMs = millisOf(row?.raid_mode_started_at ?? null);
  const untilMs = millisOf(row?.raid_mode_until ?? null);
  return {
    startedAtMs,
    untilMs,
    active: untilMs !== null && nowMs < untilMs && startedAtMs !== null,
    auto:
      row?.raid_auto_joins_minute == null || row.raid_auto_joins_prior_hour == null
        ? null
        : {
            joinsLastMinute: row.raid_auto_joins_minute,
            joinsPriorHour: row.raid_auto_joins_prior_hour,
          },
  };
}

/** 连接时注入群 DO 的平台词表 / 白名单（SIGLA-2314）；没有注入时退回内置 v1。 */
function readPlatformModerationConfig(storage: ChannelStorage): {
  readonly entries: readonly PlatformBlockedTermEntry[];
  readonly hosts: readonly string[];
} {
  const row = storage.sql
    .exec<{ blocked_terms_json: string; link_hosts_json: string }>(
      "SELECT blocked_terms_json, link_hosts_json FROM group_platform_config WHERE id = 1",
    )
    .toArray()[0];
  if (row === undefined)
    return { entries: PLATFORM_BLOCKED_TERM_ENTRIES, hosts: PLATFORM_LINK_HOSTS };
  try {
    const entries = JSON.parse(row.blocked_terms_json) as unknown;
    const hosts = JSON.parse(row.link_hosts_json) as unknown;
    return {
      // 兼容 SIGLA-2314 的 `{pattern, sample}` 旧形状（SIGLA-2346 起是 `{kind, pattern, samples, …}`）。
      entries: Array.isArray(entries)
        ? parsePlatformBlockedTermEntries(entries)
        : PLATFORM_BLOCKED_TERM_ENTRIES,
      hosts: Array.isArray(hosts)
        ? hosts.filter((host): host is string => typeof host === "string")
        : PLATFORM_LINK_HOSTS,
    };
  } catch {
    return { entries: PLATFORM_BLOCKED_TERM_ENTRIES, hosts: PLATFORM_LINK_HOSTS };
  }
}

/** 正文规则读到的事实（R6–R10）：链接先抽出来，密钥扫描只扫链接之外。 */
export function groupContentFactsOf(
  storage: ChannelStorage,
  input: {
    readonly text: string;
    readonly mentions: GroupContentFacts["mentions"];
  },
): GroupContentFacts {
  const links = groupLinkEntitiesOf(input.text);
  const outsideLinks = groupTextOutsideLinks(input.text, links);
  const platform = readPlatformModerationConfig(storage);
  // 自动群：模板（按引用）+ 本群覆盖的链接白名单 / 屏蔽词叠在群自己的表上（ADR-0282 §2，SIGLA-2346）。
  const auto = groupEffectiveAutoTemplate(storage);
  const config = auto?.moderation ?? groupModerationConfig(storage);
  return {
    links,
    linkWhitelist: [...platform.hosts, ...(auto?.linkHosts ?? []), ...readGroupLinkHosts(storage)],
    addressDetected: groupAddressDetected(input.text),
    platformBlockedTermHit: platformBlockedTermHitWith(platform.entries, input.text),
    groupBlockedTermHit: groupBlockedTermHit(input.text, [
      ...(auto?.blockedTerms ?? []),
      ...readGroupBlockedTerms(storage),
    ]),
    mentions: input.mentions,
    mentionLimits: { standard: config.mentionLimit, newMember: config.newMemberMentionLimit },
    secretDetected: dmSecretBlockMessage(outsideLinks),
  };
}

/** 落库用的链接 entity（与协议同一形状；解析失败 / 已删的消息给空数组）。 */
export function groupLinksOf(linksJson: string | null): ProtocolLinkEntity[] {
  if (linksJson === null) return [];
  try {
    const parsed = JSON.parse(linksJson) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (typeof item !== "object" || item === null) return [];
      const { start, end, href } = item as Record<string, unknown>;
      if (!isIndex(start) || !isIndex(end) || end <= start || typeof href !== "string") return [];
      return [{ start, end, href }];
    });
  } catch {
    return [];
  }
}

export function groupLinksJsonOf(links: readonly GroupLinkEntity[]): string | null {
  return links.length === 0 ? null : JSON.stringify(links);
}

export function groupModerationSettingsView(
  storage: ChannelStorage,
  nowMs: number,
): GroupModerationSettingsView {
  const raid = readGroupRaidState(storage, nowMs);
  return {
    linkHosts: readGroupLinkHosts(storage),
    blockedTerms: readGroupBlockedTerms(storage),
    raidModeUntil:
      raid.active && raid.untilMs !== null ? new Date(raid.untilMs).toISOString() : null,
  };
}

export type GroupModerationWriteResult =
  | { readonly ok: true; readonly settings: GroupModerationSettingsView }
  | {
      readonly ok: false;
      readonly error:
        | "GROUP_NOT_FOUND"
        | "FORBIDDEN"
        | "INVALID_HOST"
        | "PLATFORM_BLOCKED_HOST"
        | "TOO_MANY_HOSTS"
        | "INVALID_TERM"
        | "TOO_MANY_TERMS";
    };

function memberRoleOrNull(storage: ChannelStorage, userId: string): GroupRole | null {
  return groupMemberRole(storage, userId);
}

/** admin / owner 才能改群白名单与群屏蔽词（ADR-0282 §4）。 */
function adminWriteDenial(
  storage: ChannelStorage,
  userId: string,
): "GROUP_NOT_FOUND" | "FORBIDDEN" | null {
  if (readGroupProfileRow(storage) === null) return "GROUP_NOT_FOUND";
  return hasRank(memberRoleOrNull(storage, userId), "admin") ? null : "FORBIDDEN";
}

/** 追加一条群白名单域名（只追加；平台黑名单永远拒）。 */
export function appendGroupLinkHostForGroup(
  storage: ChannelStorage,
  input: { readonly userId: string; readonly host: unknown; readonly now: string },
): GroupModerationWriteResult {
  return storage.transactionSync((): GroupModerationWriteResult => {
    const denial = adminWriteDenial(storage, input.userId);
    if (denial !== null) return { ok: false, error: denial };
    const appended = appendGroupLinkHost(readGroupLinkHosts(storage), input.host);
    if (!appended.ok) return { ok: false, error: appended.error };
    if (appended.added)
      storage.sql.exec(
        "INSERT INTO group_link_hosts (host, created_at) VALUES (?, ?)",
        appended.hosts[appended.hosts.length - 1]!,
        input.now,
      );
    return { ok: true, settings: groupModerationSettingsView(storage, Date.parse(input.now)) };
  });
}

/** 移除一条群白名单域名（admin 及以上；幂等：不在表里也回最新快照）。 */
export function removeGroupLinkHostForGroup(
  storage: ChannelStorage,
  input: { readonly userId: string; readonly host: unknown; readonly now: string },
): GroupModerationWriteResult {
  return storage.transactionSync((): GroupModerationWriteResult => {
    const denial = adminWriteDenial(storage, input.userId);
    if (denial !== null) return { ok: false, error: denial };
    const host = normalizeGroupLinkHost(input.host);
    if (host === null) return { ok: false, error: "INVALID_HOST" };
    storage.sql.exec("DELETE FROM group_link_hosts WHERE host = ?", host);
    return { ok: true, settings: groupModerationSettingsView(storage, Date.parse(input.now)) };
  });
}

/** 整份替换群屏蔽词（≤ 500，字面 + `*`）；形状不对整份拒绝，不静默丢词。 */
export function replaceGroupBlockedTermsForGroup(
  storage: ChannelStorage,
  input: { readonly userId: string; readonly terms: unknown; readonly now: string },
): GroupModerationWriteResult {
  return storage.transactionSync((): GroupModerationWriteResult => {
    const denial = adminWriteDenial(storage, input.userId);
    if (denial !== null) return { ok: false, error: denial };
    const normalized = normalizeGroupBlockedTerms(input.terms);
    if (!normalized.ok) return { ok: false, error: normalized.error };
    storage.sql.exec("DELETE FROM group_blocked_terms");
    for (const term of normalized.terms)
      storage.sql.exec(
        "INSERT INTO group_blocked_terms (term, created_at) VALUES (?, ?)",
        term,
        input.now,
      );
    return { ok: true, settings: groupModerationSettingsView(storage, Date.parse(input.now)) };
  });
}

/** moderator 及以上可手动开 / 关防突袭（ADR-0282 §2 §4）。 */
export function setGroupRaidMode(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly active: boolean;
    readonly durationSeconds?: unknown;
    readonly now: string;
    readonly nowMs: number;
  },
): GroupModerationWriteResult {
  return storage.transactionSync((): GroupModerationWriteResult => {
    if (readGroupProfileRow(storage) === null) return { ok: false, error: "GROUP_NOT_FOUND" };
    if (!hasRank(memberRoleOrNull(storage, input.userId), "moderator"))
      return { ok: false, error: "FORBIDDEN" };
    if (!input.active) {
      storage.sql.exec(
        "UPDATE group_profile SET raid_mode_started_at = NULL, raid_mode_until = NULL, raid_auto_joins_minute = NULL, raid_auto_joins_prior_hour = NULL WHERE id = 1",
      );
      return { ok: true, settings: groupModerationSettingsView(storage, input.nowMs) };
    }
    const config = groupModerationConfig(storage);
    const requested = input.durationSeconds;
    const durationSeconds =
      typeof requested === "number" &&
      Number.isSafeInteger(requested) &&
      requested >= 60 &&
      requested <= 7 * 24 * 60 * 60
        ? requested
        : config.raidDurationSeconds;
    // 手动开启：清掉自动开启的速率快照（横幅只为自动开启解释原因）。
    storage.sql.exec(
      "UPDATE group_profile SET raid_mode_started_at = ?, raid_mode_until = ?, raid_auto_joins_minute = NULL, raid_auto_joins_prior_hour = NULL WHERE id = 1",
      input.now,
      new Date(input.nowMs + durationSeconds * 1000).toISOString(),
    );
    return { ok: true, settings: groupModerationSettingsView(storage, input.nowMs) };
  });
}

/** 加入速率：最近 1 分钟与「前 1 小时（不含最近 1 分钟）」的加入人数；只数索引范围，不扫全群。 */
export function groupJoinRateOf(
  storage: ChannelStorage,
  nowMs: number,
): { readonly joinsLastMinute: number; readonly joinsPriorHour: number } {
  const minuteAgo = new Date(nowMs - 60_000).toISOString();
  const hourAgo = new Date(nowMs - 60 * 60_000).toISOString();
  const countSince = (since: string, before?: string): number =>
    storage.sql
      .exec<{ n: number }>(
        before === undefined
          ? "SELECT COUNT(*) AS n FROM group_members WHERE joined_at >= ?"
          : "SELECT COUNT(*) AS n FROM group_members WHERE joined_at >= ? AND joined_at < ?",
        ...(before === undefined ? [since] : [since, before]),
      )
      .one().n;
  return {
    joinsLastMinute: countSince(minuteAgo),
    joinsPriorHour: countSince(hourAgo, minuteAgo),
  };
}

export interface GroupRaidNotice {
  readonly channelId: string;
  readonly seq: number;
  readonly messageId: string;
}

/**
 * 加入时检查防突袭（ADR-0282 §2）：速率超阈值 → 自动开启默认时长，并往 staff 频道写一条系统提示。
 * 已在防突袭中 / 没有 staff 频道（v1 自建群只有默认频道）时都不重复开。调用方负责事务与广播。
 */
export function maybeAutoEnableGroupRaid(
  storage: ChannelStorage,
  input: {
    readonly now: string;
    readonly nowMs: number;
    /** 这次系统提示的消息 ID（ULID，由调用方生成）。 */
    readonly noticeMessageId: string;
  },
): GroupRaidNotice | null {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return null;
  const raid = readGroupRaidState(storage, input.nowMs);
  if (raid.active) return null;
  const config = groupModerationConfig(storage);
  const raidConfig: GroupRaidConfig = {
    raidJoinPerMinute: config.raidJoinPerMinute,
    raidJoinMultiplier: config.raidJoinMultiplier,
    raidDurationSeconds: config.raidDurationSeconds,
  };
  const rate = groupJoinRateOf(storage, input.nowMs);
  if (!groupRaidShouldAutoEnable(rate, raidConfig)) return null;
  storage.sql.exec(
    "UPDATE group_profile SET raid_mode_started_at = ?, raid_mode_until = ?, raid_auto_joins_minute = ?, raid_auto_joins_prior_hour = ? WHERE id = 1",
    input.now,
    new Date(input.nowMs + config.raidDurationSeconds * 1000).toISOString(),
    rate.joinsLastMinute,
    rate.joinsPriorHour,
  );
  const staffChannel =
    storage.sql
      .exec<{ channel_id: string }>(
        "SELECT channel_id FROM group_channels WHERE audience = 'staff' AND deleted_at IS NULL ORDER BY position, channel_id LIMIT 1",
      )
      .toArray()[0] ?? null;
  if (staffChannel === null) return null;
  storage.sql.exec(
    "UPDATE group_channels SET last_seq = last_seq + 1, last_message_at = ? WHERE channel_id = ?",
    input.now,
    staffChannel.channel_id,
  );
  const { last_seq: seq } = storage.sql
    .exec<{ last_seq: number }>(
      "SELECT last_seq FROM group_channels WHERE channel_id = ?",
      staffChannel.channel_id,
    )
    .one();
  storage.sql.exec(
    `INSERT INTO group_messages (channel_id, seq, message_id, sender_id, kind, body, created_at, system_notice_kind)
     VALUES (?, ?, ?, ?, 'system', NULL, ?, 'raid')`,
    staffChannel.channel_id,
    seq,
    input.noticeMessageId,
    GROUP_SYSTEM_SENDER_ID,
    input.now,
  );
  return { channelId: staffChannel.channel_id, seq, messageId: input.noticeMessageId };
}
