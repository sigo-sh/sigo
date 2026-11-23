import type { Bot, Run } from "@sigla/bot/server";
import {
  COMPUTER_GATE,
  computerToolError,
  decodeDesktopActResult,
  decodeDesktopBackgroundList,
  decodeDesktopBackgroundOutput,
  decodeDesktopBackgroundStarted,
  decodeDesktopBackgroundStop,
  decodeDesktopCommandResult,
  decodeDesktopFileCopy,
  decodeDesktopFileListing,
  decodeDesktopFileRead,
  decodeDesktopFileWrite,
  decodeDesktopScreenshot,
  decodeDesktopSnapshot,
  decodeDesktopTabs,
  DESKTOP_BROWSER_ACT_TOOL,
  DESKTOP_BROWSER_READ_TOOL,
  DESKTOP_BROWSER_SCREENSHOT_TOOL,
  DESKTOP_BROWSER_TABS_TOOL,
  DESKTOP_COMMAND_DEFAULT_TIMEOUT_SEC,
  DESKTOP_COMMAND_LIST_TOOL,
  DESKTOP_COMMAND_OUTPUT_TOOL,
  DESKTOP_COMMAND_STOP_TOOL,
  DESKTOP_COPY_TO_COMPUTER_TOOL,
  DESKTOP_LIST_FILES_TOOL,
  DESKTOP_READ_FILE_TOOL,
  DESKTOP_RUN_TOOL,
  DESKTOP_WRITE_FILE_TOOL,
  desktopBackgroundListOutput,
  desktopBackgroundOutputOutput,
  desktopBackgroundStartedOutput,
  desktopBackgroundStopOutput,
  desktopBrowserActOutput,
  desktopBrowserReadOutput,
  desktopBrowserScreenshotOutput,
  desktopBrowserTabsOutput,
  desktopConfirmationCard,
  desktopConfirmationCardsOf,
  desktopCopyToComputerOutput,
  desktopExecutionTarget,
  desktopListFilesOutput,
  desktopNodeErrorOf,
  desktopReadFileOutput,
  desktopRunOutput,
  desktopRunStoppedOutput,
  desktopRunTimeoutOutput,
  desktopToolError,
  desktopUserIntent,
  desktopWriteFileOutput,
  restrictedContentError,
  type DesktopActionRequest,
  type DesktopCommandResult,
  type DesktopDispatchOutcome,
  type DesktopToolName,
} from "@sigla/execution-target/server";

import { connectorTitle } from "../../botConnections";
import type { RunContext } from "../runContext";

/** 桌面节点 tool 的执行器（SIGLA-2246，ADR-0261 §5 / ADR-0274 §3）。 */
export class DesktopToolExecutor {
  private readonly ctx: RunContext;

  constructor(ctx: RunContext) {
    this.ctx = ctx;
  }

