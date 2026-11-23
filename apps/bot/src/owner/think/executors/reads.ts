import type { ModelMessage } from "ai";

import { runToolSearch } from "@sigla/agent-harness";
import type { RunSource, StrategyToolName, WEB_TOOL_NAMES } from "@sigla/agent-tooling";
import { FetchAllowlist, webToolError, type Bot } from "@sigla/bot/server";
import { isCustomMcpToolName } from "@sigla/connectors/server";
import type { Address } from "@sigla/shared-kernel/server";
import { strategyCallerOf } from "@sigla/strategy/server";
import {
  createHyperliquidReaders,
  HlReadService,
  type HlReadToolName,
} from "@sigla/trade-execution/server";

import { createBotInfoClient } from "../../../platform/hlInfo";
import { botConnectorGrants, botNeedsNoTraining } from "../../botConnections";
import { runThreadSearch } from "../../threadSearch";
import { isRoutineInput } from "../projection";
import type { RunContext } from "../runContext";

/**
 * 读类 tool 的执行器（ADR-0221 §2）：网页检索 / 抓取、HL 读、策略脚本、`tool_search`、线程回读、`read_skill`、外部服务 connector 读。
 * 失败作为结构化结果回给模型；错误码、污染来源、检索计数写进 {@link RunContext} 的落盘元数据，由落盘钩子落 `run_tool_calls`。
 */
export class ReadToolExecutors {
  private readonly ctx: RunContext;

  constructor(ctx: RunContext) {
    this.ctx = ctx;
  }

