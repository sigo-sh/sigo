// 私信入口的用例（ADR-0252 §19）：availability（无副作用）与 open（判定 + 写 D1 目录 + 初始化会话 DO 成员）。
// 跨用户事实在这里读齐：资料与关注来自 users（现行关注图在 USER_DB，SIGLA-1927 迁入 SOCIAL_DB 前经端口取），
// 屏蔽与社交设置来自 SOCIAL_DB。会话 DO 只接收判定结果，不回查 D1。
import {
  directConversationIdOf,
  directPairOf,
  type DirectPair,
} from "../../domain/dm/directConversation";
import { decideDmEntry, isDmHardDenied, type DmEntryMode } from "../../domain/dm/dmEligibility";
import {
  DM_REPORT_SPAM_THRESHOLD,
  dmRequestDailyLimit,
  dmRequestGateSatisfied,
  dmRequestSpamSignal,
  type DmRequestSpamSignal,
} from "../../domain/dm/requestPolicy";
import type { UserId } from "../../domain/social.types";
import {
  hasAcceptedCommunityTerms,
  isSocialSuspended,
  type SocialSettings,
} from "../../domain/socialSettings";
import type { DmOpenResponse, DmSendMode } from "../../domain/value-objects/dmProtocol";
import { isBlockedEitherWay, type BlockRepository } from "../blocks/userBlocks";
import { readSocialSettings, type SocialSettingsStore } from "../settings/socialSettings";
import type { SocialStandingService } from "../standing/socialStanding";

export interface DmEntryDependencies {
  /** 已命名且未注销（读不到 = false）。 */
  readonly isNamed: (userId: UserId) => Promise<boolean>;
  /** 已注销（USER_DB users.deactivated_at 墓碑，users 的公开卡带出；SIGLA-2141 注销只读）。 */
  readonly isDeactivated: (userId: UserId) => Promise<boolean>;
  readonly isFollowing: (followerId: UserId, followeeId: UserId) => Promise<boolean>;
  /** 双方是否同在某一个群（SOCIAL_DB `group_memberships` 投影）；消息请求卡的安全提示用（SIGLA-2304）。 */
  readonly sharesGroup: (a: UserId, b: UserId) => Promise<boolean>;
  readonly blocks: Pick<BlockRepository, "has">;
  readonly settings: Pick<SocialSettingsStore, "load">;
}

/**
 * 发请求要读的跨用户事实（ADR-0252 §4，SIGLA-2138）：门槛、日额度与垃圾格判定都在服务端。
 * 事实读不到按「不满足」处理——门槛 fail closed（HL 读失败只影响用户名不满 24 小时的发送者）。
 */
export interface DmRequestDependencies {
  /** 当前用户名的取得时刻（USER_DB username_registry.acquired_at）；null = 没有当前用户名。 */
  readonly usernameAcquiredAt: (userId: UserId) => Promise<string | null>;
  /** Sigla 账户创建时刻（USER_DB users.created_at）。 */
  readonly accountCreatedAt: (userId: UserId) => Promise<string | null>;
  /** 该 HL 账户是否有过成交（HL info，权威源）；只在用户名不满 24 小时时才问。 */
  readonly hasTraded: (userId: UserId) => Promise<boolean>;
  /** 未处置的针对该用户（作为人）的举报数（SOCIAL_DB content_reports）。 */
  readonly openReportsAgainst: (userId: UserId) => Promise<number>;
  /** 发送者当天的请求额度（每用户 SocialInbox DO 的 daily_counters）。 */
  readonly consumeRequestQuota: (input: {
    readonly userId: UserId;
    readonly day: string;
    readonly limit: number;
  }) => Promise<{ readonly allowed: boolean }>;
}

/**
 * 发请求的跨用户事实（ADR-0252 §4，SIGLA-2138）里来自 standing 的两项年龄事实与成交事实：
 * 用户名年龄与账户年龄只读 users 侧身份（standing 按实例合并成一次 USER_DB 读），不读社交设置行。
 * 放权门槛：成交未知（HL 读失败 / 未配置）按没成交算（fail closed）——只有用户名不满 24 小时的发送者才会走到这里，
 * 结果是他看到「先等一天 / 先交易」，而不是一个 5xx。
 */
