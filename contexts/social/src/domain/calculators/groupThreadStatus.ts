// 群页消息流之上的状态（SIGLA-2331 照 `*-group-notices` / `*-group-raid` / `*-group-states` 稿）：
// 处置通知横幅、防突袭 staff 横幅、输入区锁（归档 / 禁言倒计时 / 撤权）。两壳只渲染与本地化。
//  * 处置通知是历史记录（ADR-0282 §4）：禁言只留生效中的最新一条（服务端已解除 / 到期即收起）；撤权解除即收起；
//    消息被删 / 待审 / 移出 / 封禁在申诉期内显示，过期折叠成历史；申诉成立的处置收起。最多两条。
//  * 防突袭（ADR-0282 §2）：只有服务端下发给 staff 的才有；自动开启带「N 人加入，约常速 X 倍」。
import type { GroupNoticeAppealStatus } from "../reports/dispositions";
import type { GroupNoticeView, GroupRaidView } from "../value-objects/groupProtocol";

/** 本机已知的申诉状态（`useGroupAppeals().byDisposition` 的值域）。 */
export type GroupLocalAppealStatus = "open" | "accepted" | "rejected";

/** 群页最多同时挂几条处置通知（不把消息流挤没；全部历史在通知中心）。 */
const MAX_NOTICE_BANNERS = 2;

/** 前 1 小时均值的分母（与 `groupRaidShouldAutoEnable` 同口径：不含最近 1 分钟）。 */
const RAID_PRIOR_MINUTES = 59;

/** 禁言到期时刻是否还在未来：是 = 原样返回，过期 / 坏值 / 缺省 = null。 */
export function groupActiveTimeoutUntil(
  until: string | null | undefined,
  nowMs: number,
): string | null {
  if (until === null || until === undefined) return null;
  const ms = Date.parse(until);
  return Number.isFinite(ms) && ms > nowMs ? until : null;
}

export interface GroupNoticeBanner {
  readonly notice: GroupNoticeView;
  /** 禁言剩余秒数（只有生效中的禁言有）。 */
  readonly secondsLeft: number | null;
  /** 禁言总时长（分钟，四舍五入；照稿 AutoMod 正文「paused for 10 minutes」）；不是禁言 / 坏时间 = null。 */
  readonly mutedMinutes: number | null;
  /** 申诉状态（本地刚提交的覆盖服务端下发的；旧服务端按 `appealable` 推出 available / unavailable）。 */
  readonly appeal: GroupNoticeAppealStatus;
}

export interface GroupRaidBanner {
  readonly until: string;
  readonly secondsLeft: number;
  /** 自动开启时最近 1 分钟加入人数；手动开启 = null。 */
  readonly joinsLastMinute: number | null;
  /** 约为常速的几倍（取整）；手动开启 / 前 1 小时没人加入 = null。 */
  readonly multiple: number | null;
}

export type GroupComposerLock =
  | { readonly kind: "archived" }
  | { readonly kind: "suspended" }
  | { readonly kind: "muted"; readonly secondsLeft: number };

export interface GroupThreadStatus {
  readonly notices: readonly GroupNoticeBanner[];
  readonly raid: GroupRaidBanner | null;
  readonly composerLock: GroupComposerLock | null;
  /** 有倒计时在走（壳的时钟每秒走一格；没有就不走）。 */
  readonly counting: boolean;
}

export interface GroupThreadStatusInput {
  readonly notices: readonly GroupNoticeView[];
  /** 服务端下发的禁言到期；`undefined` = 旧服务端没有这个字段（退回按通知自己的到期判）。 */
  readonly timedOutUntil: string | null | undefined;
  /** 服务端下发的撤权现状；`undefined` = 非成员 / 旧服务端（退回「通知在就算撤权中」）。 */
  readonly socialSuspended?: boolean | undefined;
  readonly archived: boolean;
  readonly raid: GroupRaidView | null | undefined;
  /** 本机刚提交 / 已知的申诉结果（按处置通知 ID）。 */
  readonly localAppeals: ReadonlyMap<string, GroupLocalAppealStatus>;
  readonly nowMs: number;
}

function secondsUntil(iso: string, nowMs: number): number {
  const leftMs = Math.max(0, Date.parse(iso) - nowMs);
  // 毫秒是整数：余数向上进到整秒（倒计时不提前到 0）。
  return Math.trunc((leftMs + 999) / 1000);
}

function appealOf(
  notice: GroupNoticeView,
  local: ReadonlyMap<string, GroupLocalAppealStatus>,
): GroupNoticeAppealStatus {
  return (
    local.get(notice.noticeId) ??
    notice.appealStatus ??
    (notice.appealable ? "available" : "unavailable")
  );
}

/** 申诉窗口（ADR-0282 §5：处置后 7 天）：旧服务端没有截止时刻时按处置时刻推，免得一次性处置永远挂着。 */
const APPEAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** 申诉期是否还开着（截止时刻缺省 = 旧服务端，按处置时刻 + 7 天推；时刻都坏 = 按开着容忍）。 */
function appealWindowOpen(notice: GroupNoticeView, nowMs: number): boolean {
  const deadlineMs =
    notice.appealDeadline === null || notice.appealDeadline === undefined
      ? Date.parse(notice.createdAt) + APPEAL_WINDOW_MS
      : Date.parse(notice.appealDeadline);
  return !Number.isFinite(deadlineMs) || deadlineMs > nowMs;
}

