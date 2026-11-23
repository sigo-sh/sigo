import type { ModelMessage } from "ai";

import { ApprovalRouter } from "@sigla/agent-harness";
import {
  STRATEGY_DEPLOYMENT_TOOL_NAMES,
  taintsContext,
  type StrategyDeploymentToolName,
} from "@sigla/agent-tooling";
import {
  awaitingApprovalOutput,
  RETIRE_PROFILE_ENTRY_TOOL,
  SAVE_PROFILE_ENTRY_TOOL,
  type ApprovalService,
  type ProfileToolName,
} from "@sigla/bot/server";
import {
  connectionGrantIntentErrorMessage,
  PROPOSE_CONNECTION_GRANT_TOOL,
  ProposeConnectionGrantInputSchema,
  TAINTED_WIDENING_MESSAGE,
} from "@sigla/connectors/server";
import {
  proposeRoutineInputError,
  ProposeRoutineInputSchema,
  ProposeRoutineUpdateInputSchema,
  routineUpdateIntentOf,
} from "@sigla/routines/server";
import { SAVE_SKILL_TOOL } from "@sigla/skills/server";
import { strategyToolError } from "@sigla/strategy/server";

import { proposalWidensPermission } from "../../write/permissionWidening";
import type { HlVenueWriteToolName } from "../deps";
import type { RunContext } from "../runContext";
import { ProposalWriteExecutors } from "./proposalWrites";

/** 建 `persistent_change` 审批的 propose 类 tool：核心的画像两个 + routines 的 Routine 两个 + connectors 的连接授予。 */
type ProposeToolName =
  | ProfileToolName
  | "propose_routine"
  | "propose_routine_update"
  | typeof PROPOSE_CONNECTION_GRANT_TOOL;

/** 审批路由交来的一次调用：执行入口知道的全部（Think 的 tool 执行选项）+ tool 名与入参。 */
export interface ApprovalCall {
  readonly name: string;
  readonly input: unknown;
  readonly session: string;
  readonly toolCallId: string;
  readonly abortSignal?: AbortSignal;
  readonly messages?: readonly ModelMessage[];
}

/**
 * 建审批类 tool 的执行器（ADR-0218 写管线：tool 只构造意图，审批后才执行）：propose 类、画像 / skill 自写、venue 写意图、对外写、策略部署。
 * 意图不合契约 / 越权调用时模型只看到错误码 + 一句说明，错误码记进放行登记。
 */
export class ApprovalExecutors {
  private readonly ctx: RunContext;
  /** propose 类的意图解析与画像 / skill 自写（拆出去控单文件体量）。 */
  private readonly writes: ProposalWriteExecutors;

  constructor(ctx: RunContext) {
    this.ctx = ctx;
    this.writes = new ProposalWriteExecutors(ctx);
  }

  /**
   * 审批路由（ADR-0327 §6：按 effect 路由审批）：effect 为 `{ approval: K }` 的 tool 交给持有种类 K 的执行器——`venue_write` 经交易执行环境、
   * `external_write` 经 connectors、`persistent_change` 按动作分给 Routine / 连接授予 / 画像 / skill / 策略部署。
   */
  router(): ApprovalRouter<ApprovalCall> {
    return new ApprovalRouter<ApprovalCall>({
      venue_write: (call) =>
        this.executeHlWrite(
          call.session,
          call.name as HlVenueWriteToolName,
          call.input,
          call.toolCallId,
        ),
      external_write: (call) => this.externalWrite(call),
      persistent_change: (call) => {
        const handler = this.persistentChanges[call.name];
        if (handler === undefined)
          throw new Error(`no persistent_change holder for "${call.name}"`);
        return handler(call);
      },
    });
  }

  /** bot 自写 skill 的建卡 / 当场写（ADR-0307 §8）：实现在 {@link ProposalWriteExecutors}。 */
  requestSkillWrite(session: string, input: unknown, toolCallId: string): Promise<unknown> {
    return this.writes.requestSkillWrite(session, input, toolCallId);
  }

