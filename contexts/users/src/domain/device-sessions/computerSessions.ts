import type { ChainAgent } from "./agentCapacity";
import type { DeviceSession } from "./deviceSession";

/**
 * 设备会话里「电脑」的读法（ADR-0207 §5 §6）。agent 是否仍有效不存 server，与链上 `extraAgents` 求交由调用方给。
 */

/** agent 还没确认撤掉的电脑会话（不看会话是否结束）：设备页与名额判定共用的输入。 */
export function computersHoldingAgents(sessions: readonly DeviceSession[]): DeviceSession[] {
  return sessions.filter(
    (session) => session.client !== "mobile" && session.agentRevokedAt === null,
  );
}

/** `active` = 会话还活着；`revokePending` = 已登出 / 已过期，但 agent 仍挂在链上，还能交易，要手机撤销。 */
export type ComputerDeviceState = "active" | "revokePending";

export interface ComputerDevice {
  readonly session: DeviceSession;
  readonly state: ComputerDeviceState;
  /** 这把设备 agent 当前在链上（`extraAgents` 里有它的地址）。 */
  readonly agentOnChain: boolean;
  /** 链上 agent 的 `validUntil`；未上链（未入金登录、没开过交易）或链上没给 ⇒ null。 */
  readonly agentExpiresAt: number | null;
  /** 会话还活着且 5 分钟内活跃过（「Active now」）。 */
  readonly activeNow: boolean;
}

/** 最近活跃在这之内算「Active now」。 */
export const ACTIVE_NOW_MS = 5 * 60 * 1000;

const STATE_ORDER: Record<ComputerDeviceState, number> = { active: 0, revokePending: 1 };

function lastActive(session: DeviceSession): number {
  return Date.parse(session.lastSeenAt ?? session.createdAt);
}

/**
 * 两端设备列表里的电脑（ADR-0207 §6），也是「全部登出」要处理的对象：会话还活着，或已登出 / 已过期但 agent 仍在链上
 *（待撤销）。手机本身、agent 已撤销、agent 已从链上消失且会话不在了的都不列。本机最前，已登录按最近活跃，待撤销垫底。
 */
export function computerDevicesOf(
  sessions: readonly DeviceSession[],
  chain: readonly ChainAgent[],
  now: number,
): ComputerDevice[] {
  const agents = new Map(chain.map((agent) => [agent.address.toLowerCase(), agent]));
  const devices: ComputerDevice[] = [];
  for (const session of computersHoldingAgents(sessions)) {
    const listed =
      session.agentAddress === null ? undefined : agents.get(session.agentAddress.toLowerCase());
    // 过了 validUntil 还没被剪枝的 agent 仍占名额，但已不能交易，无需撤销（SIGLA-1700）。
    const agent = listed?.validUntil != null && listed.validUntil <= now ? undefined : listed;
    const live = session.endedAt === null && Date.parse(session.expiresAt) > now;
    if (!live && agent === undefined) continue;
    devices.push({
      session,
      state: live ? "active" : "revokePending",
      agentOnChain: agent !== undefined,
      agentExpiresAt: agent?.validUntil ?? null,
      activeNow: live && now - lastActive(session) < ACTIVE_NOW_MS,
    });
  }
  return devices.sort(
    (a, b) =>
      Number(b.session.current) - Number(a.session.current) ||
      STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
      lastActive(b.session) - lastActive(a.session),
  );
}

/** 两端设备列表里的手机：还登着的 mobile 会话（电脑侧「Your phone」）。 */
export function phoneSessionsOf(sessions: readonly DeviceSession[], now: number): DeviceSession[] {
  return sessions.filter(
    (session) =>
      session.client === "mobile" &&
      session.endedAt === null &&
      Date.parse(session.expiresAt) > now,
  );
}
