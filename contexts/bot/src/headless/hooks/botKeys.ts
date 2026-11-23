// Bot 进入判定与列表的 queryKey：读 hook 与[[首页快照]]回灌共用同一份，回灌才命中得上。
import type { Network } from "@sigla/shared-kernel";

import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";

type Session = BotOwnerSession | null | undefined;

export function ownerKey(runtime: BotRuntime, network: Network, session: Session) {
  return [network, runtime.botOrigin(), session?.walletAddress, session?.userId];
}

export function botsKey(runtime: BotRuntime, network: Network, session: Session) {
  return ["bot-bots", ...ownerKey(runtime, network, session)] as const;
}

/** token 禁止进 key；key 已含 session 的全部非 secret 维度（钱包 / user / revision）。 */
export function botAccessKey(runtime: BotRuntime, network: Network, session: Session) {
  return [
    "bot-access",
    network,
    runtime.botOrigin(),
    session?.walletAddress,
    session?.userId,
    session?.revision,
  ] as const;
}
