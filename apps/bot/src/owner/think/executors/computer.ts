import { toolTaintSources } from "@sigla/bot/server";
import type { ConnectorProxyUsage } from "@sigla/connectors/server";
import {
  COMPUTER_EDIT_FILE_TOOL,
  COMPUTER_EXEC_TOOL,
  COMPUTER_READ_FILE_TOOL,
  COMPUTER_WRITE_FILE_TOOL,
  computerToolError,
  restrictedContentError,
  writesIntoComputer,
  type ComputerToolName,
} from "@sigla/execution-target/server";

import { connectorTitle } from "../../botConnections";
import type { RunContext } from "../runContext";

/** 云电脑 tool 的执行器（SIGLA-2196，ADR-0257）。 */
export class ComputerToolExecutor {
  private readonly ctx: RunContext;

  constructor(ctx: RunContext) {
    this.ctx = ctx;
  }

  /**
   * 云电脑 tool（SIGLA-2196，ADR-0257）：经所有者的 `BotComputer` DO 执行，失败（含 `command_timeout`）作为 `{ error, message }`
   * 结果回给模型、不中断本轮。输出恒 untrusted（ADR-0256 §4）：不论成败，调用即给 Run 打 `readUntrusted`。只给聊天 Run 且要权益——
   * 模型臆造的越权调用（Routine 来源 / 没权益）照样拒，不碰机器。
   */
  async executeComputerTool(
    session: string,
    name: ComputerToolName,
    input: unknown,
    toolCallId: string,
    abortSignal?: AbortSignal,
  ): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const run = runId === null ? null : db.runs.get(runId);
    if (
      run === null ||
      !this.ctx.deps.toolRegistry().mustContract(name).facts.sources.includes(run.source) ||
      !this.ctx.deps.computerAllowed()
    ) {
      const inFlight = this.ctx.gate.inFlight(toolCallId);
      if (inFlight !== undefined) inFlight.notes.errorCode = "not_allowed";
      throw new Error(`not_allowed: ${name} is not available to this run`);
    }
    // 不可训练内容不进云电脑（ADR-0300 §4）：往电脑里写的调用不执行、不唤醒机器；读文件 / 导出产物照常（数据往外走）。
    if (writesIntoComputer(this.ctx.deps.toolRegistry().mustContract(name).facts)) {
      const connector = this.ctx.restrictedConnector(bot, run, toolCallId);
      if (connector !== null) {
        this.ctx.venueCalls.set(toolCallId, { errorCode: "restricted_content", taintSources: [] });
        return restrictedContentError(connector, connectorTitle(connector));
      }
    }
    // 存储越过硬上限（ADR-0328 §4）：命令不执行、不唤醒机器（命令的输入与输出都要落进线程）
    if (await this.ctx.deps.storageFull()) {
      this.ctx.venueCalls.set(toolCallId, { errorCode: "owner_storage_full", taintSources: [] });
      return computerToolError("owner_storage_full");
    }
    // 额度耗尽：不执行、不唤醒机器（不改可见集，只在调用时回错误码，ADR-0257 §5）。调用即污染照旧（ADR-0256 §4）。
    if (await this.ctx.deps.computerAllowanceExhausted()) {
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: "computer_allowance_exhausted",
        taintSources: [this.ctx.callTaint(name)],
      });
      return computerToolError("computer_allowance_exhausted");
    }
    let result;
    let proxyUsage: ConnectorProxyUsage | undefined;
    const request = {
      botId: bot.botId,
      runId: run.runId,
      toolCallId,
      source: run.source,
      input,
    };
    // 连接代理（ADR-0300 §2）：exec 才开 exec 级 id，命令结束（含抛错 / 取消）即关，旧 id 一律拒。
    const proxy =
      name === COMPUTER_EXEC_TOOL
        ? this.ctx.deps.connectorProxy().open({
            botId: bot.botId,
            runId: run.runId,
            toolCallId,
            source: run.source,
          })
        : null;
    this.ctx.computerRuns.add(run.runId);
    // 用户点 Stop（取消本轮）：signal 一响就通知 BotComputer 杀掉这条 Run 的进程，执行中的 RPC 随之结束（SIGLA-2205，
    // ADR-0254 §5）。已经在取消后开跑的调用直接不执行，免得进程抢在 kill 之后起来。
    const computer = this.ctx.deps.computer();
    if (abortSignal?.aborted === true) throw new Error("aborted");
    const killOnAbort = () => {
      void computer.runEnded(run.runId).catch(() => {
        console.error(
          JSON.stringify({
            event: "computer_kill_on_abort_failed",
            user_id: this.ctx.deps.ownerId(),
          }),
        );
      });
    };
    abortSignal?.addEventListener("abort", killOnAbort, { once: true });
    try {
      result =
        proxy !== null
          ? await computer.exec({ ...request, execId: proxy.execId })
          : name === COMPUTER_READ_FILE_TOOL
            ? await computer.readFile(request)
            : name === COMPUTER_WRITE_FILE_TOOL
              ? await computer.writeFile(request)
              : name === COMPUTER_EDIT_FILE_TOOL
                ? await computer.editFile(request)
                : await computer.exportArtifact(request);
    } catch (error) {
      // 调用即污染（ADR-0256 §4）：RPC 抛错也照样给 Run 打 `readUntrusted`。
      proxyUsage = proxy?.close();
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: "internal",
        taintSources: toolTaintSources({
          reported: [this.ctx.callTaint(name), ...(proxyUsage?.taintSources ?? [])],
        }),
      });
      throw error;
    } finally {
      abortSignal?.removeEventListener("abort", killOnAbort);
      // 抛错时也要关：id 失效 + 读过的连接照样并进污染来源。
      proxyUsage = proxy?.close();
    }
    this.ctx.venueCalls.set(toolCallId, {
      errorCode: "error" in result ? result.error : null,
      taintSources: toolTaintSources({
        reported: [this.ctx.callTaint(name), ...(proxyUsage?.taintSources ?? [])],
      }),
    });
    // 留痕（ADR-0300 §2）：用过代理才附 `connectorCalls`，终端卡据此出一行汇总。
    return proxyUsage === undefined || proxyUsage.calls.length === 0
      ? result
      : { ...result, connectorCalls: proxyUsage.calls };
  }
}