export function dmRequestFactsFromStanding(
  standing: Pick<SocialStandingService, "accountAgeOf" | "tradingOf">,
): Pick<DmRequestDependencies, "usernameAcquiredAt" | "accountCreatedAt" | "hasTraded"> {
  return {
    usernameAcquiredAt: async (userId) => (await standing.accountAgeOf(userId)).usernameAcquiredAt,
    accountCreatedAt: async (userId) => {
      const { registeredAtMs } = await standing.accountAgeOf(userId);
      return registeredAtMs === null || !Number.isFinite(registeredAtMs)
        ? null
        : new Date(registeredAtMs).toISOString();
    },
    hasTraded: async (userId) => (await standing.tradingOf(userId)) === "traded",
  };
}

export interface DirectConversationDirectory {
  /** 这对用户是否已有会话（目录行在会话 DO 答应进入后才写）。 */
  readonly has: (pair: DirectPair) => Promise<boolean>;
  /** 幂等登记私信对（并发 / 重复 open 不产生第二行）。 */
  readonly register: (input: {
    readonly conversationId: string;
    readonly pair: DirectPair;
    readonly createdBy: UserId;
    readonly now: string;
  }) => Promise<void>;
}

export interface DirectConversationHost {
  /**
   * 只读：对方是否已接受我（会话里对方的成员状态是 accepted）。availability 用它判断「已接受的旧会话」，不建任何东西。
   */
  readonly peerAccepted: (conversationId: string, viewerId: UserId) => Promise<boolean>;
  /**
   * 会话 DO 的幂等进入（同 `openDirectConversationMember`）：未建按判定建，已建按成员状态答。
   * 返回发起者的发送模式；null = 不能进入。
   */
  readonly open: (
    conversationId: string,
    input: {
      readonly pair: DirectPair;
      readonly initiatorId: UserId;
      readonly decision: DmEntryMode;
      readonly hardDenied: boolean;
      readonly readReceipts: { readonly initiator: boolean; readonly recipient: boolean };
      /** 请求的垃圾判据（SIGLA-2138），只有 request 模式且是新建时才有。 */
      readonly requestSpam: DmRequestSpamSignal | null;
      /** 收件人已注销（SIGLA-2141）：已有会话只读，历史照常可看。 */
      readonly peerDeactivated?: boolean;
      readonly now: string;
    },
  ) => Promise<DmSendMode | null>;
}

export class DmUnavailableError extends Error {
  constructor() {
    super("DM_UNAVAILABLE");
    this.name = "DmUnavailableError";
  }
}

/** 首次使用私信前未同意社区规则（App Store 1.2）：403，两壳先弹同意页，同意后重试 open。 */
export class DmTermsRequiredError extends Error {
  constructor() {
    super("DM_TERMS_REQUIRED");
    this.name = "DmTermsRequiredError";
  }
}

/** 发请求门槛未满（用户名不满 24 小时且 HL 账户没有成交）：403，客户端提示「再等等 / 先交易」。 */
export class DmRequestGateError extends Error {
  constructor() {
    super("DM_REQUEST_GATE");
    this.name = "DmRequestGateError";
  }
}

/** 今日请求额度用尽：429，客户端提示明天再来。 */
export class DmRequestLimitedError extends Error {
  constructor() {
    super("DM_REQUEST_LIMIT");
    this.name = "DmRequestLimitedError";
  }
}

/**
 * 个人页 Message 按钮的判定（无副作用）。硬拒绝（屏蔽 / 未命名 / 封禁）立即 denied；否则已有对方已接受的旧会话即 direct
 *（资格只在首次发言判定，收紧不影响已接受的会话，ADR-0252 §2），没有才按对方现行策略判。denied 不区分原因。
 */