/** 禁言总时长（分钟，+30 秒截断 = 四舍五入；时长恒正，不是金额）。 */
function mutedMinutesOf(notice: GroupNoticeView): number | null {
  if (notice.expiresAt === null) return null;
  const spanMs = Date.parse(notice.expiresAt) - Date.parse(notice.createdAt);
  if (!Number.isFinite(spanMs) || spanMs <= 0) return null;
  return Math.trunc((spanMs + 30_000) / 60_000);
}

/** 约为常速的几倍：最近 1 分钟人数 ÷ 前 1 小时每分钟均值，取整（人数比，不是金融值）。 */
function raidMultipleOf(auto: GroupRaidView["auto"]): number | null {
  if (auto === null || auto.joinsPriorHour === 0) return null;
  const ratio = (auto.joinsLastMinute * RAID_PRIOR_MINUTES) / auto.joinsPriorHour;
  // eslint-disable-next-line no-restricted-syntax -- 人数比（加入速率倍数），不是金额 / 价格 / 数量
  return Math.round(ratio);
}

/** 此刻的处置现状：生效中的禁言到期（服务端字段优先，旧服务端退回最新禁言通知）、最新禁言 / 撤权通知、是否撤权中。 */
function sanctionStateOf(input: GroupThreadStatusInput) {
  const { nowMs } = input;
  // 通知按新 → 旧（服务端已排好；这里不重排，只挑）。
  const latestTimeout = input.notices.find(
    (notice) =>
      notice.kind === "timeout" && groupActiveTimeoutUntil(notice.expiresAt, nowMs) !== null,
  );
  const mutedUntil =
    input.timedOutUntil === undefined
      ? (latestTimeout?.expiresAt ?? null)
      : groupActiveTimeoutUntil(input.timedOutUntil, nowMs);
  const latestSuspension = input.notices.find((notice) => notice.kind === "social_suspended");
  const suspended =
    input.socialSuspended === undefined ? latestSuspension !== undefined : input.socialSuspended;
  return { latestTimeout, mutedUntil, latestSuspension, suspended };
}

/** 一条通知此刻是否还挂着；挂着 = 横幅，否则 null。 */
function bannerOf(
  notice: GroupNoticeView,
  input: GroupThreadStatusInput,
  state: ReturnType<typeof sanctionStateOf>,
): GroupNoticeBanner | null {
  const appeal = appealOf(notice, input.localAppeals);
  if (appeal === "accepted") return null;
  if (notice.kind === "timeout") {
    if (notice !== state.latestTimeout || state.mutedUntil === null) return null;
    return {
      notice,
      secondsLeft: secondsUntil(state.mutedUntil, input.nowMs),
      mutedMinutes: mutedMinutesOf(notice),
      appeal,
    };
  }
  if (notice.kind === "social_suspended")
    return notice === state.latestSuspension && state.suspended
      ? { notice, secondsLeft: null, mutedMinutes: null, appeal }
      : null;
  // 一次性处置（删消息 / 待审 / 移出 / 封禁）：申诉期内或申诉审理中才挂着。
  return appealWindowOpen(notice, input.nowMs) || appeal === "open"
    ? { notice, secondsLeft: null, mutedMinutes: null, appeal }
    : null;
}

function raidBannerOf(
  raid: GroupRaidView | null | undefined,
  nowMs: number,
): GroupRaidBanner | null {
  if (raid === null || raid === undefined) return null;
  const secondsLeft = secondsUntil(raid.until, nowMs);
  if (secondsLeft === 0) return null;
  return {
    until: raid.until,
    secondsLeft,
    joinsLastMinute: raid.auto?.joinsLastMinute ?? null,
    multiple: raidMultipleOf(raid.auto),
  };
}

function composerLockOf(
  input: GroupThreadStatusInput,
  state: ReturnType<typeof sanctionStateOf>,
): GroupComposerLock | null {
  if (input.archived) return { kind: "archived" };
  if (state.suspended) return { kind: "suspended" };
  if (state.mutedUntil !== null)
    return { kind: "muted", secondsLeft: secondsUntil(state.mutedUntil, input.nowMs) };
  return null;
}

export function groupThreadStatusOf(input: GroupThreadStatusInput): GroupThreadStatus {
  const state = sanctionStateOf(input);
  const notices: GroupNoticeBanner[] = [];
  for (const notice of input.notices) {
    if (notices.length >= MAX_NOTICE_BANNERS) break;
    const banner = bannerOf(notice, input, state);
    if (banner !== null) notices.push(banner);
  }
  const raid = raidBannerOf(input.raid, input.nowMs);
  const composerLock = composerLockOf(input, state);
  return {
    notices,
    raid,
    composerLock,
    counting: raid !== null || composerLock?.kind === "muted",
  };
}
