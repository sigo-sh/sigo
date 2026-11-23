const DAY_MS = 24 * 60 * 60 * 1000;

/** web 两条登录腿共用同一个 HL named agent；同名重授权会顶替上一把。 */
export const DEFAULT_AGENT_NAME = "sigla-agent";

/** mobile 每 (master, network, 设备) 一把的 named agent（ADR-0177）：与 web 的 `sigla-agent` 互不顶替。 */
export const MOBILE_AGENT_NAME = "sigla-mobile";

/** Sigla Bot 的委托 agent（`@sigla/bot` 的 `HL_BOT_AGENT_NAME`，ADR-0188）：API Wallets 列表据此认出它。 */
export const BOT_AGENT_NAME = "sigla-bot";

/** Web / 桌面设备 agent 的名字格式（`@sigla/users` 的 `DEVICE_AGENT_NAME_PATTERN`，ADR-0207 §5）。 */
export const DEVICE_AGENT_NAME_PATTERN = /^sigla-[a-z2-7]{6}$/;

/** HL agent 从授权时刻起固定有效 180 天。 */
export const AGENT_AUTHORIZATION_DURATION_MS = 180 * DAY_MS;

/** 到期前 7 天进入重新授权窗口。 */
export const AGENT_RENEWAL_GRACE_MS = 7 * DAY_MS;

/**
 * HL 把到期时间编码在 agentName 的保留后缀中；`extraAgents` 会把名称和 validUntil 分开返回。
 * @see https://github.com/nktkas/hyperliquid/blob/master/src/api/exchange/_methods/approveAgent.ts
 */
export function agentAuthorizationName(
  authorizedAt: number,
  name: string = DEFAULT_AGENT_NAME,
  validityMs: number = AGENT_AUTHORIZATION_DURATION_MS,
): string {
  return `${name} valid_until ${authorizedAt + validityMs}`;
}