export async function dmAvailability(
  deps: DmEntryDependencies & {
    readonly directory: Pick<DirectConversationDirectory, "has">;
    readonly host: Pick<DirectConversationHost, "peerAccepted">;
  },
  senderId: UserId,
  recipientId: UserId,
): Promise<DmEntryMode> {
  const facts = await readDmEntryFacts(deps, senderId, recipientId);
  if (facts === null) return "denied";
  const decisionFacts = entryDecisionOf(facts);
  const decision = decideDmEntry(decisionFacts);
  if (decision === "direct" || isDmHardDenied(decisionFacts)) return decision;
  // 先查目录：从没开过会话就不碰会话 DO（不为它实例化）。
  const pair = directPairOf(senderId, recipientId);
  if (!(await deps.directory.has(pair))) return decision;
  const conversationId = await directConversationIdOf(senderId, recipientId);
  return (await deps.host.peerAccepted(conversationId, senderId)) ? "direct" : decision;
}

interface DmEntryFacts {
  readonly senderNamed: boolean;
  readonly recipientNamed: boolean;
  readonly blockedEitherWay: boolean;
  readonly senderDeactivated: boolean;
  readonly recipientDeactivated: boolean;
  readonly sender: SocialSettings;
  readonly recipient: SocialSettings;
  readonly recipientFollowsSender: boolean;
}

function entryDecisionOf(facts: DmEntryFacts) {
  return {
    senderNamed: facts.senderNamed,
    recipientNamed: facts.recipientNamed,
    blockedEitherWay: facts.blockedEitherWay,
    senderSuspended: isSocialSuspended(facts.sender),
    senderDeactivated: facts.senderDeactivated,
    recipientDeactivated: facts.recipientDeactivated,
    recipientPolicy: facts.recipient.dmPolicy,
    recipientFollowsSender: facts.recipientFollowsSender,
  };
}

/** 资格判定要的全部跨用户事实（settings 同时给 open 初始化会话成员的已读回执快照）。自己对自己 → null。 */
async function readDmEntryFacts(
  deps: DmEntryDependencies,
  senderId: UserId,
  recipientId: UserId,
): Promise<DmEntryFacts | null> {
  if (senderId === recipientId) return null;
  const [
    senderNamed,
    recipientNamed,
    blockedEitherWay,
    senderDeactivated,
    recipientDeactivated,
    sender,
    recipient,
    recipientFollowsSender,
  ] = await Promise.all([
    deps.isNamed(senderId),
    deps.isNamed(recipientId),
    isBlockedEitherWay(deps.blocks, senderId, recipientId),
    deps.isDeactivated(senderId),
    deps.isDeactivated(recipientId),
    readSocialSettings(deps.settings, senderId),
    readSocialSettings(deps.settings, recipientId),
    deps.isFollowing(recipientId, senderId),
  ]);
  return {
    senderNamed,
    recipientNamed,
    blockedEitherWay,
    senderDeactivated,
    recipientDeactivated,
    sender,
    recipient,
    recipientFollowsSender,
  };
}

/**
 * 判定 → 门槛 / 额度（只对新请求）→ 目录 → 会话 DO（都幂等，中途失败重试即可）。新会话按收件人现行策略判定；
 * 已有会话由会话 DO 按成员状态答（收紧不影响已接受的会话）。不能进入抛 `DmUnavailableError`，不说明原因；
 * 门槛 / 额度分别抛 `DmRequestGateError` / `DmRequestLimitedError`（客户端据错误码提示，SIGLA-2138）。
 */
