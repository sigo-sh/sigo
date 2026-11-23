import type { ThreadCardRegistry } from "@sigla/agent-tooling";
import {
  CORE_CARDLESS_TOOLS,
  CORE_THREAD_CARD_KINDS,
  type CoreThreadCard,
} from "@sigla/bot/server";
import { CONNECTOR_THREAD_CARD_KINDS, type ConnectorThreadCard } from "@sigla/connectors/server";
import {
  COMPUTER_THREAD_CARD_KINDS,
  DESKTOP_TOOL_NAMES,
  type ComputerArtifactCard,
} from "@sigla/execution-target/server";
import { HL_THREAD_CARD_KINDS, type HlThreadCard } from "@sigla/trade-execution/server";

// 线程卡片登记（ADR-0327 §2 / 规则四）：核心 + HL + 云电脑 + connectors 各自发布的卡片 kind 合成一张，Channel 回复把卡降级成一行摘要时用（同两壳的
// 拼法）。桌面节点 tool 的结果另有卡面，不按 `output.cards` 出卡。

type OwnerThreadCard = CoreThreadCard | HlThreadCard | ComputerArtifactCard | ConnectorThreadCard;

export const OWNER_THREAD_CARDS: ThreadCardRegistry<OwnerThreadCard> = {
  kinds: {
    ...CORE_THREAD_CARD_KINDS,
    ...HL_THREAD_CARD_KINDS,
    ...COMPUTER_THREAD_CARD_KINDS,
    ...CONNECTOR_THREAD_CARD_KINDS,
  },
  cardlessTools: new Set([...CORE_CARDLESS_TOOLS, ...DESKTOP_TOOL_NAMES]),
};
