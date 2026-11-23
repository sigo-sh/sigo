import type { ToolRegistryOptions } from "@sigla/agent-tooling";

import { COMPUTER_CARD_KINDS, COMPUTER_GATE } from "../domain/tools/computer/computerToolPack";
import { COMPUTER_FACTS_EXTENSION } from "../domain/tools/computerFacts";
import { DESKTOP_CARD_KINDS, DESKTOP_GATE } from "../domain/tools/desktop/desktopToolPack";

/** 只装本 context 两个 tool 包所需的注册表选项（卡片 kind / 事实扩展 / 名单门）：包内断言测用，不依赖 bot 的整套装配。 */
export const EXECUTION_TARGET_REGISTRY_OPTIONS: ToolRegistryOptions = {
  cardKinds: [COMPUTER_CARD_KINDS, DESKTOP_CARD_KINDS],
  extensions: [COMPUTER_FACTS_EXTENSION],
  listingGates: [COMPUTER_GATE, DESKTOP_GATE],
};
