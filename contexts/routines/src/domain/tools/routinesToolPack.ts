import {
  insertToolsAfter,
  type BuiltinToolPack,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";

import {
  PROPOSE_ROUTINE_TOOL,
  PROPOSE_ROUTINE_UPDATE_TOOL,
} from "../value-objects/routine/proposalProtocol";
import { LIST_ROUTINES_TOOL } from "../value-objects/routine/routineProtocol";
import {
  PROPOSE_ROUTINE_DESCRIPTION,
  PROPOSE_ROUTINE_UPDATE_DESCRIPTION,
  ProposeRoutineInputSchema,
  ProposeRoutineUpdateInputSchema,
} from "./proposeRoutineTools";
import { LIST_ROUTINES_DESCRIPTION, ListRoutinesInputSchema } from "./routineTools";

// routines 的 tool 包（ADR-0327 §1 / §2）：`propose_routine` + `propose_routine_update` + `list_routines`。事实表照搬自核心包（行为零变化）：层仍是 `core`
//（给模型的 `tool_search` 分组名单按注册单位分组，组合根把本包的 tool 并进核心那一组的原位置，见 `apps/bot` 的 `toolPacks.ts`）。

const ROUTINES_FACTS = {
  layer: "core",
  networks: ["mainnet", "testnet"],
  exposure: "direct",
  cardKinds: [],
} as const satisfies Partial<ToolFacts>;

/**
 * propose 类：持久变更，无人值守的 routine 来源 Run 不挂（PRD 65）。两个 tool 恒进确认卡（批准才落库）。
 * `propose_routine_update` 常驻：eval 里它一延迟，「以后早报别提 meme」就被误存成画像（误触发零容忍，ADR-0294 §2）。
 */
const PROPOSE_ROUTINE_FACTS: ToolFacts = {
  ...ROUTINES_FACTS,
  effect: { approval: "persistent_change" },
  concurrency: "serial",
  sources: ["user"],
  taintSource: false,
};

/** `list_routines`（SIGLA-2018）：所有者自己的数据（不打污染）；只给 user 来源，同 propose 类（Routine Run 改不了 Routine）。 */
const LIST_ROUTINES_FACTS: ToolFacts = {
  ...ROUTINES_FACTS,
  effect: "read",
  concurrency: "parallel",
  sources: ["user"],
  taintSource: false,
};

/** routines 发布的 tool 包；契约顺序 = 核心包里原有顺序（两个 propose 在前，`list_routines` 在后）。 */
export const ROUTINES_TOOL_PACK: BuiltinToolPack = {
  id: "routines",
  layer: "core",
  tools: [
    {
      name: PROPOSE_ROUTINE_TOOL,
      description: PROPOSE_ROUTINE_DESCRIPTION,
      input: ProposeRoutineInputSchema,
      facts: PROPOSE_ROUTINE_FACTS,
    },
    {
      name: PROPOSE_ROUTINE_UPDATE_TOOL,
      description: PROPOSE_ROUTINE_UPDATE_DESCRIPTION,
      input: ProposeRoutineUpdateInputSchema,
      facts: PROPOSE_ROUTINE_FACTS,
    },
    {
      name: LIST_ROUTINES_TOOL,
      description: LIST_ROUTINES_DESCRIPTION,
      input: ListRoutinesInputSchema,
      facts: LIST_ROUTINES_FACTS,
    },
  ] satisfies readonly ToolContract[],
};

/**
 * 把本包的 tool 并回核心包的原位置（组合根用，ADR-0327 §3 不变量：给模型的定义序与 `tool_search` 分组名逐字不变）：
 * `propose_routine*` 紧跟画像退役 `retire_profile_entry`，`list_routines` 紧跟连接授予提议 `propose_connection_grant`。
 */
export function insertRoutinesTools(core: BuiltinToolPack): BuiltinToolPack {
  const [proposeRoutine, proposeRoutineUpdate, listRoutines] = ROUTINES_TOOL_PACK.tools;
  return insertToolsAfter(
    insertToolsAfter(core, "retire_profile_entry", [proposeRoutine!, proposeRoutineUpdate!]),
    "propose_connection_grant",
    [listRoutines!],
  );
}