  /**
   * 确认窗 / 手机批准卡 / 托盘的展示上下文（SIGLA-2266）：Routine 来源带 Routine 名；用户发起的带「你的请求」——本 Run 的
   * 输入消息压成一行截断。Routine 的输入是任务模板不是用户原话，不带。拿不到就不带（只是展示，不影响执行）。
   */
  async desktopContextExtras(
    bot: Bot,
    run: Run,
  ): Promise<{ readonly userIntent?: string; readonly routineName?: string }> {
    const cached = this.ctx.desktopContexts.get(run.runId);
    if (cached !== undefined) return cached;
    let extras: { readonly userIntent?: string; readonly routineName?: string } = {};
    try {
      if (run.source === "routine") {
        const name =
          run.routineId === null ? null : this.ctx.deps.db().routines.get(run.routineId)?.name;
        // 与原话摘要同一套截断（压成一行、不劈开代理对）
        const routineName = name === undefined || name === null ? null : desktopUserIntent(name);
        extras = routineName === null ? {} : { routineName };
      } else if (run.firstMessageId !== null) {
        const messages = await this.ctx.hotMessages(bot);
        const input = messages.find((message) => message.id === run.firstMessageId);
        const intent =
          input === undefined || input.role !== "user"
            ? null
            : desktopUserIntent(
                input.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" "),
              );
        extras = intent === null ? {} : { userIntent: intent };
      }
    } catch {
      // 只是展示：取不到就不带，动作照常下发。
      return {};
    }
    this.ctx.desktopContexts.set(run.runId, extras);
    return extras;
  }

  /**
   * 桌面节点 tool（SIGLA-2246，ADR-0261 §5 / ADR-0274 §3）：经所有者 DO 的 `DesktopActionService` 下发到用户自己的电脑，
   * 等动作确认与结果。失败作为 `{ error, message }` 结果回给模型、不中断本轮；输出恒 untrusted（调用即给 Run 打
   * `readUntrusted`）。只给聊天 Run 且至少一台电脑开着开关——模型臆造的越权调用照样拒，不碰电脑。
   */
  async executeDesktopTool(
    session: string,
    name: DesktopToolName,
    input: unknown,
    toolCallId: string,
    abortSignal?: AbortSignal,
  ): Promise<unknown> {
    const db = this.ctx.deps.db();
    const bot = db.bots.getBySession(session);
    if (bot === null) throw new Error("bot no longer exists");
    const runId = this.ctx.currentRunId(bot, toolCallId);
    const run = runId === null ? null : db.runs.get(runId);
    const contract = this.ctx.deps.toolRegistry().mustContract(name);
    // Routine 来源只认它绑定的那一台（SIGLA-2259，规格 §6）：绑定的电脑被移除 / 关掉开关，整个包对它不可见。
    const routineBinding = run === null ? null : this.ctx.routineDesktopBinding(run);
    if (
      run === null ||
      !contract.facts.sources.includes(run.source) ||
      (run.source === "routine" ? routineBinding === null : !this.ctx.deps.desktopAllowed()) ||
      // `copy_to_computer` 落的是云电脑（SIGLA-2257）：除电脑开关外还要 `bot.computer` 权益（事实表 `requires` 带云电脑门）。
      ((contract.facts.requires ?? []).includes(COMPUTER_GATE) && !this.ctx.deps.computerAllowed())
    ) {
      const inFlight = this.ctx.gate.inFlight(toolCallId);
      if (inFlight !== undefined) inFlight.notes.errorCode = "not_allowed";
      throw new Error(`not_allowed: ${name} is not available to this run`);
    }
    // 不可训练内容不进云电脑（ADR-0300 §4）：落盘到云电脑的这一步同样拒，不下发到桌面。
    if (name === DESKTOP_COPY_TO_COMPUTER_TOOL) {
      const connector = this.ctx.restrictedConnector(bot, run, toolCallId);
      if (connector !== null) {
        this.ctx.venueCalls.set(toolCallId, { errorCode: "restricted_content", taintSources: [] });
        return restrictedContentError(connector, connectorTitle(connector));
      }
    }
    // 存储越过硬上限（ADR-0328 §4）：桌面命令不下发（同 `computer__*`）
    if (await this.ctx.deps.storageFull()) {
      this.ctx.venueCalls.set(toolCallId, { errorCode: "owner_storage_full", taintSources: [] });
      return desktopToolError("owner_storage_full");
    }
    // 额度耗尽：落盘是花云电脑的那一步——不执行、不下发（与 `computer__*` 同一道预检，ADR-0255 §3）。
    if (
      name === DESKTOP_COPY_TO_COMPUTER_TOOL &&
      (await this.ctx.deps.computerAllowanceExhausted())
    ) {
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: "computer_allowance_exhausted",
        taintSources: [this.ctx.callTaint(name)],
      });
      return computerToolError("computer_allowance_exhausted");
    }
    this.ctx.desktopRuns.add(run.runId);
    const request: DesktopActionRequest = {
      botId: bot.botId,
      runId: run.runId,
      toolCallId,
      input,
      source: run.source,
      ...(routineBinding === null ? {} : { boundNodeId: routineBinding }),
      // 确认窗的污染提示（§4.3）：调到桌面工具前本次对话已读过外部内容。
      context: {
        botName: bot.name,
        tainted: run.tainted || run.readUntrusted,
        ...(await this.desktopContextExtras(bot, run)),
      },
    };
    const desktop = this.ctx.deps.desktop();
    const dispatchers: Readonly<
      Record<DesktopToolName, (request: DesktopActionRequest) => Promise<DesktopDispatchOutcome>>
    > = {
      [DESKTOP_BROWSER_TABS_TOOL]: (r) => desktop.browserTabs(r),
      [DESKTOP_BROWSER_READ_TOOL]: (r) => desktop.browserRead(r),
      [DESKTOP_BROWSER_SCREENSHOT_TOOL]: (r) => desktop.browserScreenshot(r),
      [DESKTOP_BROWSER_ACT_TOOL]: (r) => desktop.browserAct(r),
      [DESKTOP_LIST_FILES_TOOL]: (r) => desktop.listFiles(r),
      [DESKTOP_READ_FILE_TOOL]: (r) => desktop.readFile(r),
      [DESKTOP_WRITE_FILE_TOOL]: (r) => desktop.writeFile(r),
      [DESKTOP_COPY_TO_COMPUTER_TOOL]: (r) => desktop.copyToComputer(r),
      [DESKTOP_RUN_TOOL]: (r) => desktop.run(r),
      [DESKTOP_COMMAND_OUTPUT_TOOL]: (r) => desktop.commandOutput(r),
      [DESKTOP_COMMAND_STOP_TOOL]: (r) => desktop.commandStop(r),
      [DESKTOP_COMMAND_LIST_TOOL]: (r) => desktop.commandList(r),
    };
    // 用户点 Stop（取消本轮）：立刻让电脑停掉这条 Run 还在跑的调用（前台命令整组回收，§5.4），不干等 5 分钟超时。
    if (abortSignal?.aborted === true) throw new Error("aborted");
    const cancelOnAbort = () => {
      void desktop.cancelRun(run.runId).catch(() => {
        console.error(
          JSON.stringify({
            event: "desktop_cancel_on_abort_failed",
            user_id: this.ctx.deps.ownerId(),
          }),
        );
      });
    };
    abortSignal?.addEventListener("abort", cancelOnAbort, { once: true });
    let outcome: DesktopDispatchOutcome;
    try {
      outcome = await dispatchers[name](request);
    } finally {
      abortSignal?.removeEventListener("abort", cancelOnAbort);
    }
    // 调用即污染（ADR-0256 §4）：不管成败，输出都来自用户的电脑。
    if (!outcome.ok) {
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: outcome.error,
        taintSources: [this.ctx.callTaint(name)],
      });
      return desktopToolError(outcome.error, outcome.extra);
    }
    const { decidedBy } = outcome;
    const target = desktopExecutionTarget(outcome.node);
    // 经人确认放行的（电脑 / 手机）在结果上补一张「已允许（由哪端）」卡，三端线程落定后仍看得到（§4.3，SIGLA-2253）。
    const allowed = <T extends { readonly cards: readonly unknown[] }>(success: T): T =>
      decidedBy === null
        ? success
        : {
            ...success,
            cards: [
              ...success.cards,
              desktopConfirmationCard({
                state: "allowed",
                by: decidedBy.by,
                byName: decidedBy.byName,
                action: name,
                target,
              }),
            ],
          };
    if (outcome.result.status === "error") {
      // `command_timeout` 附已产生的输出（§5.4 / §7）：不是固定文案卡，回终端卡 + 输出，模型据此继续。
      const timedOut = commandTimeoutOf(outcome.result.output);
      if (timedOut !== null) {
        this.ctx.venueCalls.set(toolCallId, {
          errorCode: "command_timeout",
          taintSources: [this.ctx.callTaint(name)],
        });
        return allowed(
          desktopRunTimeoutOutput({
            result: timedOut.result,
            command: timedOut.command,
            cwd: timedOut.cwd,
            timeoutSec: timedOut.timeoutSec,
            side: decidedBy?.by ?? "trusted",
            byName: decidedBy?.byName ?? null,
            node: outcome.node,
            asOf: new Date().toISOString(),
            message: desktopToolError("command_timeout").message,
          }),
        );
      }
      const stopped = commandStoppedOf(outcome.result.output);
      if (stopped !== null) {
        this.ctx.venueCalls.set(toolCallId, {
          errorCode: "desktop_stopped",
          taintSources: [this.ctx.callTaint(name)],
        });
        return allowed(
          desktopRunStoppedOutput({
            result: stopped.result,
            command: stopped.command,
            cwd: stopped.cwd,
            timeoutSec: stopped.timeoutSec,
            side: decidedBy?.by ?? "trusted",
            byName: decidedBy?.byName ?? null,
            node: outcome.node,
            asOf: new Date().toISOString(),
            message: desktopToolError("desktop_stopped").message,
          }),
        );
      }
      const failure = desktopNodeErrorOf(outcome.result.output);
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: failure.error,
        taintSources: [this.ctx.callTaint(name)],
      });
      return {
        ...failure,
        executionTarget: target,
        cards: desktopConfirmationCardsOf(failure.error, name, target, outcome.decidedBy),
      };
    }
    const asOf = new Date().toISOString();
    const output = outcome.result.output;
    const internal = () => {
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: "internal",
        taintSources: [this.ctx.callTaint(name)],
      });
      return { ...desktopToolError("internal"), executionTarget: target };
    };
    if (name === DESKTOP_BROWSER_TABS_TOOL) {
      const tabs = decodeDesktopTabs(
        typeof output === "object" && output !== null
          ? (output as Record<string, unknown>)["tabs"]
          : null,
      );
      if (tabs === null) {
        this.ctx.venueCalls.set(toolCallId, {
          errorCode: "internal",
          taintSources: [this.ctx.callTaint(name)],
        });
        return { ...desktopToolError("internal"), executionTarget: target };
      }
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return allowed(desktopBrowserTabsOutput({ tabs, asOf }));
    }
    if (name === DESKTOP_BROWSER_SCREENSHOT_TOOL) {
      const screenshot = decodeDesktopScreenshot(output);
      if (screenshot === null) {
        this.ctx.venueCalls.set(toolCallId, {
          errorCode: "internal",
          taintSources: [this.ctx.callTaint(name)],
        });
        return { ...desktopToolError("internal"), executionTarget: target };
      }
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return allowed(desktopBrowserScreenshotOutput({ screenshot, node: outcome.node, asOf }));
    }
    // 文件三件（SIGLA-2254）：节点回的 wire → 包裹后的输出 + 文件卡。
    if (name === DESKTOP_LIST_FILES_TOOL) {
      const listing = decodeDesktopFileListing(output);
      if (listing === null) return internal();
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return allowed(desktopListFilesOutput({ listing, node: outcome.node, asOf }));
    }
    if (name === DESKTOP_READ_FILE_TOOL) {
      const read = decodeDesktopFileRead(output);
      if (read === null) return internal();
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return allowed(desktopReadFileOutput({ read, node: outcome.node, asOf }));
    }
    if (name === DESKTOP_WRITE_FILE_TOOL) {
      const write = decodeDesktopFileWrite(output);
      if (write === null) return internal();
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return allowed(desktopWriteFileOutput({ write, node: outcome.node, asOf }));
    }
    // 复制到云电脑（SIGLA-2257）：DO 已落盘，回云电脑里的路径 + 文件卡（源路径 → 云电脑路径）。
    if (name === DESKTOP_COPY_TO_COMPUTER_TOOL) {
      const copy = decodeDesktopFileCopy(output);
      if (copy === null) return internal();
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return allowed(desktopCopyToComputerOutput({ copy, node: outcome.node, asOf }));
    }
    // 后台命令（SIGLA-2256）：启动回 id + 后台命令卡；读输出 / 停止 / 列表回状态（输出 nonce 包裹，恒污染）。
    if (
      name === DESKTOP_RUN_TOOL &&
      (input as { readonly background?: boolean }).background === true
    ) {
      const started = decodeDesktopBackgroundStarted(output);
      if (started === null) return internal();
      const commandInput = input as { readonly command?: string; readonly cwd?: string };
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return allowed(
        desktopBackgroundStartedOutput({
          started,
          command: commandInput.command ?? "",
          cwd: commandInput.cwd ?? "~",
          side: decidedBy?.by ?? "trusted",
          node: outcome.node,
          asOf,
        }),
      );
    }
    if (name === DESKTOP_COMMAND_OUTPUT_TOOL) {
      const chunk = decodeDesktopBackgroundOutput(output);
      if (chunk === null) return internal();
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return desktopBackgroundOutputOutput({ chunk, asOf });
    }
    if (name === DESKTOP_COMMAND_STOP_TOOL) {
      const stopped = decodeDesktopBackgroundStop(output);
      if (stopped === null) return internal();
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return desktopBackgroundStopOutput({ result: stopped, asOf });
    }
    if (name === DESKTOP_COMMAND_LIST_TOOL) {
      const items = decodeDesktopBackgroundList(output);
      if (items === null) return internal();
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return desktopBackgroundListOutput({ items, asOf });
    }
    // 前台命令（SIGLA-2255）：退出码 / 输出 / 耗时 → nonce 包裹 + 终端卡（由谁放行、残留进程）。
    if (name === DESKTOP_RUN_TOOL) {
      const result = decodeDesktopCommandResult(output);
      if (result === null) return internal();
      const commandInput = input as {
        readonly command?: string;
        readonly cwd?: string;
        readonly timeoutSec?: number;
      };
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return allowed(
        desktopRunOutput({
          result,
          command: commandInput.command ?? "",
          cwd: commandInput.cwd ?? "~",
          timeoutSec: commandInput.timeoutSec ?? DESKTOP_COMMAND_DEFAULT_TIMEOUT_SEC,
          side: decidedBy?.by ?? "trusted",
          byName: decidedBy?.byName ?? null,
          node: outcome.node,
          asOf,
        }),
      );
    }
    if (name === DESKTOP_BROWSER_ACT_TOOL) {
      const page = decodeDesktopActResult(output);
      if (page === null) {
        this.ctx.venueCalls.set(toolCallId, {
          errorCode: "internal",
          taintSources: [this.ctx.callTaint(name)],
        });
        return { ...desktopToolError("internal"), executionTarget: target };
      }
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: null,
        taintSources: [this.ctx.callTaint(name)],
      });
      return allowed(desktopBrowserActOutput({ page, asOf }));
    }
    const snapshot = decodeDesktopSnapshot(output);
    if (snapshot === null) {
      this.ctx.venueCalls.set(toolCallId, {
        errorCode: "internal",
        taintSources: [this.ctx.callTaint(name)],
      });
      return { ...desktopToolError("internal"), executionTarget: target };
    }
    this.ctx.venueCalls.set(toolCallId, {
      errorCode: null,
      taintSources: [this.ctx.callTaint(name)],
    });
    return allowed(desktopBrowserReadOutput({ snapshot, node: outcome.node, asOf }));
  }
}

