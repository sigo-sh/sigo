import type { ThreadCardRegistry } from "@sigla/agent-tooling";
import type { ConnectorThreadCard } from "@sigla/connectors";
import { CONNECTOR_THREAD_CARD_KINDS } from "@sigla/connectors/shell";
import type { ComputerArtifactCard } from "@sigla/execution-target";
import { COMPUTER_THREAD_CARD_KINDS, DESKTOP_TOOL_NAMES } from "@sigla/execution-target/shell";
import type { HlThreadCard } from "@sigla/trade-execution";
import { HL_THREAD_CARD_KINDS } from "@sigla/trade-execution/shell";

import { CORE_CARDLESS_TOOLS, CORE_THREAD_CARD_KINDS, type CoreThreadCard } from "../threadModel";

// 测试用的线程卡片登记：同两壳与组合根的拼法（核心 + HL + 云电脑 + connectors），核心的卡片读模型测试走真实分派。

export type TestThreadCard =
  CoreThreadCard | HlThreadCard | ComputerArtifactCard | ConnectorThreadCard;

export const THREAD_CARDS: ThreadCardRegistry<TestThreadCard> = {
  kinds: {
    ...CORE_THREAD_CARD_KINDS,
    ...HL_THREAD_CARD_KINDS,
    ...COMPUTER_THREAD_CARD_KINDS,
    ...CONNECTOR_THREAD_CARD_KINDS,
  },
  cardlessTools: new Set([...CORE_CARDLESS_TOOLS, ...DESKTOP_TOOL_NAMES]),
};
