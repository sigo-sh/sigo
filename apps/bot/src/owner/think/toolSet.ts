import type { RecoverableTool } from "agents/harness/think";
import { jsonSchema, zodSchema, type FlexibleSchema, type Tool, type ToolSet } from "ai";

import type { ApprovalRouter } from "@sigla/agent-harness";
import {
  approvalKindOf,
  STRATEGY_TOOL_NAMES,
  TOOL_SEARCH_NAME,
  WEB_TOOL_NAMES,
  type CapabilityGate,
  type ConnectorGrants,
  type StrategyToolName,
  type ToolEffect,
  type ToolRegistry,
} from "@sigla/agent-tooling";
import {
  SHOW_SETTING_TOOL,
  ShowSettingInputSchema,
  showSettingOutput,
  THREAD_SEARCH_TOOL,
} from "@sigla/bot/server";
import {
  CONNECTION_INPUT_FIELD,
  GMAIL_TOOL_NAMES,
  GOOGLE_CALENDAR_TOOL_NAMES,
  GOOGLE_DRIVE_TOOL_NAMES,
  isCustomMcpToolName,
  NOTION_TOOL_NAMES,
  TELEGRAM_TOOL_NAMES,
} from "@sigla/connectors/server";
import {
  COMPUTER_GATE,
  COMPUTER_TOOL_NAMES,
  DESKTOP_GATE,
  DESKTOP_TOOL_NAMES,
  type ComputerToolName,
  type DesktopToolName,
} from "@sigla/execution-target/server";
import { LIST_ROUTINES_TOOL, listRoutinesOutput } from "@sigla/routines/server";
import { READ_SKILL_TOOL } from "@sigla/skills/server";
import { HL_READ_TOOL_NAMES, type HlReadToolName } from "@sigla/trade-execution/server";

import { botConnectorGrants, botNeedsNoTraining } from "../botConnections";
import { botToolRegistry } from "../toolPacks";
import type { ToolExecutor } from "./deps";
import type { ApprovalCall, ApprovalExecutors } from "./executors/approvals";
import type { ComputerToolExecutor } from "./executors/computer";
import type { DesktopToolExecutor } from "./executors/desktop";
import type { ReadToolExecutors } from "./executors/reads";
import type { RunContext } from "./runContext";
import type { ThinkToolChain } from "./toolHooks";

/** 执行器们（按能力分文件）。 */
export interface ThinkExecutors {
  readonly reads: ReadToolExecutors;
  readonly computer: ComputerToolExecutor;
  readonly desktop: DesktopToolExecutor;
  readonly approvals: ApprovalExecutors;
}

/**
 * 按注册表装配 Think tool（ADR-0221）：契约来自各能力的 Tool 包，恢复策略由事实表推导——只读可安全重跑（驱逐恢复 `rerun`）；写 tool 只建
 * 审批（ADR-0218），驱逐打断的按 `report` 报给模型、不重跑。effect 为 `{ approval: K }` 的经审批路由交给持有方（ADR-0327 §6），其余查执行表。
 */
export class ThinkToolSet {
  private readonly ctx: RunContext;
  private readonly chain: ThinkToolChain;
  private readonly executors: ThinkExecutors;
  private readonly router: ApprovalRouter<ApprovalCall>;
  /**
   * 执行表（键 = tool 名，不建审批的那些）。用例在各能力 context（ADR-0221 §2、ADR-0327 §1），执行器只往 {@link RunContext} 的落盘元数据里写
   * 错误码 / 污染 / 检索计数。
   */
  private readonly table: Readonly<Record<string, ToolExecutor>>;

  constructor(ctx: RunContext, chain: ThinkToolChain, executors: ThinkExecutors) {
    this.ctx = ctx;
    this.chain = chain;
    this.executors = executors;
    this.router = executors.approvals.router();
    this.table = executorTable(ctx, executors);
    this.assertInSync();
  }

  /**
   * 装配期：登记的 tool 与执行入口一一对应（执行表或审批路由），审批种类都有持有方，不齐即 DO 构造失败（不等到模型调用）。自加 MCP 的执行器是
   * 动态的，对照按静态注册表。
   */
  private assertInSync(): void {
    const registry = botToolRegistry();
    const effectOf = (name: string) => registry.mustContract(name).facts.effect;
    this.router.assertCovers(
      new Set(registry.names.flatMap((name) => approvalKindOf(effectOf(name)) ?? [])),
    );
    const routed = (name: string) =>
      approvalKindOf(effectOf(name)) === "persistent_change"
        ? name in this.executors.approvals.persistentChanges
        : this.router.handlerFor(effectOf(name)) !== null;
    const missing = registry.names.filter((name) => !(name in this.table) && !routed(name));
    const unregistered = Object.keys(this.table).filter((name) => !registry.names.includes(name));
    if (missing.length > 0 || unregistered.length > 0) {
      throw new Error(
        `tool executors out of sync: missing [${missing.join(", ")}], unregistered [${unregistered.join(", ")}]`,
      );
    }
  }

