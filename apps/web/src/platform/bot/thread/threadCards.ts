import {
  threadCardKey as registryCardKey,
  threadCardsOf as registryCardsOf,
  type ThreadCardRegistry,
  type UnknownThreadCard,
} from "@sigla/agent-tooling";
import type { CoreThreadCard } from "@sigla/bot";
import { CORE_CARDLESS_TOOLS, CORE_THREAD_CARD_KINDS } from "@sigla/bot/shell";
import type { ConnectorThreadCard } from "@sigla/connectors";
import { CONNECTOR_THREAD_CARD_KINDS } from "@sigla/connectors/shell";
import type { ComputerArtifactCard } from "@sigla/execution-target";
import { COMPUTER_THREAD_CARD_KINDS, DESKTOP_TOOL_NAMES } from "@sigla/execution-target/shell";
import type { HlThreadCard } from "@sigla/trade-execution";
import { HL_THREAD_CARD_KINDS } from "@sigla/trade-execution/shell";

// 线程卡片按 kind 分派（ADR-0221 §6 / ADR-0327 §2，SIG-234）：核心、HL（trade-execution）、云电脑（execution-target）、connectors 各自在门里发布卡片 kind
// 的解码与去重键，壳把它们合成一张登记；未知 kind 走兜底卡。桌面节点 tool 的结果另有卡面，不按 `output.cards` 出卡。

export type { UnknownThreadCard };

/** 线程里能渲染的一张卡（按 `kind` 分派渲染）。 */
export type ThreadCard =
  CoreThreadCard | HlThreadCard | ComputerArtifactCard | ConnectorThreadCard | UnknownThreadCard;

type KnownThreadCard = Exclude<ThreadCard, UnknownThreadCard>;

export const THREAD_CARDS: ThreadCardRegistry<KnownThreadCard> = {
  kinds: {
    ...CORE_THREAD_CARD_KINDS,
    ...HL_THREAD_CARD_KINDS,
    ...COMPUTER_THREAD_CARD_KINDS,
    ...CONNECTOR_THREAD_CARD_KINDS,
  },
  cardlessTools: new Set([...CORE_CARDLESS_TOOLS, ...DESKTOP_TOOL_NAMES]),
};

type ThreadMessage = Parameters<typeof registryCardsOf>[0];

/** 一条 bot 消息里 tool 结果带出的卡片（按 tool 调用顺序；同一实体重复出现只留第一张）。 */
export function threadCardsOf(message: ThreadMessage): ThreadCard[] {
  return registryCardsOf(message, THREAD_CARDS);
}

export function threadCardKey(card: ThreadCard): string {
  return registryCardKey(card, THREAD_CARDS.kinds);
}