/**
 * `desktop__run` 超时结果（§5.4 / §7）：执行器回 `{ error: "command_timeout", command, cwd, result }`，
 * `result` 是已产生的输出与耗时。形状不对 → null（按普通错误处理）。
 */
function commandTimeoutOf(output: unknown): {
  readonly command: string;
  readonly cwd: string;
  readonly timeoutSec: number;
  readonly result: DesktopCommandResult;
} | null {
  if (typeof output !== "object" || output === null) return null;
  const record = output as Record<string, unknown>;
  if (record["error"] !== "command_timeout") return null;
  const command = record["command"];
  const cwd = record["cwd"];
  const timeoutSec = record["timeoutSec"];
  const result = decodeDesktopCommandResult(record["result"]);
  if (typeof command !== "string" || typeof cwd !== "string" || result === null) return null;
  return {
    command,
    cwd,
    timeoutSec: Number.isSafeInteger(timeoutSec) ? (timeoutSec as number) : 120,
    result,
  };
}

/** `desktop__run` 被停止（§7 `desktop_stopped` 附已产生的输出）：形状同超时。 */
function commandStoppedOf(output: unknown): {
  readonly command: string;
  readonly cwd: string;
  readonly timeoutSec: number;
  readonly result: DesktopCommandResult;
} | null {
  if (typeof output !== "object" || output === null) return null;
  const record = output as Record<string, unknown>;
  if (record["error"] !== "desktop_stopped") return null;
  const command = record["command"];
  const cwd = record["cwd"];
  const timeoutSec = record["timeoutSec"];
  const result = decodeDesktopCommandResult(record["result"]);
  if (typeof command !== "string" || typeof cwd !== "string" || result === null) return null;
  return {
    command,
    cwd,
    timeoutSec: Number.isSafeInteger(timeoutSec) ? (timeoutSec as number) : 120,
    result,
  };
}
