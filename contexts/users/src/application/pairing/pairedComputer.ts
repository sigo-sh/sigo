import {
  computerAgentCapacity,
  defaultReplacement,
  type ChainAgent,
} from "../../domain/device-sessions/agentCapacity";
import type {
  ComputerClient,
  DeviceSessionRepository,
} from "../../domain/device-sessions/deviceSession";
import type { PairingAgent, PairingDevice } from "../../domain/pairing/pairing";
import type { PairingReplace } from "../../domain/pairing/pairingScan.types";
import { UserError } from "../../domain/userError";
import { ACCESS_TOKEN_TTL_MS, COMPUTER_SESSION_TTL_MS } from "../../domain/userRules";
import type { UserDependencies } from "../ports";

export interface PairingDependencies extends UserDependencies {
  readonly sessions: DeviceSessionRepository;
  /** 链上 `extraAgents`（HL info 只读）：名额以链上为准，server 不自己记账。 */
  readonly namedAgents: (walletAddress: string) => Promise<readonly ChainAgent[]>;
}

/** 电脑数满额且没有可顶掉的 Sigla 电脑（或扫码后名额被占满）：这一单登录不了（ADR-0208 §4）。 */
export class ComputerLimitError extends Error {
  constructor() {
    super("COMPUTER_LIMIT");
    this.name = "ComputerLimitError";
  }
}

/**
 * 扫码时定下这一单顶掉哪台（ADR-0208 §4）：满额时 = 本人可顶掉的电脑里最久未活跃的那台，流程内不改选。
 * `noRoom` = 满额但名额全被第三方 agent 占着，手机出「没有可顶替名额」例外页。
 */
export async function pairingReplacement(
  deps: PairingDependencies,
  phone: { readonly userId: string; readonly walletAddress: string },
): Promise<{ readonly replace: PairingReplace | null; readonly noRoom: boolean }> {
  const capacity = computerAgentCapacity(
    await deps.namedAgents(phone.walletAddress),
    await deps.sessions.computerAgents(phone.userId),
  );
  // 顶替靠同名重批：没有 agent 名的会话顶不掉。
  const named = defaultReplacement({
    full: capacity.full,
    evictable: capacity.evictable.filter((session) => session.agentName !== null),
  });
  const replace =
    named?.agentName == null
      ? null
      : { sessionId: named.sessionId, deviceLabel: named.deviceLabel, agentName: named.agentName };
  return { replace, noRoom: capacity.full && replace === null };
}

/**
 * 手机签完配对批次后的会话归属判定：验 SIWE（服务端签发的挑战原文）→ 签名钱包必须就是手机这条
 * mobile 会话的钱包（手机切到哪个账户就登哪个 master）→ 按链上 `extraAgents` 预检 agent 名额 → 一次性消费挑战。
 * 顶替对象是扫码时定下的（`pairingReplacement`），新设备沿用它的 agent 名同名重批；手机签的 approveAgent
 * 必须用返回的 `agentName`。扫码后名额才被占满（没定顶替对象）→ `ComputerLimitError`，挑战不消费。
 *
 * 只认证「谁的 master」；approveAgent 是否被 HL 接受不归这里判（ADR-0083）。
 */
export async function authorizePairedComputer(
  deps: PairingDependencies,
  input: {
    readonly challengeId: string;
    readonly signature: `0x${string}`;
    /** Web 发起配对时生成的 agent 名（不顶掉旧设备时生效）。 */
    readonly agentName: string;
    /** 扫码时定下的顶替对象。 */
    readonly replaceSessionId: string | null;
    /** 发起这一步的手机会话（已验证为 mobile）。 */
    readonly phone: { readonly userId: string; readonly walletAddress: string };
    readonly now: number;
  },
): Promise<{
  readonly userId: string;
  readonly walletAddress: string;
  readonly agentName: string;
}> {
  const at = new Date(input.now).toISOString();
  const challenge = await deps.repository.findChallenge(input.challengeId);
  if (!challenge || challenge.expiresAt <= at || challenge.createdAt > at)
    throw new UserError("CHALLENGE_INVALID");
  if (challenge.walletAddress !== input.phone.walletAddress)
    throw new UserError("CHALLENGE_INVALID");
  if (!(await deps.proof.verify(challenge, input.signature, input.now)))
    throw new UserError("INVALID_SIGNATURE");
  const userId = input.phone.userId;
  const capacity = computerAgentCapacity(
    await deps.namedAgents(challenge.walletAddress),
    await deps.sessions.computerAgents(userId),
  );
  let agentName = input.agentName;
  if (input.replaceSessionId !== null) {
    const replaced = capacity.evictable.find(
      (session) => session.sessionId === input.replaceSessionId,
    );
    if (!replaced?.agentName) throw new UserError("SESSION_NOT_FOUND");
    agentName = replaced.agentName;
  } else if (capacity.full) {
    throw new ComputerLimitError();
  }
  if (!(await deps.sessions.consumeChallenge(input.challengeId, at)))
    throw new UserError("CHALLENGE_INVALID");
  return { userId, walletAddress: challenge.walletAddress, agentName };
}

/**
 * 配对兑换：签发 Web / 桌面的 users 会话。只有这一步写 D1（ADR-0207 §3）。会话不依赖 approveAgent 成功：
 * 被 HL 拒（满额竞态 / 未入金）时 Web 走「开启交易」的手机待签请求补签（ADR-0207 §4）。
 */
export async function issuePairedComputerSession(
  deps: PairingDependencies,
  input: {
    readonly userId: string;
    readonly device: PairingDevice;
    readonly agent: PairingAgent;
    readonly now: number;
  },
): Promise<{
  readonly accessToken: string;
  readonly accessTokenExpiresAt: string;
  readonly refreshToken: string;
  /** 会话上限 = 设备 agent 有效期；刷新不延长，只有手机签名续期才延（ADR-0249 §3）。 */
  readonly sessionExpiresAt: string;
  readonly sessionId: string;
  readonly userId: string;
  readonly client: ComputerClient;
  readonly agentName: string;
  /** 被同名顶掉、刚被结束的旧电脑会话（路由据此把它们当场踢下线）。 */
  readonly displacedSessionIds: readonly string[];
}> {
  const accessToken = deps.credentials.randomToken();
  const refreshToken = deps.credentials.randomToken();
  const sessionId = deps.credentials.randomId();
  const sessionExpiresAt = new Date(input.now + COMPUTER_SESSION_TTL_MS).toISOString();
  const accessTokenExpiresAt = new Date(input.now + ACCESS_TOKEN_TTL_MS).toISOString();
  const now = new Date(input.now).toISOString();
  const displacedSessionIds = await deps.sessions.issueComputer({
    userId: input.userId,
    accessTokenHash: await deps.credentials.hash(accessToken),
    accessExpiresAt: accessTokenExpiresAt,
    refreshTokenHash: await deps.credentials.hash(refreshToken),
    sessionId,
    client: input.device.client,
    deviceLabel: input.device.label,
    ua: input.device.ua,
    ipGeo: input.device.city,
    agentAddress: input.agent.address,
    agentName: input.agent.name,
    now,
    expiresAt: sessionExpiresAt,
  });
  return {
    accessToken,
    accessTokenExpiresAt,
    refreshToken,
    sessionExpiresAt,
    sessionId,
    userId: input.userId,
    client: input.device.client,
    agentName: input.agent.name,
    displacedSessionIds,
  };
}