  /** 这个 tool 的执行入口：建审批的走审批路由；自加 MCP（SIGLA-2405）的读走外部服务 connector 入口。 */
  private executorFor(name: string): ToolExecutor | undefined {
    const route = this.router.handlerFor(
      this.ctx.deps.toolRegistry().mustContract(name).facts.effect,
    );
    if (route !== null) return (input, call) => route({ name, input, ...call });
    return (
      this.table[name] ??
      (isCustomMcpToolName(name)
        ? (input, { session, toolCallId, abortSignal, messages }) =>
            this.executors.reads.executeServiceConnectorTool(
              session,
              name,
              input,
              toolCallId,
              abortSignal,
              messages ?? [],
            )
        : undefined)
    );
  }

  tools(session: string): ToolSet {
    const tools: ToolSet = {};
    // 全量登记（线程历史里可能有授予已下调的 tool 调用），哪些放给模型归 `activeTools`；`tool_search` 的名单按该 bot 的门收窄
    //（授予 off 的连接、没开的执行端连名字也不出现，ADR-0294 §4）。
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    const gates = {
      connectorGrants:
        bot === null
          ? {}
          : botConnectorGrants(db, bot.botId, {
              noTrainingModel: this.ctx.deps
                .modelAccess()
                .slotNoTraining("chat", botNeedsNoTraining(db, bot.botId)),
              closed: this.ctx.deps.closedConnectorsNow(),
            }),
      // 按 bot 定的门（`tool_search` 名单只看云电脑 / 桌面节点两道，注册表 `listingGates`）
      enabledGates: new Set<CapabilityGate>([
        ...(this.ctx.deps.computerAllowed() ? [COMPUTER_GATE] : []),
        ...(this.ctx.deps.desktopAllowed() ? [DESKTOP_GATE] : []),
      ]),
    };
    const registry = this.ctx.deps.toolRegistry();
    for (const name of registry.names) {
      const contract = registry.mustContract(name);
      const executor = this.executorFor(name);
      if (executor === undefined) throw new Error(`no executor for tool "${name}"`);
      const definition: Tool<unknown, unknown> & RecoverableTool = {
        description: registry.description(name, gates),
        inputSchema: withConnectionChoice(
          contract.inputJsonSchema === undefined
            ? modelInputSchema(contract.input, contract.facts.effect)
            : jsonSchema(contract.inputJsonSchema),
          contract.input,
          connectionAliasesOf(registry, name, gates.connectorGrants),
        ),
        // 输出钩子（截断、出处记录）在回给模型前跑；线程里落的也是钩子之后的（驱逐重跑同样经过这里）。
        execute: async (input, { toolCallId, abortSignal, messages }) =>
          this.chain.output(
            { toolName: name, toolCallId, session },
            await executor(input, {
              session,
              toolCallId,
              ...(abortSignal === undefined ? {} : { abortSignal }),
              messages,
            }),
          ),
        recovery: registry.recovery(name),
      };
      tools[name] = definition;
    }
    return tools;
  }
}

/**
 * 不建审批的 tool 的执行表：
 * - hl：`hl__*` 读 tool（SIGLA-1821）经 `HlReadService`，读网络 = 该 bot 的委托 / 部署网络，失败作为 `{ error, message }` 结果回给模型、
 *   输出含 untrusted 包装即给 Run 打污染；
 * - 网页类（SIGLA-1659）检索 / 抓取都经供应商，结果恒 untrusted，失败（白名单 / 配额 / 供应商）作为结构化输出返回、不抛错；
 * - 策略脚本（SIGLA-1876）经 `StrategyToolService` 调 strategy Worker；云电脑 / 桌面节点经各自的执行端；外部服务 connector 的读。
 */
