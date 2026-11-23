// 私信入口（availability / open）的内存摆设（SIG-130）：屏蔽、关注、设置、目录、会话 DO 与发请求额度都是内存实现，
// 跑真的 `dmAvailability` / `openDirectConversation`，只把端口换掉。
import type {
  DirectConversationDirectory,
  DirectConversationHost,
  DmEntryDependencies,
  DmRequestDependencies,
} from "../application/dm/dmEntry";
import type { UserId } from "../domain/social.types";
import {
  COMMUNITY_TERMS_VERSION,
  DEFAULT_SOCIAL_SETTINGS,
  type SocialSettings,
} from "../domain/socialSettings";

export interface FakeDmEntry {
  readonly deps: DmEntryDependencies & {
    readonly directory: DirectConversationDirectory;
    readonly host: DirectConversationHost;
    readonly request: DmRequestDependencies;
  };
  readonly named: Set<UserId>;
  readonly deactivated: Set<UserId>;
  /** 「a→b」= a 屏蔽了 b。 */
  readonly blocks: Set<string>;
  /** 「a→b」= a 关注了 b。 */
  readonly follows: Set<string>;
  readonly settings: Map<UserId, SocialSettings>;
  /** 用户名取得时刻 / 账户创建时刻 / 有过成交；默认：24 小时内的新用户名、没成交。 */
  readonly usernameAcquiredAt: Map<UserId, string>;
  readonly accountCreatedAt: Map<UserId, string>;
  readonly traded: Set<UserId>;
  readonly openReports: Map<UserId, number>;
  /** 已登记的私信目录（`lo|hi`）。 */
  readonly directory: Set<string>;
  /** 会话 DO `open` 的入参，按调用顺序。 */
  readonly hostOpens: Parameters<DirectConversationHost["open"]>[1][];
  /** 每个用户当天已消耗的请求额度。 */
  readonly quotaUsed: Map<UserId, number>;
  /** 给用户摆一份「已同意社区规则」的设置。 */
  acceptTerms(userId: UserId): void;
}

export function createFakeDmEntry(): FakeDmEntry {
  const named = new Set<UserId>();
  const deactivated = new Set<UserId>();
  const blocks = new Set<string>();
  const follows = new Set<string>();
  const settings = new Map<UserId, SocialSettings>();
  const usernameAcquiredAt = new Map<UserId, string>();
  const accountCreatedAt = new Map<UserId, string>();
  const traded = new Set<UserId>();
  const openReports = new Map<UserId, number>();
  const directory = new Set<string>();
  const hostOpens: Parameters<DirectConversationHost["open"]>[1][] = [];
  const quotaUsed = new Map<UserId, number>();
  const key = (a: string, b: string) => `${a}→${b}`;
  return {
    deps: {
      isNamed: (userId) => Promise.resolve(named.has(userId)),
      isDeactivated: (userId) => Promise.resolve(deactivated.has(userId)),
      isFollowing: (follower, followee) => Promise.resolve(follows.has(key(follower, followee))),
      sharesGroup: () => Promise.resolve(false),
      blocks: { has: (blocker, blocked) => Promise.resolve(blocks.has(key(blocker, blocked))) },
      settings: { load: (userId) => Promise.resolve(settings.get(userId) ?? null) },
      directory: {
        has: (pair) => Promise.resolve(directory.has(`${pair.lo}|${pair.hi}`)),
        register: ({ pair }) => {
          directory.add(`${pair.lo}|${pair.hi}`);
          return Promise.resolve();
        },
      },
      host: {
        peerAccepted: () => Promise.resolve(false),
        open: (_conversationId, input) => {
          hostOpens.push(input);
          return Promise.resolve(input.decision === "request" ? "request" : "direct");
        },
      },
      request: {
        usernameAcquiredAt: (userId) => Promise.resolve(usernameAcquiredAt.get(userId) ?? null),
        accountCreatedAt: (userId) => Promise.resolve(accountCreatedAt.get(userId) ?? null),
        hasTraded: (userId) => Promise.resolve(traded.has(userId)),
        openReportsAgainst: (userId) => Promise.resolve(openReports.get(userId) ?? 0),
        consumeRequestQuota: ({ userId, limit }) => {
          const used = quotaUsed.get(userId) ?? 0;
          if (used >= limit) return Promise.resolve({ allowed: false });
          quotaUsed.set(userId, used + 1);
          return Promise.resolve({ allowed: true });
        },
      },
    },
    named,
    deactivated,
    blocks,
    follows,
    settings,
    usernameAcquiredAt,
    accountCreatedAt,
    traded,
    openReports,
    directory,
    hostOpens,
    quotaUsed,
    acceptTerms(userId) {
      settings.set(userId, {
        userId,
        ...DEFAULT_SOCIAL_SETTINGS,
        communityTermsAcceptedAt: "2026-01-01T00:00:00.000Z",
        communityTermsVersion: COMMUNITY_TERMS_VERSION,
      });
    },
  };
}
