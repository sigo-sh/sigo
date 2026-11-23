import {
  capabilityGate,
  type BuiltinToolPack,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";

import { SAVE_SKILL_TOOL } from "../skills/usage/skillWriteProtocol";
import { READ_SKILL_DESCRIPTION, READ_SKILL_TOOL, ReadSkillInputSchema } from "./readSkillTool";
import { SAVE_SKILL_DESCRIPTION, SaveSkillInputSchema } from "./saveSkillTool";

// skills 的 tool 包（ADR-0327 §1 / §2，ADR-0307）：`read_skill` + `save_skill`。事实表照搬自核心包（行为零变化）：层仍是 `core`（给模型的
// `tool_search` 分组名单按注册单位分组，组合根把本包的 tool 并进核心那一组，见 `apps/bot` 的 `toolPacks.ts`）。

/** skill 能力门（ADR-0307 §4.2：本 Run 有可用的 skill 目录；Routine 与聊天同权，ADR-0370）。 */
export const SKILLS_AVAILABLE_GATE = capabilityGate("skills.available");

/** skill 自写门（ADR-0307 §8）：所有者开着「允许 bot 写 skill」。 */
export const SKILL_WRITES_GATE = capabilityGate("skills.writes");

const SKILLS_FACTS = {
  layer: "core",
  networks: ["mainnet", "testnet"],
  exposure: "direct",
  cardKinds: [],
} as const satisfies Partial<ToolFacts>;

/**
 * `read_skill`（ADR-0307 §4.2）：读所有者自己的 skill 库，直出、计入常驻集定额；只在本 bot 有可用 skill 时可见（{@link SKILLS_AVAILABLE_GATE}）。
 * 不占 tool 预算，单独每 Run 至多 KV `quota.readSkillPerRun` 次（缺省 6）。Routine Run 与聊天同权挂目录、可读（ADR-0370，取代 ADR-0307 §9.3 的封闭视图）。
 * 只有所有者在编辑器里写的可信版本，不打污染；不可信版本加载即污染随导入 / 自写票落地。结果可被清理水位清（§4.3）。
 */
const READ_SKILL_FACTS: ToolFacts = {
  ...SKILLS_FACTS,
  effect: "read",
  concurrency: "parallel",
  sources: ["user", "routine", "desktop_command"],
  taintSource: false,
  requires: [SKILLS_AVAILABLE_GATE],
  budgetExempt: true,
  clearableOutput: true,
};

/**
 * `save_skill`（ADR-0307 §8，SIGLA-2489）：持久变更、只挂聊天 Run（Routine 等其他来源不挂，入口是 App 还是 Telegram 不影响）、所有者开着
 * 「允许 bot 写 skill」才可见；harness 判定当场写还是进确认卡（同画像）。延迟加载：常驻集定额已满，平台规则按名点到它。
 */
const SAVE_SKILL_FACTS: ToolFacts = {
  ...SKILLS_FACTS,
  effect: { approval: "persistent_change" },
  concurrency: "serial",
  sources: ["user"],
  taintSource: false,
  exposure: "deferred",
  requires: [SKILL_WRITES_GATE],
};

/** skills 发布的 tool 包；契约顺序即定义序（`read_skill` 在前）。 */
export const SKILLS_TOOL_PACK: BuiltinToolPack = {
  id: "skills",
  layer: "core",
  tools: [
    {
      name: READ_SKILL_TOOL,
      description: READ_SKILL_DESCRIPTION,
      input: ReadSkillInputSchema,
      facts: READ_SKILL_FACTS,
    },
    {
      name: SAVE_SKILL_TOOL,
      description: SAVE_SKILL_DESCRIPTION,
      input: SaveSkillInputSchema,
      facts: SAVE_SKILL_FACTS,
    },
  ] satisfies readonly ToolContract[],
};