function executorTable(ctx: RunContext, executors: ThinkExecutors): Record<string, ToolExecutor> {
  const { reads, computer, desktop } = executors;
  const each = (
    names: readonly string[],
    executor: (name: string) => ToolExecutor,
  ): Record<string, ToolExecutor> =>
    Object.fromEntries(names.map((name) => [name, executor(name)]));
  return {
    ...each(
      HL_READ_TOOL_NAMES,
      (name) =>
        (input, { session, toolCallId }) =>
          reads.executeHlReadTool(session, name as HlReadToolName, input, toolCallId),
    ),
    ...each(
      WEB_TOOL_NAMES,
      (name) =>
        (input, { session, toolCallId }) =>
          reads.executeWebTool(session, name as (typeof WEB_TOOL_NAMES)[number], input, toolCallId),
    ),
    ...each(
      STRATEGY_TOOL_NAMES,
      (name) =>
        (input, { session, toolCallId }) =>
          reads.executeStrategyTool(session, name as StrategyToolName, input, toolCallId),
    ),
    ...each(
      COMPUTER_TOOL_NAMES,
      (name) =>
        (input, { session, toolCallId, abortSignal }) =>
          computer.executeComputerTool(
            session,
            name as ComputerToolName,
            input,
            toolCallId,
            abortSignal,
          ),
    ),
    ...each(
      DESKTOP_TOOL_NAMES,
      (name) =>
        (input, { session, toolCallId, abortSignal }) =>
          desktop.executeDesktopTool(
            session,
            name as DesktopToolName,
            input,
            toolCallId,
            abortSignal,
          ),
    ),
    ...each(
      [
        ...Object.values(GOOGLE_CALENDAR_TOOL_NAMES),
        ...Object.values(GOOGLE_DRIVE_TOOL_NAMES),
        ...Object.values(NOTION_TOOL_NAMES),
        ...Object.values(TELEGRAM_TOOL_NAMES),
        ...Object.values(GMAIL_TOOL_NAMES),
      ].filter(
        (name) => approvalKindOf(botToolRegistry().mustContract(name).facts.effect) === null,
      ),
      (name) =>
        (input, { session, toolCallId, abortSignal, messages }) =>
          reads.executeServiceConnectorTool(
            session,
            name,
            input,
            toolCallId,
            abortSignal,
            messages ?? [],
          ),
    ),
    [TOOL_SEARCH_NAME]: (input, { session, toolCallId }) =>
      reads.executeToolSearch(session, input, toolCallId),
    [READ_SKILL_TOOL]: (input, { session, toolCallId }) =>
      Promise.resolve(reads.executeReadSkill(session, input, toolCallId)),
    [THREAD_SEARCH_TOOL]: (input, { session, toolCallId }) =>
      reads.executeThreadSearch(session, input, toolCallId),
    [LIST_ROUTINES_TOOL]: (_input, { session }) => {
      const db = ctx.deps.db();
      const bot = ctx.botOf(session);
      return Promise.resolve(
        listRoutinesOutput(db.routines.listByBot(bot.botId), (routineId) =>
          db.webhooks.view(routineId),
        ),
      );
    },
    // 只读、无副作用（SIGLA-1934）：结果只是一张「打开设置」卡，路由归壳。
    [SHOW_SETTING_TOOL]: (input) =>
      Promise.resolve(showSettingOutput(ShowSettingInputSchema.parse(input))),
  };
}

/**
 * 交给 AI SDK 的入参 schema。venue 写 tool（SIGLA-1835 staging 验收实踩）：只给 JSON Schema 描述、**不在 SDK 侧校验**——SDK 判
 * 入参不合法时 execute 根本不跑，错误又被 Think 的 UI 流掩成「An error occurred.」，模型永远不知道错在哪（如市价单多带 `tif`），
 * 只会原样重试。写管线入口本就用同一份 zod 契约 `safeParse`，回可读的 `invalid_input` + 原因，模型能自己改正。
 */
function modelInputSchema(input: unknown, effect: ToolEffect): FlexibleSchema<unknown> {
  if (approvalKindOf(effect) !== "venue_write") return input as FlexibleSchema<unknown>;
  return jsonSchema(zodSchema(input as Parameters<typeof zodSchema>[0]).jsonSchema);
}

/**
 * 多连接时这个 tool 的 `connection` 枚举（ADR-0288 §5 / ADR-0289 §9）：外部服务 connector 的 tool、该 bot 在这个 connector 上授予了
 * 两个以上连接才有；一个连接时不注入（入参不变，prompt cache 不受影响）。
 */
function connectionAliasesOf(
  registry: ToolRegistry,
  name: string,
  grants: ConnectorGrants,
): readonly string[] | null {
  const registration = registry.registration(name);
  if (
    registration === undefined ||
    !("kind" in registration) ||
    (registration.kind !== "service" && registration.kind !== "mcp")
  ) {
    return null;
  }
  // 写 tool 的 `connection` 枚举只列授予到 write 的连接（ADR-0290 §3）
  const access = grants[registration.id];
  const aliases =
    approvalKindOf(registry.mustContract(name).facts.effect) === "external_write"
      ? (access?.writeAliases ?? [])
      : (access?.aliases ?? []);
  return aliases.length > 1 ? aliases : null;
}

/**
 * 给入参 schema 加必填的 `connection`（别名枚举，无默认）。只改交给模型的 JSON Schema、不在 SDK 侧校验：选连接与别名对不对由执行入口
 * 判（`chooseConnection`，回可读的 `invalid_input`），connector 用例拿到的入参已剥掉它。
 */
function withConnectionChoice(
  schema: FlexibleSchema<unknown>,
  input: unknown,
  aliases: readonly string[] | null,
): FlexibleSchema<unknown> {
  if (aliases === null) return schema;
  const base = zodSchema(input as Parameters<typeof zodSchema>[0]).jsonSchema as {
    readonly properties?: Readonly<Record<string, unknown>>;
    readonly required?: readonly string[];
  };
  return jsonSchema({
    ...base,
    properties: {
      [CONNECTION_INPUT_FIELD]: {
        type: "string",
        enum: [...aliases],
        description: "Which connected account to use (its alias).",
      },
      ...base.properties,
    },
    required: [CONNECTION_INPUT_FIELD, ...(base.required ?? [])],
  });
}