export async function openDirectConversation(
  deps: DmEntryDependencies & {
    readonly directory: DirectConversationDirectory;
    readonly host: DirectConversationHost;
    readonly request: DmRequestDependencies;
  },
  senderId: UserId,
  recipientId: UserId,
  nowMs: number,
): Promise<DmOpenResponse> {
  const facts = await readDmEntryFacts(deps, senderId, recipientId);
  if (facts === null) throw new DmUnavailableError();
  const decisionFacts = entryDecisionOf(facts);
  const decision = decideDmEntry(decisionFacts);
  const pair = directPairOf(senderId, recipientId);
  const existing = await deps.directory.has(pair);
  // 注销只读（SIGLA-2141）：对方已注销时不能新开，但已有会话保留历史、照常进入（输入栏由 readOnly 锁住）。
  // 屏蔽 / 发起者注销 / 未命名 / 封禁仍是硬拒绝——屏蔽立即生效，已有会话也进不去。
  const readOnly = facts.recipientDeactivated;
  if (
    facts.blockedEitherWay ||
    !facts.senderNamed ||
    facts.senderDeactivated ||
    decisionFacts.senderSuspended ||
    (!facts.recipientNamed && !readOnly)
  )
    throw new DmUnavailableError();
  if (readOnly && !existing) throw new DmUnavailableError();
  if (decision === "denied" && !existing) throw new DmUnavailableError();
  // 社区规则同意（App Store 1.2）：首次使用私信前必须同意一次；availability 不受影响，进来再弹同意页。
  if (!hasAcceptedCommunityTerms(facts.sender)) throw new DmTermsRequiredError();
  // 门槛 / 额度 / 垃圾判据只对「新开的请求」算一次：已有会话按成员状态答，不消耗额度也不重判（ADR-0252 §2 / §4）。
  const newRequest = decision === "request" && !existing;
  const requestSpam = newRequest ? await admitNewRequest(deps.request, senderId, nowMs) : null;
  const conversationId = await directConversationIdOf(senderId, recipientId);
  const now = new Date(nowMs).toISOString();
  // 目录先于 DO 写（幂等）：DO 建好而目录没写上的半失败，下次策略收紧后仍能按目录找回会话。策略拒掉的陌生人不留目录行。
  if (decision !== "denied")
    await deps.directory.register({ conversationId, pair, createdBy: senderId, now });
  const mode = await deps.host.open(conversationId, {
    pair,
    initiatorId: senderId,
    decision,
    // 注销特例不能带 hardDenied 进 DO：那会把已有会话的进入也一并拒掉。
    hardDenied: false,
    readReceipts: {
      initiator: facts.sender.readReceipts,
      recipient: facts.recipient.readReceipts,
    },
    requestSpam,
    peerDeactivated: readOnly,
    now,
  });
  if (mode === null) throw new DmUnavailableError();
  // 消息请求卡的安全提示（ADR-0282 §7）：双方同在某群时显示固定提示；读不到按「不同群」保守处理。
  const sharedGroup = await deps.sharesGroup(senderId, recipientId).catch(() => false);
  return { conversationId, peerId: recipientId, mode, readOnly, sharedGroup };
}

/**
 * 新请求的门槛 → 额度 → 垃圾判据（顺序即成本：门槛先判，用户名够老就不问 HL）。
 * 返回这条请求的垃圾判据（链接那条由会话 DO 从正文补）。
 */
async function admitNewRequest(
  request: DmRequestDependencies,
  senderId: UserId,
  nowMs: number,
): Promise<DmRequestSpamSignal | null> {
  const usernameAcquiredAt = await request.usernameAcquiredAt(senderId);
  if (!dmRequestGateSatisfied({ usernameAcquiredAt, hasTraded: false, nowMs })) {
    if (!(await request.hasTraded(senderId))) throw new DmRequestGateError();
  }
  const [accountCreatedAt, reportCount] = await Promise.all([
    request.accountCreatedAt(senderId),
    request.openReportsAgainst(senderId),
  ]);
  const limit = dmRequestDailyLimit({ accountCreatedAt, nowMs });
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const quota = await request.consumeRequestQuota({ userId: senderId, day, limit });
  if (!quota.allowed) throw new DmRequestLimitedError();
  return dmRequestSpamSignal({
    accountCreatedAt,
    nowMs,
    reportedByOthers: reportCount >= DM_REPORT_SPAM_THRESHOLD,
    containsLink: false,
  });
}