  async executeWebTool(
    session: string,
    name: (typeof WEB_TOOL_NAMES)[number],
    input: unknown,
    toolCallId: string,
  ): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    // 两拍之间所有者停用 / 平台暂停（或驱逐重跑）：不调供应商、不耗配额。
    if (!(await this.ctx.deps.searchAllowed())) {
      this.ctx.webCalls.set(toolCallId, {
        errorCode: "search_unavailable",
        searched: false,
        untrusted: false,
        sourceUrls: [],
      });
      return webToolError("search_unavailable");
    }
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const outcome = await this.ctx.deps.webResearch().run(name, input, {
      fetchAllowlist: async () =>
        FetchAllowlist.of({
          searchResultUrls:
            runId === null
              ? []
              : db.runs
                  .listToolCalls(runId)
                  .filter((call) => call.tool === "web_search")
                  .flatMap((call) => call.sourceUrls ?? []),
          userMessages: await this.ownUserMessages(bot),
        }),
      consumeSearchQuota: async () => {
        const limit = await this.ctx.deps.searchPerDay();
        return db.quota.incrementIfBelow(utcDay(new Date()), "search", limit);
      },
    });
    this.ctx.webCalls.set(toolCallId, {
      errorCode: outcome.errorCode,
      searched: outcome.searched,
      untrusted: outcome.errorCode === null,
      sourceUrls: outcome.sourceUrls,
    });
    return outcome.output;
  }

  /**
   * 线程里用户本人发的消息文字。routine 的输入消息 role 也是 user，但不是本人发言，排除：提交时打在消息 metadata 上
   * （`ROUTINE_INPUT_METADATA`，随线程常在）；metadata 之前的存量按 runs 表兜底。
   */
  async ownUserMessages(bot: Bot): Promise<string[]> {
    const routineInputs = this.ctx.deps.db().runs.listRoutineInputMessageIds(bot.botId);
    const messages = await this.ctx.hotMessages(bot);
    return messages
      .filter(
        (message) =>
          message.role === "user" &&
          !routineInputs.has(message.id) &&
          !isRoutineInput(message.metadata),
      )
      .map((message) =>
        message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(""),
      );
  }

  /**
   * 策略脚本 tool（SIGLA-1876）：所有者身份由 Bot 给（DO 名 = users 的 user_id，会话在入口已验过，ADR-0231 §2）；发起的 Bot 与
   * 对话一并给，存版本时记进出处（SIGLA-2188）。结构化失败的错误码记进落盘元数据；结果是所有者自己的数据，不打污染。
   */
  async executeStrategyTool(
    session: string,
    name: StrategyToolName,
    input: unknown,
    toolCallId: string,
  ): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const source = (runId === null ? null : db.runs.get(runId))?.source ?? "user";
    // 出处（SIGLA-2188）：存版本时带上这个 Bot 与对话，Routine 只带 Bot
    const outcome = await this.ctx.deps.strategyTools().run(name, input, {
      ownerId: this.ctx.deps.ownerId(),
      bot: strategyCallerOf(bot, source),
    });
    this.ctx.venueCalls.set(toolCallId, { errorCode: outcome.errorCode, taintSources: [] });
    return outcome.output;
  }

  /**
   * `tool_search`（SIGLA-1825，ADR-0294 §5 / §6）：在本 Run 可用的延迟集里检索或指名加载，加载项并进该 bot 的已加载集，下一次模型调用
   * 起放出；超限按 LRU 淘汰（本 Run 调用过的不淘汰），淘汰写审计。驱逐后重跑没有在跑登记：来源退回该 bot 正在跑的 Run（同网页类）。
   */
  async executeToolSearch(session: string, input: unknown, toolCallId: string): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const run = runId === null ? null : db.runs.get(runId);
    const source: RunSource = run?.source ?? "user";
    // 本 Run 调用过的：已落盘的 + 同一步里已放行还没落盘的。
    const protectedTools = new Set(
      runId === null ? [] : db.runs.listToolCalls(runId).map((call) => call.tool),
    );
    for (const call of this.ctx.gate.inFlightCalls()) {
      if (call.runId !== null && call.runId === runId) protectedTools.add(call.tool);
    }
    const outcome = runToolSearch(
      this.ctx.deps.toolRegistry(),
      input,
      {
        source,
        searchAllowed: await this.ctx.deps.searchAllowed(),
        // 同可见集：模型不是不训练的模型时 `no_training` connector 的 tool 搜不到也加载不了（ADR-0299 §5）
        connectorGrants: botConnectorGrants(db, bot.botId, {
          noTrainingModel: this.ctx.deps
            .modelAccess()
            .slotNoTraining(run?.modelSlot ?? "chat", botNeedsNoTraining(db, bot.botId)),
          closed: await this.ctx.deps.closedConnectors(),
        }),
        // 同可见集的门：自写门（ADR-0307 §8，关了 `save_skill` 加载不了）、桌面门（Routine 只认它绑定的那一台，SIGLA-2259）。
        // skill 目录门不影响加载：`read_skill` 恒直出，不经 `tool_search`。
        enabledGates: this.ctx.enabledGates(run, { skillsAvailable: false }),
      },
      {
        current: db.loadedTools.entries(bot.botId),
        protectedTools,
        now: new Date().toISOString(),
      },
    );
    db.loadedTools.apply(bot.botId, {
      add: outcome.admitted,
      remove: outcome.evicted.map((entry) => entry.tool),
    });
    for (const entry of outcome.evicted) {
      db.audit.append({
        botId: bot.botId,
        approvalId: null,
        stage: "tool_unloaded",
        detail: {
          tool: entry.tool,
          reason: "lru",
          loadedAt: entry.loadedAt,
          lastUsedAt: entry.lastUsedAt,
          runId,
        },
      });
    }
    // 自加 MCP 加载即污染（ADR-0293 §5）：返回加载结果这一刻并进 Run 的来源，与 provider 的传输无关。
    this.ctx.venueCalls.set(toolCallId, {
      errorCode: outcome.errorCode,
      taintSources: outcome.taintSources,
    });
    return outcome.output;
  }

  /**
   * `thread_search`（SIGLA-2020，ADR-0242 §12）：线程回读。返回了包装过的污染 Run 文本 → 落盘元数据带污染，afterToolCall 给本 Run 打
   * `readUntrusted`（并入持久污染位），本 Run 之后的写意图一律人审；取回端点上下文的回复则记端点来源位（ADR-0242 §14）。驱逐重跑同网页类，退回该 bot 正在跑的 Run。
   */
  async executeThreadSearch(session: string, input: unknown, toolCallId: string): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const outcome = await runThreadSearch(
      {
        db: () => this.ctx.deps.db(),
        archive: this.ctx.coldArchive,
        indexer: this.ctx.threadIndex,
        now: () => new Date(),
        nonce: () => crypto.randomUUID(),
      },
      input,
      { bot, run: runId === null ? null : db.runs.get(runId) },
    );
    // 取回了端点上下文的回复：本 Run 的端点来源位（模型调用前不知道，这里落盘；只增不减）
    if (outcome.customContext && runId !== null) db.runs.markCustomContext(runId);
    this.ctx.venueCalls.set(toolCallId, {
      errorCode: outcome.errorCode,
      taintSources: outcome.taintSources,
    });
    return outcome.output;
  }

  /**
   * `read_skill`（ADR-0307 §4.2）：读目录里那份的当前版本（正文或一个参考文件；`query` 只搜目录）。读到即并入 Run 的已加载 skill 版本集合、刷新 `lastLoadedAt`（§5.2）；线程副本索引
   * 在 Run 收尾时按尾消息写（`settle`）。读不到回结构化错误（记 error_code）。Routine Run 与聊天同权走这份目录（ADR-0370）。
   */
  executeReadSkill(session: string, input: unknown, toolCallId: string): unknown {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const noTrainingModel = runId !== null && this.ctx.runNoTrainingModel.get(runId) === true;
    const outcome = this.ctx.deps.skills().read(input, bot.botId, { noTrainingModel });
    if (!outcome.ok) {
      this.ctx.venueCalls.set(toolCallId, { errorCode: outcome.output.error, taintSources: [] });
      return outcome.output;
    }
    // `query` 只回目录项，不算加载
    if (outcome.loaded === null) return outcome.output;
    // 加载即污染（ADR-0307 §5.1，SIGLA-2486）：不可信版本 → 本 Run 当场并入 `skill` + 该版本的污染来源（同一轮后面的写意图立刻人审），
    // 落盘元数据也带上（afterToolCall 记进这次 tool 调用，线程里留下的包装正文据此追溯出处）。
    if (outcome.taint.length > 0) {
      this.ctx.venueCalls.set(toolCallId, { errorCode: null, taintSources: outcome.taint });
      if (runId !== null) db.runs.addTaintSources(runId, outcome.taint);
    }
    if (runId !== null) {
      db.runs.addLoadedSkills(runId, [outcome.loaded]);
      const reads = this.ctx.runReadSkills.get(runId) ?? new Set<string>();
      reads.add(outcome.loaded.skillId);
      this.ctx.runReadSkills.set(runId, reads);
    }
    db.skills.markLoaded([outcome.loaded.skillId], new Date());
    return outcome.output;
  }

  /**
   * 外部服务 connector 的读 tool（SIGLA-2391；对外写经审批路由走 `ApprovalExecutors.externalWrite`）：失败作为 `{ error, message }` 结果回给模型（`connection_unavailable` 让模型告诉所有者
   * 去「连接」页），(c) 字段非空即给 Run 记污染来源（ADR-0292 §1）。
   */
  async executeServiceConnectorTool(
    session: string,
    name: string,
    input: unknown,
    toolCallId: string,
    abortSignal: AbortSignal | undefined,
    messages: readonly ModelMessage[],
  ): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const run = runId === null ? null : db.runs.get(runId);
    const result = await this.ctx.deps.serviceConnectorTool({
      botId: bot.botId,
      name,
      input,
      source: run?.source ?? "user",
      toolCallId,
      runId: run?.runId ?? null,
      ...(abortSignal === undefined ? {} : { signal: abortSignal }),
      // 自加 MCP 的参数闸（ADR-0293 §6）要本 Run 的污染与出处；其余 connector 不读
      ...(isCustomMcpToolName(name)
        ? {
            taintSources: await this.ctx.contextTaintSources(bot, run),
            skillsInContext: await this.ctx.contextSkillsInContext(bot, run),
            provenance: this.ctx.provenanceOf(run?.runId ?? null, messages),
            presetModel: !(run?.customContext ?? true),
          }
        : {}),
    });
    this.ctx.venueCalls.set(toolCallId, {
      errorCode: result.errorCode,
      taintSources: result.taintSources,
    });
    return result.output;
  }

  async executeHlReadTool(
    session: string,
    name: HlReadToolName,
    input: unknown,
    toolCallId: string,
  ): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const owner = db.owner.get();
    if (owner === null) throw new Error("owner row missing");
    const network = await this.ctx.deps.readNetwork(bot);
    const meter = await this.ctx.deps.hlMeter();
    const service = new HlReadService(
      createHyperliquidReaders(createBotInfoClient(meter, network)),
      { leaderboard: this.ctx.deps.leaderboard() },
    );
    // master 地址在 owner 行落库前已由 users 会话校验过（ADR-0189），这里只是收窄类型。
    const result = await service.run(name, input, {
      owner: owner.masterAddress as Address,
      network,
    });
    const inFlight = this.ctx.gate.inFlight(toolCallId);
    if (inFlight !== undefined) inFlight.notes.hlWeight = meter.total;
    this.ctx.venueCalls.set(toolCallId, {
      errorCode: result.errorCode,
      taintSources: result.taintSources,
    });
    return result.output;
  }
}

/** UTC `YYYY-MM-DD`（`quota_counters.day`）。 */
function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}
