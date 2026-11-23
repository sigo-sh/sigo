import type { DeviceSession } from "./deviceSession";

/**
 * 每账户 named agent 名额的已知下限。HL 文档写「1 unnamed + up to 3 named」
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet），
 * mainnet 实测满额回 `Too many extra agents for cumulative volume traded. Current limit is 3`，且上限随累计交易量
 * 上调、阈值未公开（docs/spikes/hl-named-agent-mainnet-cap/FINDINGS.md，SIGLA-1700）。
 * 故预检只按下限判满：上限更高的账户最多被多问一次「顶掉哪台」，HL 的拒绝仍是最终判官。
 */
export const HL_NAMED_AGENT_FLOOR = 3;

/** 链上 `extraAgents` 的一条（unnamed agent 的名字是空串）。 */
export interface ChainAgent {
  readonly address: string;
  readonly name: string;
  /** 链上的 `validUntil`（ms）；HL 没给时缺省。 */
  readonly validUntil?: number | null;
}

/**
 * 电脑能否再占一把 agent（ADR-0207 §5）。名额以链上为准：`sigla-mobile`、bot、官方 app 等第三方 agent、
 * 到期未剪枝的 agent 都占名额（SIGLA-1700：到期不即时剪枝且仍占名额）。可顶掉 = 本人的 Sigla 电脑会话里
 * agent 仍挂在链上的那些——新设备沿用它的名字同名重批即注销旧 agent，名额不变。第三方 agent 顶不掉。
 */
export function computerAgentCapacity(
  chain: readonly ChainAgent[],
  computers: readonly DeviceSession[],
): { readonly full: boolean; readonly evictable: readonly DeviceSession[] } {
  const onChain = new Set(chain.map((agent) => agent.address.toLowerCase()));
  return {
    full: chain.filter((agent) => agent.name !== "").length >= HL_NAMED_AGENT_FLOOR,
    evictable: computers.filter(
      (session) => session.agentAddress !== null && onChain.has(session.agentAddress.toLowerCase()),
    ),
  };
}

/**
 * 满额时默认顶掉的电脑（ADR-0208 §4）：可顶掉的里面最久未活跃（`last_seen_at` 最早，从没活跃过按创建时间）的那台。
 * 流程内不改选，事后在 Devices 管理。不满额或没有可顶掉的 → null。
 */
export function defaultReplacement(capacity: {
  readonly full: boolean;
  readonly evictable: readonly DeviceSession[];
}): DeviceSession | null {
  if (!capacity.full) return null;
  const activeAt = (session: DeviceSession) => Date.parse(session.lastSeenAt ?? session.createdAt);
  return capacity.evictable.reduce<DeviceSession | null>(
    (oldest, session) =>
      oldest === null || activeAt(session) < activeAt(oldest) ? session : oldest,
    null,
  );
}