  /** `persistent_change` 的持有方（按动作）：装配期据此断言注册表里每个这类 tool 都有人接。 */
  readonly persistentChanges: Readonly<Record<string, (call: ApprovalCall) => Promise<unknown>>> = {
    propose_routine: (call) =>
      this.requestApproval(call.session, "propose_routine", call.input, call.toolCallId),
    propose_routine_update: (call) =>
      this.requestApproval(call.session, "propose_routine_update", call.input, call.toolCallId),
    [PROPOSE_CONNECTION_GRANT_TOOL]: (call) =>
      this.requestApproval(
        call.session,
        PROPOSE_CONNECTION_GRANT_TOOL,
        call.input,
        call.toolCallId,
      ),
    [SAVE_PROFILE_ENTRY_TOOL]: (call) =>
      this.writes.requestProfileWrite(
        call.session,
        SAVE_PROFILE_ENTRY_TOOL,
        call.input,
        call.toolCallId,
      ),
    [RETIRE_PROFILE_ENTRY_TOOL]: (call) =>
      this.writes.requestProfileWrite(
        call.session,
        RETIRE_PROFILE_ENTRY_TOOL,
        call.input,
        call.toolCallId,
      ),
    [SAVE_SKILL_TOOL]: (call) =>
      this.writes.requestSkillWrite(call.session, call.input, call.toolCallId),
    ...Object.fromEntries(
      STRATEGY_DEPLOYMENT_TOOL_NAMES.map((name) => [
        name,
        (call: ApprovalCall) =>
          this.requestStrategyDeploymentApproval(call.session, name, call.input, call.toolCallId),
      ]),
    ),
  };

  /**
   * 外部服务 connector 的对外写 tool（SIGLA-2394，ADR-0290 §5）与自加 MCP 的写：建 `external_write` 确认卡（确认卡据此列污染来源）；自有写
   * `auto_own` 过了闸第 4 条的当场执行（SIGLA-2395）。
   */
  async externalWrite(call: ApprovalCall): Promise<unknown> {
    const { session, name, input, toolCallId, abortSignal } = call;
    const messages = call.messages ?? [];
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const run = runId === null ? null : db.runs.get(runId);
    const written = await this.ctx.deps.externalWriteTool({
      botId: bot.botId,
      name,
      input,
      runId: run?.runId ?? null,
      source: run?.source ?? "user",
      toolCallId,
      taintSources: await this.ctx.contextTaintSources(bot, run),
      skillsInContext: await this.ctx.contextSkillsInContext(bot, run),
      // 端点来源位落在 Run 上（beforeTurn 已落盘）；找不到 Run 按端点来源算（fail-closed）
      presetModel: !(run?.customContext ?? true),
      provenance: this.ctx.provenanceOf(run?.runId ?? null, messages),
      ...(abortSignal === undefined ? {} : { signal: abortSignal }),
    });
    this.ctx.venueCalls.set(toolCallId, { errorCode: written.errorCode, taintSources: [] });
    return written.output;
  }

