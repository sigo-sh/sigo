import {
  registerCardKinds,
  TOOL_SEARCH_NAME,
  toolSearchDescription,
  ToolSearchInputSchema,
  WEB_TOOL_NAMES,
  type BuiltinToolPack,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";

import { PROFILE_TOOL_NAMES, type ProfileToolName } from "../../value-objects/proposalProtocol";
import { SHOW_SETTING_TOOL } from "../../value-objects/settings/settingsTarget";
import {
  RETIRE_PROFILE_ENTRY_DESCRIPTION,
  RetireProfileEntryInputSchema,
  SAVE_PROFILE_ENTRY_DESCRIPTION,
  SaveProfileEntryInputSchema,
} from "./proposeTools";
import { SHOW_SETTING_DESCRIPTION, ShowSettingInputSchema } from "./showSettingTool";
import {
  THREAD_SEARCH_DESCRIPTION,
  THREAD_SEARCH_TOOL,
  ThreadSearchInputSchema,
} from "./threadSearchTool";
import { WEB_TOOL_CONTRACTS } from "./webTools";

// 核心层包（ADR-0216 / 0221）：不碰 venue 账户——网页检索 / 抓取、propose 类、`tool_search`。

/** 核心自己的卡（ADR-0221 §6）：`show_setting` 的「打开设置」卡（SIGLA-1934）。 */
export const CORE_CARD_KINDS = registerCardKinds("core", ["core.settings"]);

/** 写管线的持久变更（画像，ADR-0218；Routine / 部署管理的在各自能力的包里）。 */
const PERSISTENT_CHANGE = { approval: "persistent_change" } as const;

const CORE_FACTS = {
  layer: "core",
  networks: ["mainnet", "testnet"],
  exposure: "direct",
  cardKinds: [],
} as const satisfies Partial<ToolFacts>;

/** 网页类：只读但结果恒 untrusted、每次耗一次检索配额（SIGLA-1659）。 */
const WEB_FACTS: ToolFacts = {
  ...CORE_FACTS,
  effect: "read",
  concurrency: "parallel",
  sources: ["user", "routine"],
  taintSource: true,
  quota: "search",
};

/**
 * propose 类：持久变更，无人值守的 routine 来源 Run 不挂（PRD 65）。Routine 两个 tool 恒进确认卡；画像两个 tool 由 harness 判定
 * 当场写还是进确认卡（ADR-0242 §13），Routine 同样不挂、不写画像。
 */
const PROPOSE_FACTS: ToolFacts = {
  ...CORE_FACTS,
  effect: PERSISTENT_CHANGE,
  concurrency: "serial",
  sources: ["user"],
  taintSource: false,
};

/**
 * `tool_search`（SIGLA-1825，ADR-0294 §5）：只读、可重跑（加载幂等）；不占 tool 预算、单独每 Run 至多 KV `quota.toolSearchPerRun`
 * 次（缺省 5）。本 Run 可加载的延迟集非空才出现（注册表 `visibleTools`），exposure 恒 direct 只是不让它自己被延迟。
 * `desktop_command`：后台命令结束唤起的 Run 也能加载延迟的桌面 tool。
 */
const TOOL_SEARCH_FACTS: ToolFacts = {
  ...CORE_FACTS,
  effect: "read",
  concurrency: "parallel",
  sources: ["user", "routine", "desktop_command"],
  taintSource: false,
  budgetExempt: true,
};

/**
 * 降为 deferred 的核心层 tool（ADR-0294 §2 常驻集定额，SIGLA-2388 按行为 eval 定）：低频——画像退役。首次用到多一步 `tool_search`。
 * `propose_routine_update` 留常驻：eval 里它一延迟，「以后早报别提 meme」就被误存成画像（误触发零容忍）。`propose_connection_grant` 归 connectors 的
 * 包（生来延迟），组合根并回原位。
 */
const DEFERRED_CORE_TOOLS: ReadonlySet<string> = new Set(["retire_profile_entry"]);

function coreExposure(name: string, facts: ToolFacts): ToolFacts {
  return DEFERRED_CORE_TOOLS.has(name) ? { ...facts, exposure: "deferred" } : facts;
}

/**
 * `thread_search`（SIGLA-2020，ADR-0242 §12）：读所有者自己的线程，两种来源都挂。默认不带第三方文本；`includeUntrusted` 才把污染 Run
 * 的回复包装返回，故 `taintSource`（执行侧按实际返回给 Run 打污染）。每 Run 4 次，计入 tool 预算。
 */
const THREAD_SEARCH_FACTS: ToolFacts = {
  ...CORE_FACTS,
  effect: "read",
  concurrency: "parallel",
  sources: ["user", "routine"],
  taintSource: true,
};

/**
 * `show_setting`（SIGLA-1934，ADR-0234 决策 3）：只读、无副作用、不建审批，结果只是一张「打开设置」卡。Routine 的结果同样落线程，
 * 两种来源都挂。生来延迟：直出会把常驻集顶过定额（≈ 12.5k / 12.2k token），名字在 `tool_search` 名单里，模型按名加载。
 */
const SHOW_SETTING_FACTS: ToolFacts = {
  ...CORE_FACTS,
  exposure: "deferred",
  effect: "read",
  concurrency: "parallel",
  sources: ["user", "routine"],
  taintSource: false,
  cardKinds: ["core.settings"],
};

/**
 * 核心包自己的 propose 类 tool：画像两个。`propose_routine*` 归 routines、`propose_connection_grant` 归 connectors 的 tool 包（组合根并回原位）。
 */
const PROPOSE_CONTRACTS: Readonly<
  Record<ProfileToolName, Pick<ToolContract, "description" | "input">>
> = {
  save_profile_entry: {
    description: SAVE_PROFILE_ENTRY_DESCRIPTION,
    input: SaveProfileEntryInputSchema,
  },
  retire_profile_entry: {
    description: RETIRE_PROFILE_ENTRY_DESCRIPTION,
    input: RetireProfileEntryInputSchema,
  },
};

export const CORE_TOOL_PACK: BuiltinToolPack = {
  id: "core",
  layer: "core",
  tools: [
    ...WEB_TOOL_NAMES.map((name): ToolContract => ({
      name,
      ...WEB_TOOL_CONTRACTS[name],
      facts: WEB_FACTS,
    })),
    ...PROFILE_TOOL_NAMES.map((name): ToolContract => ({
      name,
      ...PROPOSE_CONTRACTS[name],
      facts: coreExposure(name, PROPOSE_FACTS),
    })),
    {
      name: THREAD_SEARCH_TOOL,
      description: THREAD_SEARCH_DESCRIPTION,
      input: ThreadSearchInputSchema,
      facts: THREAD_SEARCH_FACTS,
    },
    // 放在包尾：不动既有 tool 的定义序（prompt 前缀）。description 由注册表装配时内联分组名单。
    {
      name: TOOL_SEARCH_NAME,
      description: toolSearchDescription([]),
      input: ToolSearchInputSchema,
      facts: TOOL_SEARCH_FACTS,
    },
    {
      name: SHOW_SETTING_TOOL,
      description: SHOW_SETTING_DESCRIPTION,
      input: ShowSettingInputSchema,
      facts: SHOW_SETTING_FACTS,
    },
  ],
};
