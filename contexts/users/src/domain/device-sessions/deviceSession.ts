import type { SessionClient } from "../sign-requests/signRequest";

/**
 * 设备会话（ADR-0207 §5 §6）：一台设备一条 users 会话 + 一把 named agent。会话结束只记 `endedAt`，
 * 行留着供「待撤销」；agent 是否仍有效不存 server，展示时实时查链上 `extraAgents`（ADR-0083）。
 */

/** 设备 agent 名：`sigla-<6 位 base32>`（ADR-0207 §5），带 ` valid_until <ms>` 后缀前 16 字符内。 */
export const DEVICE_AGENT_NAME_PATTERN = /^sigla-[a-z2-7]{6}$/;

/**
 * 会话结束时 server 给该会话实时通道推的帧与关闭码（SIGLA-1705）：电脑据此当场清本机会话。
 * 两端共用一份，server 经 `/server` 门、电脑经 `.` 门取。
 */
export const SESSION_ENDED_FRAME_TYPE = "session.ended";
export const SESSION_ENDED_CLOSE_CODE = 4401;

export type ComputerClient = Exclude<SessionClient, "mobile">;

export function isComputerClient(client: SessionClient): client is ComputerClient {
  return client !== "mobile";
}

export interface DeviceSession {
  readonly sessionId: string;
  readonly client: SessionClient;
  readonly deviceLabel: string | null;
  readonly ua: string | null;
  readonly ipGeo: string | null;
  readonly agentAddress: string | null;
  readonly agentName: string | null;
  readonly createdAt: string;
  readonly lastSeenAt: string | null;
  readonly expiresAt: string;
  /** 非空 = 已登出；`agentRevokedAt` 仍为空即「待撤销」（agent 还占着链上名额）。 */
  readonly endedAt: string | null;
  /** 这把 agent 已确认撤掉，或已被新设备同名顶替。 */
  readonly agentRevokedAt: string | null;
  readonly current: boolean;
}

export interface ComputerSessionGrant {
  readonly userId: string;
  readonly accessTokenHash: string;
  /** access token 寿命（1 小时，不超过会话到期，ADR-0249）。 */
  readonly accessExpiresAt: string;
  readonly refreshTokenHash: string;
  readonly sessionId: string;
  readonly client: ComputerClient;
  readonly deviceLabel: string;
  readonly ua: string;
  readonly ipGeo: string | null;
  readonly agentAddress: string;
  /** 生效的 agent 名：顶掉旧设备时就是旧设备的名字。 */
  readonly agentName: string;
  readonly now: string;
  readonly expiresAt: string;
}

export interface DeviceSessionRepository {
  /**
   * 本人未过期的全部会话（含已登出的），外加已过期但 agent 未撤销的电脑会话（到期未剪枝的 agent 仍能交易、
   * 仍占名额，设备页里列为「待撤销」，ADR-0207 修订 SIGLA-1704）。
   */
  list(userId: string, currentTokenHash: string, now: string): Promise<readonly DeviceSession[]>;
  /**
   * 本人 agent 未撤销的电脑会话（不看会话是否过期：到期未剪枝的 agent 仍占链上名额），每个 agent 名取最新一条。
   * 是否真占名额由调用方与链上 `extraAgents` 求交。
   */
  computerAgents(userId: string): Promise<readonly DeviceSession[]>;
  /** 结束本人的一条会话；不存在 / 已过期 → false，已结束 → true（幂等）。 */
  end(userId: string, sessionId: string, now: string): Promise<boolean>;
  /** 撤销中继确认链上 `missing` 之后：结束并标记本人所有用这把 agent 的会话。 */
  endByAgent(userId: string, agentAddress: string, now: string): Promise<void>;
  /**
   * 原子签发电脑会话，并把同名（被顶掉的）旧会话结束、标记为已顶替。名额由 HL 判，不在这里卡。
   * 返回被顶掉、此前还登着的会话（调用方据此把那台电脑当场踢下线）。
   */
  issueComputer(grant: ComputerSessionGrant): Promise<readonly string[]>;
  /** 一次性消费登录挑战；已被用过 / 过期返回 false。 */
  consumeChallenge(challengeId: string, now: string): Promise<boolean>;
  /**
   * 续期一台电脑：换上新 agent 地址、到期时间延到新 agent 的 `valid_until`（ADR-0207 §5）。
   * 只延会话：当前 access 寿命不变，之后经 refresh 轮换出的 token 才用到新的到期时间（ADR-0249 §3）。
   * 会话已结束 / 已过期 → false。
   */
  renewComputer(
    userId: string,
    sessionId: string,
    renewal: { readonly agentAddress: string; readonly expiresAt: string; readonly now: string },
  ): Promise<boolean>;
  /** 会话是否仍有效（未结束、未过期）。 */
  isLive(userId: string, sessionId: string, now: string): Promise<boolean>;
}
