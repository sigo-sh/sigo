import {
  registerCardKinds,
  STRATEGY_DEPLOYMENT_TOOL_NAMES,
  STRATEGY_TOOL_NAMES,
  type BuiltinToolPack,
  type ToolContract,
  type ToolFacts,
} from "@sigla/agent-tooling";

import { STRATEGY_DEPLOYMENT_TOOL_CONTRACTS, STRATEGY_TOOL_CONTRACTS } from "./strategyTools";

// strategy 的 tool 包（SIG-145，ADR-0327 §1「策略 tool」）：五个策略脚本 tool + 七个部署管理 tool。事实表照搬自核心包（行为零变化）：
// 层仍是 `core`（给模型的 `tool_search` 分组名单按注册单位分组，组合根把本包的 tool 并进核心那一组的原位置，见 `apps/bot` 的
// `toolPacks.ts`）。

/**
 * 策略 tool 的卡（SIGLA-1876 / SIGLA-1880）：`run_backtest` 的回测卡；部署管理 tool 的确认卡（快照存在审批的 `preview` 里，渲染走
 * 审批读模型，不经 `threadCardsOf`）。
 */
export const STRATEGY_CARD_KINDS = registerCardKinds("strategy", [
  "strategy.backtest",
  "strategy.deployment",
]);

const PERSISTENT_CHANGE = { approval: "persistent_change" } as const;

const STRATEGY_BASE_FACTS = {
  layer: "core",
  networks: ["mainnet", "testnet"],
  exposure: "direct",
  cardKinds: [],
} as const satisfies Partial<ToolFacts>;

/** 策略脚本只读（SIGLA-1876）：所有者自己的数据（不打污染），两种来源都挂（Routine 可自动跑，spec §8）。 */
const STRATEGY_READ_FACTS: ToolFacts = {
  ...STRATEGY_BASE_FACTS,
  effect: "read",
  concurrency: "parallel",
  sources: ["user", "routine"],
  taintSource: false,
};

/**
 * 存版本、跑回测：**借用 read**——只写不可变产物，见 ADR-0231 §1。三条判据同时成立才能借：写出的东西创建后不可修改（新版本
 * 不覆盖旧版本、回测记录不改）；它不让任何东西开始运行或改变运行；用户随时可以无视它。效果 = 不建审批（AI 迭代不被确认卡
 * 打断，用户故事 26）+ 显式 `report`（驱逐后不重跑：不重复存版本、不重复扣回测配额）。记录在 strategy 所有者 DO 的版本表与
 * 回测表，不进 Bot 的审批表。Bot 将来按 `read` 做别的事（kill switch 放行、缓存只读结果…）时改用专用 effect。
 * strategy DO 按所有者排队执行，故 serial。
 */
const STRATEGY_ARTIFACT_FACTS: ToolFacts = {
  ...STRATEGY_READ_FACTS,
  recovery: "report",
  concurrency: "serial",
};

/**
 * 降为 deferred 的 tool（ADR-0294 §2 常驻集定额，SIGLA-2388 按行为 eval 定）：低频——读单个策略、策略存版本 / 回测 / 部署
 * 生命周期（写脚本本就要先加载 `get_strategy_guide`）。首次用到多一步 `tool_search`。
 */
const DEFERRED_STRATEGY_TOOLS: ReadonlySet<string> = new Set([
  "get_strategy",
  "save_strategy_version",
  "run_backtest",
  "list_custom_observations",
  "get_custom_observation",
  "save_custom_observation",
  ...STRATEGY_DEPLOYMENT_TOOL_NAMES,
]);

function strategyExposure(name: string, facts: ToolFacts): ToolFacts {
  return DEFERRED_STRATEGY_TOOLS.has(name) ? { ...facts, exposure: "deferred" } : facts;
}

const STRATEGY_FACTS: Readonly<Record<(typeof STRATEGY_TOOL_NAMES)[number], ToolFacts>> = {
  // 指南几千 token、只在写脚本时要：延迟加载（经 `tool_search` 找回）。
  get_strategy_guide: { ...STRATEGY_READ_FACTS, exposure: "deferred" },
  list_strategies: STRATEGY_READ_FACTS,
  get_strategy: STRATEGY_READ_FACTS,
  save_strategy_version: STRATEGY_ARTIFACT_FACTS,
  run_backtest: { ...STRATEGY_ARTIFACT_FACTS, cardKinds: ["strategy.backtest"] },
  // 观察点库（SIG-202）：库条目按修订只追加、不让任何东西开始或改变运行（版本钉副本），同存版本借用 read
  list_custom_observations: STRATEGY_READ_FACTS,
  get_custom_observation: STRATEGY_READ_FACTS,
  save_custom_observation: STRATEGY_ARTIFACT_FACTS,
};

/**
 * 部署管理（模拟 SIGLA-1880，ADR-0231 §1；实盘 SIGLA-2056）：启动 / 暂停 / 停止 / 换版本改变正在运行的东西 ⇒
 * `persistent_change`，调用即建确认卡、批准后才执行，驱逐打断的按缺省 `report` 报告、不重跑。Routine 来源同样挂（spec §8：
 * 部署变更一律进确认卡，不自动执行），开实盘除外。
 * strategy DO 按所有者排队执行，故 serial。
 */
const STRATEGY_DEPLOYMENT_FACTS: ToolFacts = {
  ...STRATEGY_BASE_FACTS,
  effect: PERSISTENT_CHANGE,
  concurrency: "serial",
  sources: ["user", "routine"],
  taintSource: false,
  cardKinds: ["strategy.deployment"],
};

/** 开实盘（SIGLA-2056，spec §11.7）：Routine 不能开实盘，只有用户对话能提出；批准只认手机（审批服务按动作把关）。 */
const STRATEGY_LIVE_START_FACTS: ToolFacts = { ...STRATEGY_DEPLOYMENT_FACTS, sources: ["user"] };

/** strategy 发布的 tool 包；契约顺序 = 核心包里原有顺序（五个策略脚本 tool 在前，七个部署管理 tool 在后）。 */
export const STRATEGY_TOOL_PACK: BuiltinToolPack = {
  id: "strategy",
  layer: "core",
  tools: [
    ...STRATEGY_TOOL_NAMES.map((name): ToolContract => ({
      name,
      ...STRATEGY_TOOL_CONTRACTS[name],
      facts: strategyExposure(name, STRATEGY_FACTS[name]),
    })),
    ...STRATEGY_DEPLOYMENT_TOOL_NAMES.map((name): ToolContract => ({
      name,
      ...STRATEGY_DEPLOYMENT_TOOL_CONTRACTS[name],
      facts: strategyExposure(
        name,
        name === "start_live_deployment" ? STRATEGY_LIVE_START_FACTS : STRATEGY_DEPLOYMENT_FACTS,
      ),
    })),
  ],
};