  /**
   * 模拟部署管理（SIGLA-1880，ADR-0231 §1）：先经 strategy 读启动检查 / 部署快照（不写任何东西）——不能做的（找不到 / 已停止 /
   * 配额满…）作为结构化失败回给模型、不建卡；能做的建 `persistent_change` 审批（快照存 `preview`，`strategy.deployment` 确认卡按它
   * 渲染），立即回 `awaiting_approval`。批准后的执行在 `BotOwner` 装配的执行表里，不经模型轮次。Routine 来源同样只建卡、不自动
   * 执行（spec §8），另推一条通知把人叫回来；所有者身份同 `executeStrategyTool`。
   */
  async requestStrategyDeploymentApproval(
    session: string,
    name: StrategyDeploymentToolName,
    input: unknown,
    toolCallId: string,
  ): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const run = runId === null ? null : db.runs.get(runId);
    // Routine 不挂的（开实盘，SIGLA-2056）：本就看不到，模型臆造调用照样拒，不读 strategy、不建卡
    if (
      run?.source === "routine" &&
      !this.ctx.deps.toolRegistry().mustContract(name).facts.sources.includes("routine")
    ) {
      const inFlight = this.ctx.gate.inFlight(toolCallId);
      if (inFlight !== undefined) inFlight.notes.errorCode = "not_allowed";
      throw new Error(`not_allowed: routines cannot call ${name}`);
    }
    // 后台命令唤起的 Run 看不到部署管理 tool：臆造调用同样拒（SIGLA-2256）。
    if (run?.source === "desktop_command")
      throw new Error(`not_allowed: ${name} is not available to this run`);
    const taintSources = await this.ctx.contextTaintSources(bot, run);
    // 污染 Run 不能提开实盘（ADR-0292 §7，SIGLA-2380 review 第 5 条）：直接拒、不读 strategy、不出卡，记一条闸审计（不含意图内容）
    if (taintsContext(taintSources) && proposalWidensPermission(name, input)) {
      db.audit.append({
        botId: bot.botId,
        approvalId: null,
        stage: "gated",
        detail: { action: name, decision: "deny", reasonCodes: ["tainted_context"] },
      });
      this.ctx.venueCalls.set(toolCallId, { errorCode: "tainted_context", taintSources });
      return strategyToolError("tainted_context");
    }
    const prepared = await this.ctx.deps
      .strategyTools()
      .prepareDeploymentChange(name, input, { ownerId: this.ctx.deps.ownerId() });
    if (!prepared.ok) {
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: prepared.outcome.errorCode,
        taintSources: [],
      });
      return prepared.outcome.output;
    }
    // 开实盘的审批归交易执行环境（`live_deployment`，只在手机上批，SIG-90）：建在那边，bot 存投影；客户端按 `authority` 直连执行环境答
    if (name === "start_live_deployment" && prepared.live !== undefined) {
      const proposed = await this.ctx.deps.proposeLiveStart({
        botId: bot.botId,
        intent: prepared.intent,
        card: prepared.card,
        live: prepared.live,
        sourceRunId: run?.runId ?? null,
        sourceToolCallId: toolCallId,
        taintSources,
        skillsInContext: await this.ctx.contextSkillsInContext(bot, run),
      });
      if (proposed === null) {
        this.ctx.venueCalls.set(toolCallId, {
          errorCode: "strategy_unavailable",
          taintSources: [],
        });
        return strategyToolError("strategy_unavailable");
      }
      return {
        ...awaitingApprovalOutput(proposed.approval, proposed.duplicate),
        authority: "execution",
      };
    }
    const requested = await this.ctx.deps.approvals().request({
      botId: bot.botId,
      kind: "persistent_change",
      action: name,
      intent: prepared.intent,
      preview: prepared.card,
      source: run?.source ?? "user",
      sourceRunId: run?.runId ?? null,
      sourceToolCallId: toolCallId,
      taintSources,
      skillsInContext: await this.ctx.contextSkillsInContext(bot, run),
    });
    // 同一意图复用了已有的卡：那张卡建时已推过，不重复推。
    if (run?.source === "routine" && !requested.duplicate) {
      await this.ctx.deps.routineDeploymentApproval(requested.approval);
    }
    return awaitingApprovalOutput(requested.approval, requested.duplicate);
  }

  /**
   * propose 类执行：按契约规范化意图、建审批（同意图复用、同一次调用不重复建），立即回 `awaiting_approval`。意图不合契约 /
   * 来自 routine 来源的 Run（本就不挂，模型臆造调用的防线）时模型只看到错误码 + 一句说明，错误码记进在跑登记。
   */
  async requestApproval(
    session: string,
    action: ProposeToolName,
    input: unknown,
    toolCallId: string,
  ): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const run = runId === null ? null : db.runs.get(runId);
    const fail = (
      code: "invalid_input" | "not_allowed" | "internal" | "tainted_context",
      message: string,
      cause?: unknown,
    ): Error => {
      const inFlight = this.ctx.gate.inFlight(toolCallId);
      if (inFlight !== undefined) inFlight.notes.errorCode = code;
      return new Error(`${code}: ${message}`, { cause });
    };
    if (run?.source === "routine") throw fail("not_allowed", "routines cannot propose changes");
    const parsed = this.ctx.deps.toolRegistry().mustContract(action).input.safeParse(input);
    if (!parsed.success) {
      throw fail("invalid_input", "the proposal does not match the tool's input schema");
    }
    let intent: unknown = parsed.data;
    if (action === "propose_routine") {
      // 提案里点名的电脑（SIGLA-2264）：按名字解析成本所有者的那台；对不上当场让模型问清楚，不进确认卡。
      const input = ProposeRoutineInputSchema.parse(parsed.data);
      // webhook Routine 不能绑电脑（ADR-0305 §9）：当场让模型改，不出卡
      const conflict = proposeRoutineInputError(input);
      if (conflict !== null) throw fail("invalid_input", conflict);
      intent = { ...input };
      if (input.computer !== undefined) {
        const name = input.computer.toLowerCase();
        const node = this.ctx.deps
          .desktopNodes()
          .find((candidate) => candidate.enabled && candidate.name.toLowerCase() === name);
        if (node === undefined) {
          throw fail(
            "invalid_input",
            `no computer of the user is named "${input.computer}"; ask which computer to use, or propose it without one`,
          );
        }
        intent = {
          ...input,
          desktopNodeId: node.nodeId,
          desktopNodeName: node.name,
          desktopNodeTrusted: node.trusted,
        };
      }
    }
    if (action === "propose_routine_update") {
      // 改 Routine（SIGLA-2018）：确认卡要展示改前改后全文——「改前」此刻从库里读进意图快照，不信模型复述
      const input = ProposeRoutineUpdateInputSchema.parse(parsed.data);
      const routine = db.routines.get(input.routineId);
      if (routine === null || routine.botId !== bot.botId) {
        throw fail("invalid_input", "no routine of this bot has this id; call list_routines");
      }
      // 改成 webhook 要清掉的自动下单 / 绑定的电脑一并拍进快照（ADR-0305 §10），卡上逐条写明
      const update = routineUpdateIntentOf(
        { ...routine, autoTrade: await this.ctx.deps.routineAutoTrade(routine.routineId) },
        input,
        (nodeId) =>
          this.ctx.deps.desktopNodes().find((node) => node.nodeId === nodeId)?.name ?? null,
      );
      if (update === null) {
        throw fail("invalid_input", "the proposal is the same as the routine's current version");
      }
      intent = update;
    }
    if (action === PROPOSE_CONNECTION_GRANT_TOOL) {
      // 升连接授予（SIGLA-2396）：连接快照与改前授予此刻从库里读进意图，不信模型复述
      const input = ProposeConnectionGrantInputSchema.parse(parsed.data);
      const grants = new Map(
        db.connections.grantsForBot(bot.botId).map((grant) => [grant.connectionId, grant]),
      );
      const grant = this.writes.connectionGrantIntent(input, grants);
      if (typeof grant === "string") {
        throw fail("invalid_input", connectionGrantIntentErrorMessage(grant));
      }
      intent = grant;
    }
    const taintSources = await this.ctx.contextTaintSources(bot, run);
    // 污染 Run 不能放宽任何权限（ADR-0292 §7）：直接拒、不出卡，记一条闸审计（不含意图内容）
    if (taintsContext(taintSources) && proposalWidensPermission(action, intent)) {
      db.audit.append({
        botId: bot.botId,
        approvalId: null,
        stage: "gated",
        detail: { action, decision: "deny", reasonCodes: ["tainted_context"] },
      });
      throw fail("tainted_context", TAINTED_WIDENING_MESSAGE);
    }
    let requested: Awaited<ReturnType<ApprovalService["request"]>>;
    try {
      requested = await this.ctx.deps.approvals().request({
        botId: bot.botId,
        kind: "persistent_change",
        action,
        intent,
        sourceRunId: run?.runId ?? null,
        sourceToolCallId: toolCallId,
        taintSources,
        skillsInContext: await this.ctx.contextSkillsInContext(bot, run),
      });
    } catch (error) {
      throw fail("internal", "the proposal could not be recorded", error);
    }
    return awaitingApprovalOutput(requested.approval, requested.duplicate);
  }

  /**
   * venue 写 tool（SIGLA-1832 `hl__place_order`，SIGLA-1836 `hl__close_position` / `hl__cancel_orders`，SIGLA-1837
   * `hl__modify_order` / `hl__set_position_tpsl`，SIGLA-1838 `hl__place_twap` / `hl__adjust_isolated_margin` / `hl__set_leverage`，SIGLA-2209
   * `hl__place_orders`）：交给写服务构造意图、
   * 报价 / 快照、过闸、建 `venue_write` 审批（或闸内当场执行）；被拒（入参 / 无委托 / 行情读不到 / 闸 deny）作为
   * `{ error, message }` 结果回给模型，错误码记进在跑登记。
   */
  async executeHlWrite(
    session: string,
    name: HlVenueWriteToolName,
    input: unknown,
    toolCallId: string,
  ): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const owner = db.owner.get();
    if (owner === null) throw new Error("owner row missing");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const run = runId === null ? null : db.runs.get(runId);
    // 后台命令唤起的 Run 看不到写 tool（事实表 `sources` 不含它）；模型臆造的调用照样拒（ADR-0277 §6：桌面输出恒需人审）。
    if (run?.source === "desktop_command")
      throw new Error(`not_allowed: ${name} is not available to this run`);
    // 同一轮并行的 tool 调用还没落 `run_tool_calls`（afterToolCall 才写）：来源标注要一并看它们，
    // 否则「先 computer__exec 再下单」的并行调用会漏掉云电脑来源（SIGLA-2208）。
    const inFlightTools =
      run === null
        ? []
        : [...this.ctx.gate.inFlightCalls()]
            .filter((call) => call.runId === run.runId)
            .map((call) => call.tool);
    const outcome = await this.ctx.deps.venueWrite(name, input, {
      botId: bot.botId,
      account: owner.masterAddress,
      runId: run?.runId ?? null,
      source: run?.source === "routine" ? "routine" : "user",
      toolCallId,
      taintSources: await this.ctx.contextTaintSources(bot, run),
      skillsInContext: await this.ctx.contextSkillsInContext(bot, run),
      // 端点来源读 Run 的持久位（beforeTurn 已落盘）；找不到 Run 时按端点来源算（fail-closed，`modelOrigin` 同样拿不到）
      customEndpointContext: run?.customContext ?? true,
      inFlightTools,
    });
    this.ctx.venueCalls.set(toolCallId, {
      errorCode:
        outcome.status === "denied" || outcome.status === "not_sent" ? outcome.output.error : null,
      taintSources: [],
    });
    return outcome.output;
  }
}
