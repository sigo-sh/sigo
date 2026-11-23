import type { RunSource } from "@sigla/agent-tooling";

import {
  browserActAction,
  browserReadAction,
  browserScreenshotAction,
  browserTabsAction,
  desktopActionHash,
  type DesktopAction,
  type DesktopActionCategory,
} from "../../domain/tools/desktop/desktopActions";
import {
  commandListAction,
  commandOutputAction,
  commandStopAction,
  decodeDesktopBackgroundStarted,
  DESKTOP_BACKGROUND_MAX_RUNNING,
  DESKTOP_BACKGROUND_RETENTION_MS,
  desktopBackgroundSummary,
} from "../../domain/tools/desktop/desktopBackgroundCommands";
import type { DesktopBrowserAction } from "../../domain/tools/desktop/desktopBrowserAct";
import {
  DESKTOP_COMMAND_DEFAULT_TIMEOUT_SEC,
  DESKTOP_COMMAND_MAX_TIMEOUT_SEC,
  runAction,
} from "../../domain/tools/desktop/desktopCommands";
import type { DesktopErrorCode } from "../../domain/tools/desktop/desktopErrors";
import {
  copyToComputerAction,
  decodeDesktopFileCopyRead,
  DESKTOP_COPY_MAX_BYTES,
  DESKTOP_WRITE_MAX_BYTES,
  desktopWriteBytes,
  listFilesAction,
  readFileAction,
  writeFileAction,
} from "../../domain/tools/desktop/desktopFiles";
import { selectDesktopNode } from "../../domain/tools/desktop/desktopNodeSelection";
import {
  DESKTOP_ACTION_TIMEOUT_MS,
  type DesktopActionState,
} from "../../domain/value-objects/desktop/desktopActionLedger";
import {
  desktopApprovalOpen,
  desktopApprovalStatusOf,
  type DesktopApprovalRequestView,
  type DesktopApprovalStatus,
} from "../../domain/value-objects/desktop/desktopApprovalRequest";
import type {
  DesktopCapability,
  DesktopConfig,
} from "../../domain/value-objects/desktop/desktopConfig";
import {
  confirmationCardStateOf,
  desktopConfirmationFrameOf,
  type DesktopConfirmationFrame,
} from "../../domain/value-objects/desktop/desktopConfirmationProtocol";
import {
  DESKTOP_COPY_CHUNK_BYTES,
  type DesktopApprovalContent,
  type DesktopNodeDownFrame,
  type DesktopNodeUpFrame,
} from "../../domain/value-objects/desktop/desktopNodeProtocol";
import type {
  DesktopBackgroundCommandView,
  DesktopNodeView,
} from "../../domain/value-objects/desktop/desktopNodeSettingsProtocol";
import type { DesktopActionRepository } from "../../infrastructure/sqlite/repositories/desktop/DesktopActionRepository";
import type {
  DesktopCommandRecord,
  DesktopCommandRepository,
} from "../../infrastructure/sqlite/repositories/desktop/DesktopCommandRepository";

// 桌面动作的编排（SIGLA-2246，规格 `docs/bot/desktop-node.md` §3 / §4 / §7，ADR-0261 / ADR-0274）：
// 选电脑 → 能力 / 并发闸 → 生成结构化动作与 `actionHash` → 落账本 → 下发 → 等确认状态与结果 → 结算账本。
// 同步等待：工具调用挂起直到有结论（不是 Approval，不进 `approvals` 表）。
//
// 账本与等待表都在所有者 DO：等待表是内存态（一个动作一次 RPC 在跑），账本落 SQLite（断线补交、移除落 unresolved）。

/** 节点回的结果（`result` 帧的 `output` 由各工具切片解释）。 */
export interface DesktopActionResult {
  readonly status: "ok" | "error";
  readonly output: unknown;
}

/**
 * 这次动作的确认由哪端给出（允许 / 拒绝；`trusted` / 超时 / 没确认过 = null）：工具结果里的「已允许 / 已拒绝（由哪端）」卡
 * 据此补上，线程落定后仍看得到手机名。
 */
export interface DesktopDecidedBy {
  readonly by: "desktop" | "phone";
  readonly byName: string | null;
}

export type DesktopDispatchOutcome =
  | {
      readonly ok: true;
      readonly node: { readonly nodeId: string; readonly name: string };
      readonly result: DesktopActionResult;
      readonly decidedBy: DesktopDecidedBy | null;
    }
  | {
      readonly ok: false;
      readonly error: DesktopErrorCode;
      readonly extra: Readonly<Record<string, unknown>>;
    };

export interface DesktopActionServiceDeps {
  readonly actions: DesktopActionRepository;
  /** 后台命令的 DO 镜像（SIGLA-2256）。 */
  readonly commands: DesktopCommandRepository;
  /**
   * 一条后台命令第一次记下终态（ADR-0277 §6）：apps/bot 据此唤起启动它的 bot（所有者非活跃 / 模型接入不可用就不唤起）。
   * 同一条只调一次。
   */
  readonly onCommandFinished: (
    record: DesktopCommandRecord,
    nodeName: string,
    /** false = DO 侧推断的终态（电脑已不可达），输出读不到。 */
    outputAvailable: boolean,
  ) => void;
  /** 候选 / 在线状态：直接取节点服务算好的视图（本机权威的镜像是唯一来源）。 */
  readonly views: () => readonly DesktopNodeView[];
  readonly config: () => Promise<DesktopConfig>;
  /** 下发（含每次下发前的父会话复验、急停、在线判定）。 */
  readonly dispatch: (
    nodeId: string,
    frame: DesktopNodeDownFrame,
  ) => Promise<
    | { readonly ok: true }
    | {
        readonly ok: false;
        readonly error:
          "node_removed" | "desktop_offline" | "desktop_unavailable" | "session_unavailable";
      }
  >;
  /** 确认状态 → 线程展示帧（apps/bot 推给在连客户端）。 */
  readonly onConfirmation: (frame: DesktopConfirmationFrame & { readonly botId: string }) => void;
  /** 这条手机会话在这台电脑上的审批手机（不是 → null）。 */
  readonly approverOfSession: (
    nodeId: string,
    sessionId: string,
  ) => { readonly approverId: string; readonly deviceName: string } | null;
  /** 推到审批手机（规格 §4.2）：尽力而为，失败只记日志——手机打开 App 也拉得到。 */
  /** 动作确认推到这台电脑的审批手机（SIGLA-2261：按 `nodeId` 定向，不投别的手机）。 */
  readonly pushApproval: (input: {
    readonly nodeId: string;
    readonly requestId: string;
    readonly expiresAt: string;
  }) => Promise<void>;
  readonly now: () => Date;
  readonly newId: () => string;
  /**
   * `desktop__copy_to_computer` 的落盘入口（SIGLA-2257）：把收到的字节交给云电脑的上传落盘（待机暂存、重名加序号，复用
   * SIGLA-2204）。`botId` 由执行器给的归属来；不足 `bot.computer` 权益回 `unavailable`。
   */
  readonly copyToComputer?: (input: {
    readonly botId: string;
    readonly fileName: string;
    readonly bytes: ArrayBuffer;
  }) => Promise<
    | { readonly ok: true; readonly path: string }
    | { readonly ok: false; readonly error: "too_large"; readonly limitBytes: number }
    | { readonly ok: false; readonly error: "unavailable" | "internal" }
  >;
  /** 等结果的总时限（缺省 5 min + 30 s；测试可缩）。 */
  readonly timeoutMs?: number;
}

interface PendingAction {
  readonly botId: string;
  readonly nodeId: string;
  readonly nodeName: string;
  readonly runId: string;
  readonly toolCallId: string;
  readonly actionHash: string;
  readonly category: DesktopActionCategory;
  /** 推过手机的这次确认（`approval_request` 带来）。 */
  requestId: string | null;
  decidedBy: DesktopDecidedBy | null;
  readonly settle: (result: DesktopActionResult | { readonly error: DesktopErrorCode }) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** 一次 `copy_to_computer` 的分片拼装（DO 内存态，动作结束即删）。 */
interface CopyAssembly {
  readonly nodeId: string;
  nextIndex: number;
  size: number;
  readonly parts: Uint8Array[];
  /** 超过 25 MB：不再收，结果收口时回 `file_too_large`。 */
  overflow: boolean;
}

export interface DesktopActionRequest {
  readonly botId: string;
  readonly runId: string;
  readonly toolCallId: string;
  readonly input: unknown;
  /** Run 来源：Routine 不能起后台命令（ADR-0277 §7），且只解析到它绑定的那一台（ADR-0267 §2）。缺省按用户。 */
  readonly source?: RunSource;
  /**
   * Routine 绑定的那台电脑（SIGLA-2259，规格 §6）：给了就只解析到它——没传 `node` 用它，传了别的名字回 `node_not_found`。
   * 用户 / 后台命令来源不传。
   */
  readonly boundNodeId?: string;
  /** 确认窗 / 托盘的展示上下文（bot 名、本次对话读过外部内容），随下发帧给执行器，不进 `actionHash`。 */
  readonly context?: {
    readonly botName: string;
    readonly tainted: boolean;
    /** 用户原话摘要（≤ 200 字）；Routine / 拿不到时不带。 */
    readonly userIntent?: string;
    /** Routine 来源时的 Routine 名（托盘展示）。 */
    readonly routineName?: string;
  };
}

/** 一次推到手机的确认（DO 内存态）：手机批准卡拉它、提交时 DO 按它转给电脑。 */
interface ApprovalRecord {
  readonly requestId: string;
  readonly actionId: string;
  readonly nodeId: string;
  readonly nodeName: string;
  readonly actionHash: string;
  readonly content: DesktopApprovalContent;
  readonly expiresAt: string;
  readonly createdAt: number;
  status: DesktopApprovalStatus;
  by: "desktop" | "phone" | null;
  byName: string | null;
}

/** 有了结论的批准请求留多久（手机结果页还要看到「已在电脑上允许」）。 */
const APPROVAL_RETENTION_MS = 15 * 60_000;

export type SubmitApprovalResult =
  | "accepted"
  | "not_found"
  /** 只有手机 App 能批（web / 桌面渲染层不能，规格 §4.4）。 */
  | "phone_required"
  /** 这部手机不是这台电脑的审批手机。 */
  | "not_approver"
  /** 已有结论 / 不再等。 */
  | "resolved"
  | "desktop_offline";

/**
 * 一个 `desktop__*` 调用的编排。SIGLA-2250 起浏览器四件（标签 / 读 / 截图 / 动作）全开，SIGLA-2254 加文件三件（列 / 读 /
 * 写）；命令随后续切片加方法，共用这里的选电脑 / 账本 / 并发 / 确认等待。
 */
export class DesktopActionService {
  private readonly deps: DesktopActionServiceDeps;
  /** 在等结果的动作（key = `actionId`）；DO 实例内存态，动作结束即删。 */
  private readonly pending = new Map<string, PendingAction>();
  /** 每个 Run 下发到过哪些电脑（key = `runId`）：Run 结束时通知它们收尾。DO 实例内存态，驱逐丢了只少关几个标签。 */
  private readonly runNodes = new Map<string, Set<string>>();
  /** 推到手机的确认（key = `requestId`）。 */
  private readonly approvals = new Map<string, ApprovalRecord>();
  /** 正在收的 `copy_to_computer` 字节（key = `actionId`）。 */
  private readonly copies = new Map<string, CopyAssembly>();

  constructor(deps: DesktopActionServiceDeps) {
    this.deps = deps;
  }

  /** `desktop__browser_tabs`：列一台电脑上 Chrome 的标签。 */
  async browserTabs(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as { readonly node?: string };
    const selected = await this.select("browser", input.node, request.boundNodeId);
    if (!selected.ok) return selected;
    const action = browserTabsAction({
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    return this.dispatchAction(
      request,
      selected.view,
      action,
      selected.concurrency,
      selected.financeSites,
    );
  }

  /** `desktop__browser_read`：读一台电脑上 Chrome 的当前页面。 */
  async browserRead(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as {
      readonly tabId?: string;
      readonly url?: string;
      readonly node?: string;
    };
    const selected = await this.select("browser", input.node, request.boundNodeId);
    if (!selected.ok) return selected;
    const action = browserReadAction({
      ...(input.tabId === undefined ? {} : { tabId: input.tabId }),
      ...(input.url === undefined ? {} : { url: input.url }),
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    return this.dispatchAction(
      request,
      selected.view,
      action,
      selected.concurrency,
      selected.financeSites,
    );
  }

  /** `desktop__browser_screenshot`：目标标签的可见区截图。 */
  async browserScreenshot(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as { readonly tabId?: string; readonly node?: string };
    if (input.tabId === undefined) return { ok: false, error: "invalid_input", extra: {} };
    const selected = await this.select("browser", input.node, request.boundNodeId);
    if (!selected.ok) return selected;
    const action = browserScreenshotAction({
      tabId: input.tabId,
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    return this.dispatchAction(
      request,
      selected.view,
      action,
      selected.concurrency,
      selected.financeSites,
    );
  }

  /** `desktop__browser_act`：在目标标签里做一件事（六种动作，H1 由执行器与扩展各判一次）。 */
  async browserAct(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as {
      readonly tabId?: string;
      readonly action?: DesktopBrowserAction;
      readonly node?: string;
    };
    if (input.tabId === undefined || input.action === undefined)
      return { ok: false, error: "invalid_input", extra: {} };
    const selected = await this.select("browser", input.node, request.boundNodeId);
    if (!selected.ok) return selected;
    const action = browserActAction({
      tabId: input.tabId,
      action: input.action,
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    return this.dispatchAction(
      request,
      selected.view,
      action,
      selected.concurrency,
      selected.financeSites,
    );
  }

  /** `desktop__list_files`：列一个目录（能力类别 `files`）。 */
  async listFiles(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as {
      readonly dir?: string;
      readonly glob?: string;
      readonly node?: string;
    };
    if (input.dir === undefined) return { ok: false, error: "invalid_input", extra: {} };
    const selected = await this.select("files", input.node, request.boundNodeId);
    if (!selected.ok) return selected;
    const action = listFilesAction({
      dir: input.dir,
      ...(input.glob === undefined ? {} : { glob: input.glob }),
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    return this.dispatchAction(request, selected.view, action, selected.concurrency, []);
  }

  /** `desktop__read_file`：按行分页读一个文本文件。 */
  async readFile(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as {
      readonly path?: string;
      readonly offset?: number;
      readonly limit?: number;
      readonly node?: string;
    };
    if (input.path === undefined) return { ok: false, error: "invalid_input", extra: {} };
    const selected = await this.select("files", input.node, request.boundNodeId);
    if (!selected.ok) return selected;
    const action = readFileAction({
      path: input.path,
      ...(input.offset === undefined ? {} : { offset: input.offset }),
      ...(input.limit === undefined ? {} : { limit: input.limit }),
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    return this.dispatchAction(request, selected.view, action, selected.concurrency, []);
  }

  /** `desktop__write_file`：覆盖写一个文本文件；> 1 MB（UTF-8）当场回 `file_too_large`，不下发。 */
  async writeFile(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as {
      readonly path?: string;
      readonly content?: string;
      readonly node?: string;
    };
    if (input.path === undefined || input.content === undefined)
      return { ok: false, error: "invalid_input", extra: {} };
    const sizeBytes = desktopWriteBytes(input.content);
    if (sizeBytes > DESKTOP_WRITE_MAX_BYTES)
      return {
        ok: false,
        error: "file_too_large",
        extra: { sizeBytes, limitBytes: DESKTOP_WRITE_MAX_BYTES },
      };
    const selected = await this.select("files", input.node, request.boundNodeId);
    if (!selected.ok) return selected;
    const action = writeFileAction({
      path: input.path,
      content: input.content,
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    return this.dispatchAction(request, selected.view, action, selected.concurrency, []);
  }

  /**
   * `desktop__copy_to_computer`（SIGLA-2257，规格 §3.1 / §5.3，ADR-0261 §3）：本机文件直接落到云电脑 `/workspace/uploads/`，
   * 字节不经过模型上下文。执行器读出字节后经 `copy_chunk` 分片传来，`result` 收口时 DO 交给上传落盘入口（待机暂存、重名加序号）。
   * 另需 `bot.computer` 权益（ADR-0266 §3）：没权益回 `computer_unavailable`，落盘失败照一期回码。
   */
  async copyToComputer(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as { readonly path?: string; readonly node?: string };
    if (input.path === undefined) return { ok: false, error: "invalid_input", extra: {} };
    const selected = await this.select("files", input.node, request.boundNodeId);
    if (!selected.ok) return selected;
    const action = copyToComputerAction({
      path: input.path,
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    return this.dispatchAction(request, selected.view, action, selected.concurrency, []);
  }

  /**
   * `desktop__run`（SIGLA-2255，规格 §5.4）：在用户的 Mac 上跑一条前台命令（能力类别 `shell`）。
   * 超时是执行器的事（缺省 120 s、最大 600 s，从真正开跑算）；DO 只把 `timeoutSec` 写进结构化动作，确认窗与执行器看到同一份。
   */
  async run(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as {
      readonly command?: string;
      readonly cwd?: string;
      readonly timeoutSec?: number;
      readonly background?: boolean;
      readonly node?: string;
    };
    if (input.command === undefined) return { ok: false, error: "invalid_input", extra: {} };
    if (input.background === true) return this.runBackground(request, input.command, input);
    if (
      input.timeoutSec !== undefined &&
      (!Number.isSafeInteger(input.timeoutSec) ||
        input.timeoutSec < 1 ||
        input.timeoutSec > DESKTOP_COMMAND_MAX_TIMEOUT_SEC)
    )
      return { ok: false, error: "invalid_input", extra: {} };
    const selected = await this.select("shell", input.node, request.boundNodeId);
    if (!selected.ok) return selected;
    const action = runAction({
      command: input.command,
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
      // 缺省值写进结构化动作：确认窗看到的就是执行器会用的那一份（避免两层各取一次缺省）。
      timeoutSec: input.timeoutSec ?? DESKTOP_COMMAND_DEFAULT_TIMEOUT_SEC,
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    return this.dispatchAction(request, selected.view, action, selected.concurrency, []);
  }

  /**
   * 后台命令（SIGLA-2256，ADR-0277 §2–§5）：一次动作确认（确认窗多一行「后台运行，最长 6 小时」），放行后执行器起命令、立即回
   * `{ commandId, startedAt }`，DO 落镜像。Routine 不能起（`invalid_input`）；每台在跑满 3 条回 `desktop_busy`（DO 先按镜像判，
   * 执行器是权威、再判一次）。
   */
  private async runBackground(
    request: DesktopActionRequest,
    command: string,
    input: { readonly cwd?: string; readonly node?: string },
  ): Promise<DesktopDispatchOutcome> {
    if (request.source === "routine") return { ok: false, error: "invalid_input", extra: {} };
    const selected = await this.select("shell", input.node, request.boundNodeId);
    if (!selected.ok) return selected;
    if (this.deps.commands.runningOnNode(selected.nodeId).length >= DESKTOP_BACKGROUND_MAX_RUNNING)
      return { ok: false, error: "desktop_busy", extra: { reason: "background_limit" } };
    const action = runAction({
      command,
      ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
      background: true,
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    const outcome = await this.dispatchAction(
      request,
      selected.view,
      action,
      selected.concurrency,
      [],
    );
    if (outcome.ok && outcome.result.status === "ok") {
      const started = decodeDesktopBackgroundStarted(outcome.result.output);
      if (started !== null)
        this.deps.commands.started({
          nodeId: selected.nodeId,
          commandId: started.commandId,
          botId: request.botId,
          summary: desktopBackgroundSummary(command),
          startedAt: started.startedAt,
        });
    }
    return outcome;
  }

  /** `desktop__command_output`：读一条本 bot 起的后台命令的输出（不确认）。 */
  async commandOutput(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as {
      readonly commandId?: string;
      readonly cursor?: number;
      readonly node?: string;
    };
    if (input.commandId === undefined) return { ok: false, error: "invalid_input", extra: {} };
    if (input.cursor !== undefined && !(Number.isSafeInteger(input.cursor) && input.cursor >= 0))
      return { ok: false, error: "invalid_input", extra: {} };
    const selected = await this.selectOwned(request, input.commandId, input.node);
    if (!selected.ok) return selected;
    const action = commandOutputAction({
      commandId: input.commandId,
      ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    return this.dispatchAction(request, selected.view, action, selected.concurrency, []);
  }

  /** `desktop__command_stop`：停一条本 bot 起的后台命令（收紧，不确认）。 */
  async commandStop(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as { readonly commandId?: string; readonly node?: string };
    if (input.commandId === undefined) return { ok: false, error: "invalid_input", extra: {} };
    const selected = await this.selectOwned(request, input.commandId, input.node);
    if (!selected.ok) return selected;
    const action = commandStopAction({
      commandId: input.commandId,
      nodeId: selected.nodeId,
      toolCallId: request.toolCallId,
    });
    return this.dispatchAction(request, selected.view, action, selected.concurrency, []);
  }

  /** `desktop__command_list`：本 bot 在这台电脑上在跑与 24 h 内结束的后台命令（执行器按 `botId` 过滤）。 */
  async commandList(request: DesktopActionRequest): Promise<DesktopDispatchOutcome> {
    const input = request.input as { readonly node?: string };
    const selected = await this.select("shell", input.node, request.boundNodeId);
    if (!selected.ok) return selected;
    const action = commandListAction({ nodeId: selected.nodeId, toolCallId: request.toolCallId });
    return this.dispatchAction(request, selected.view, action, selected.concurrency, []);
  }

  /**
   * 三端电脑详情停一条后台命令（收紧，任一端，ADR-0277 §8）：发 `command_stop`，终态经 `command_finished` 回来再落镜像。
   * 已结束的回 `not_running`；离线发不到回 `desktop_offline`（命令此刻也没有人能停）。
   */
  async stopCommand(
    nodeId: string,
    commandId: string,
  ): Promise<"sent" | "not_found" | "not_running" | "desktop_offline"> {
    const record = this.deps.commands.get(nodeId, commandId);
    if (record === null) return "not_found";
    if (record.state !== "running") return "not_running";
    const sent = await this.deps.dispatch(nodeId, { type: "command_stop", commandId });
    return sent.ok ? "sent" : "desktop_offline";
  }

  /**
   * DO 侧推断的整台回收（ADR-0277 §4）：移除（`removed`）、远程关开关（`disabled`）、运维急停（`desktop_unavailable`）——执行器那边
   * 照样整组回收，但要等它重新连上才交得回执，这期间镜像不能一直显示「运行中」。这里当场记终态，并照 ADR-0277 §6「任何终态」
   * 唤起启动它的 bot 一次：带上结束原因、标明输出不可得（电脑已不可达），让 bot 告诉用户命令为何结束。之后执行器补交的同一条
   * 按幂等忽略，不会再唤起。
   */
  backgroundKilled(
    nodeId: string,
    reason: "removed" | "disabled" | "desktop_unavailable",
    nodeName: string = this.deps.views().find((view) => view.nodeId === nodeId)?.name ?? "",
  ): void {
    const endedAt = this.deps.now().toISOString();
    for (const running of this.deps.commands.runningOnNode(nodeId)) {
      const record = this.deps.commands.finish({
        nodeId,
        commandId: running.commandId,
        state: "killed",
        exitCode: null,
        killedReason: reason,
        endedAt,
      });
      if (record !== null) this.deps.onCommandFinished(record, nodeName, false);
    }
  }

  private mirrorStarted(
    nodeId: string,
    command: {
      readonly commandId: string;
      readonly botId: string;
      readonly summary: string;
      readonly startedAt: string;
    },
  ): void {
    this.deps.commands.started({
      nodeId,
      commandId: command.commandId,
      botId: command.botId,
      summary: desktopBackgroundSummary(command.summary),
      startedAt: command.startedAt,
    });
  }

  /** 电脑详情 / 线程卡用的镜像：在跑与 24 h 内结束的（更早的读时清掉）。 */
  commandsOf(nodeId: string): DesktopBackgroundCommandView[] {
    const since = new Date(
      this.deps.now().getTime() - DESKTOP_BACKGROUND_RETENTION_MS,
    ).toISOString();
    return this.deps.commands.listForNode(nodeId, since).map((record) => ({
      commandId: record.commandId,
      botId: record.botId,
      summary: record.summary,
      startedAt: record.startedAt,
      state: record.state,
      exitCode: record.exitCode,
      killedReason: record.killedReason,
      endedAt: record.endedAt,
    }));
  }

  /**
   * 读 / 停之前的归属闸（ADR-0277 §2）：镜像里没有、或不是本 bot 起的 → `command_not_found`（不下发，不让执行器替别的 bot 回内容）；
   * 传了 `node` 但这条不在那台电脑上，同样回 `command_not_found`。
   */
  private async selectOwned(
    request: DesktopActionRequest,
    commandId: string,
    node: string | undefined,
  ) {
    // 没传 `node`：按镜像定电脑（有多台电脑时不回 `node_ambiguous`，唤起的 Run 也不用猜电脑名）。
    const owned =
      node === undefined ? this.deps.commands.findForBot(request.botId, commandId) : null;
    const nodeName =
      owned === null ? node : this.deps.views().find((view) => view.nodeId === owned.nodeId)?.name;
    if (node === undefined && owned !== null && nodeName === undefined)
      return { ok: false as const, error: "command_not_found" as const, extra: {} };
    const selected = await this.select("shell", nodeName, request.boundNodeId);
    if (!selected.ok) return selected;
    const record = this.deps.commands.get(selected.nodeId, commandId);
    if (record === null || record.botId !== request.botId)
      return { ok: false as const, error: "command_not_found" as const, extra: {} };
    return selected;
  }

  /**
   * 节点来帧（`DesktopNodeService.frame` 已解码）：确认状态 → 展示帧；结果 → 结算账本并唤醒等待。
   * 返回 true = 这条帧属于动作执行（调用方不再走别的分支）。
   */
  handleFrame(nodeId: string, frame: DesktopNodeUpFrame, nodeName: string): boolean {
    switch (frame.type) {
      case "approval_request": {
        const pending = this.pending.get(frame.actionId);
        if (pending === undefined || pending.nodeId !== nodeId) return true;
        this.prune();
        pending.requestId = frame.requestId;
        this.approvals.set(frame.requestId, {
          requestId: frame.requestId,
          actionId: frame.actionId,
          nodeId,
          nodeName: pending.nodeName,
          actionHash: pending.actionHash,
          content: frame.content,
          expiresAt: frame.expiresAt,
          createdAt: this.deps.now().getTime(),
          status: "pending",
          by: null,
          byName: null,
        });
        void this.deps
          .pushApproval({ nodeId, requestId: frame.requestId, expiresAt: frame.expiresAt })
          .catch(() => {
            console.error(JSON.stringify({ event: "desktop_approval_push_failed" }));
          });
        return true;
      }
      case "confirmation_status": {
        const pending = this.pending.get(frame.actionId);
        if (pending === undefined) return false;
        const state = confirmationCardStateOf(frame.state);
        const byName =
          frame.by === "phone" && frame.approverId !== undefined
            ? this.approverName(pending.nodeId, frame.approverId)
            : null;
        if ((frame.state === "allowed" || frame.state === "denied") && frame.by !== undefined)
          pending.decidedBy = { by: frame.by, byName };
        this.closeApproval(pending, frame.state, frame.by ?? null, byName);
        if (state !== null)
          this.deps.onConfirmation({
            ...desktopConfirmationFrameOf({
              toolCallId: pending.toolCallId,
              nodeId: pending.nodeId,
              nodeName: pending.nodeName,
              state,
              by: frame.by ?? null,
              byName,
            }),
            botId: pending.botId,
          });
        const terminal = this.terminalErrorOf(frame.state);
        if (terminal !== null) {
          this.deps.actions.settle(frame.actionId);
          // 终态按「节点的错误结果」回：thinkRuntime 那层据此补确认终态卡与执行端（与收到 result 帧时同形）。
          pending.settle({ status: "error", output: { error: terminal } });
          this.forget(frame.actionId, pending);
        }
        return true;
      }
      case "result": {
        const pending = this.pending.get(frame.actionId);
        // `copy_to_computer`：字节先随分片到齐，这里把小文件交给云电脑的上传落盘入口，落定后再收口。
        if (pending !== undefined && pending.category === "copy_to_computer") {
          this.settleCopy(frame, pending);
          return true;
        }
        const settled = this.deps.actions.settle(frame.actionId);
        if (pending === undefined) return settled;
        pending.settle({ status: frame.status, output: frame.output });
        this.forget(frame.actionId, pending);
        return true;
      }
      case "copy_chunk": {
        this.appendCopyChunk(nodeId, frame);
        return true;
      }
      case "command_finished": {
        // 先回执（执行器删掉本机待补交），再按镜像幂等记终态：只有第一次唤起。启动结果丢过的先按帧里的归属补行。
        void this.deps.dispatch(nodeId, {
          type: "command_finished_ack",
          commandId: frame.commandId,
        });
        if (frame.command !== undefined) this.mirrorStarted(nodeId, frame.command);
        const record = this.deps.commands.finish({
          nodeId,
          commandId: frame.commandId,
          state: frame.state,
          exitCode: frame.exitCode ?? null,
          killedReason: frame.killedReason ?? null,
          endedAt: frame.endedAt,
        });
        if (record !== null) this.deps.onCommandFinished(record, nodeName, true);
        return true;
      }
      case "hello": {
        // 在跑的后台命令：启动结果丢过的补镜像行（已有的不动）。
        for (const command of frame.background) this.mirrorStarted(nodeId, command);
        // 断线期间完成的结果补交：只结账上已有的行，不重发（§2）。
        for (const item of frame.inflight) {
          const pending = this.pending.get(item.actionId);
          this.deps.actions.settle(item.actionId);
          if (pending === undefined) continue;
          pending.settle({ status: item.status, output: item.output });
          this.forget(item.actionId, pending);
        }
        return frame.inflight.length > 0;
      }
      default:
        return false;
    }
  }

  /**
   * 收一片 `copy_to_computer` 字节（SIGLA-2257）：只认在等结果的同一台电脑上的复制动作，`index` 必须从 0 递增；
   * 拼装总量超过 25 MB 即停收，收口时回 `file_too_large`。未知 / 乱序分片丢弃（不猜）。
   */
  private appendCopyChunk(
    nodeId: string,
    frame: Extract<DesktopNodeUpFrame, { type: "copy_chunk" }>,
  ): void {
    const pending = this.pending.get(frame.actionId);
    if (
      pending === undefined ||
      pending.nodeId !== nodeId ||
      pending.category !== "copy_to_computer"
    )
      return;
    const assembly = this.copies.get(frame.actionId) ?? {
      nodeId,
      nextIndex: 0,
      size: 0,
      parts: [],
      overflow: false,
    };
    this.copies.set(frame.actionId, assembly);
    if (assembly.overflow || frame.index !== assembly.nextIndex) return;
    const bytes = decodeBase64Bytes(frame.data);
    if (bytes === null || bytes.byteLength > DESKTOP_COPY_CHUNK_BYTES) return;
    assembly.nextIndex += 1;
    if (assembly.size + bytes.byteLength > DESKTOP_COPY_MAX_BYTES) {
      assembly.overflow = true;
      assembly.parts.length = 0;
      return;
    }
    assembly.size += bytes.byteLength;
    assembly.parts.push(bytes);
  }

  /** `copy_to_computer` 的 `result`：先拼字节，再交给云电脑的上传落盘（不阻塞帧处理，工具调用在等 promise）。 */
  private settleCopy(
    frame: Extract<DesktopNodeUpFrame, { type: "result" }>,
    pending: PendingAction,
  ): void {
    const assembly = this.copies.get(frame.actionId);
    this.copies.delete(frame.actionId);
    if (frame.status !== "ok") {
      this.deps.actions.settle(frame.actionId);
      pending.settle({ status: frame.status, output: frame.output });
      this.forget(frame.actionId, pending);
      return;
    }
    const read = decodeDesktopFileCopyRead(frame.output);
    const copy = this.deps.copyToComputer;
    const overflow = assembly?.overflow === true;
    if (overflow) {
      this.deps.actions.settle(frame.actionId);
      pending.settle({
        status: "error",
        output: { error: "file_too_large", limitBytes: DESKTOP_COPY_MAX_BYTES },
      });
      this.forget(frame.actionId, pending);
      return;
    }
    // 分片必须与执行器读到的字节数一致；0 字节没有内容可复制（R2 暂存会丢掉空对象）。
    if (
      read === null ||
      copy === undefined ||
      read.sizeBytes === 0 ||
      assembly === undefined ||
      assembly.size !== read.sizeBytes
    ) {
      this.deps.actions.settle(frame.actionId);
      pending.settle({
        status: "error",
        output: { error: read?.sizeBytes === 0 ? "invalid_input" : "internal" },
      });
      this.forget(frame.actionId, pending);
      return;
    }
    void this.uploadCopy(frame.actionId, pending, read.path, read.sizeBytes, assembly, copy);
  }

  /** 拼好的字节 → 云电脑上传落盘入口；结果映射成 `desktop` 的码（落盘后配额照 ADR-0255 由云电脑侧扣）。 */
  private async uploadCopy(
    actionId: string,
    pending: PendingAction,
    path: string,
    sizeBytes: number,
    assembly: CopyAssembly,
    copy: NonNullable<DesktopActionServiceDeps["copyToComputer"]>,
  ): Promise<void> {
    const bytes = new Uint8Array(sizeBytes);
    let offset = 0;
    for (const part of assembly.parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    let outcome: Awaited<ReturnType<typeof copy>>;
    try {
      outcome = await copy({ botId: pending.botId, fileName: path, bytes: bytes.buffer });
    } catch {
      outcome = { ok: false, error: "internal" };
    }
    this.deps.actions.settle(actionId);
    // 上传期间已超时 / 被取消：账已结，丢弃这次结果（不重发、不二次收口）。
    if (this.pending.get(actionId) !== pending) return;
    pending.settle(
      outcome.ok
        ? { status: "ok", output: { path, computerPath: outcome.path, sizeBytes } }
        : outcome.error === "too_large"
          ? {
              status: "error",
              output: { error: "file_too_large", sizeBytes, limitBytes: outcome.limitBytes },
            }
          : {
              status: "error",
              output: {
                error: outcome.error === "unavailable" ? "computer_unavailable" : "internal",
              },
            },
    );
    this.forget(actionId, pending);
  }

  /** 手机批准卡（`GET /desktop-approvals/:requestId`）：不存在 / 已清掉 → null。 */
  approvalView(sessionId: string, requestId: string): DesktopApprovalRequestView | null {
    this.prune();
    const record = this.approvals.get(requestId);
    if (record === undefined) return null;
    const approver = this.deps.approverOfSession(record.nodeId, sessionId);
    return {
      requestId: record.requestId,
      nodeId: record.nodeId,
      nodeName: record.nodeName,
      actionHash: record.actionHash,
      content: { ...record.content, userIntent: record.content.userIntent ?? null },
      expiresAt: record.expiresAt,
      status:
        record.status === "pending" && !desktopApprovalOpen(record, this.deps.now())
          ? "closed"
          : record.status,
      by: record.by,
      byName: record.byName,
      approverId: approver?.approverId ?? null,
    };
  }

  /**
   * 手机提交批准 / 拒绝（规格 §4.4）：DO 只认手机会话、只认这台电脑上属于这条会话的审批手机，然后原样转给电脑——
   * 验签、比对 `actionHash`、时间窗与 `requestId` 一次性都在执行器（DO 不是批准的权威）。
   */
  async submitApproval(input: {
    readonly client: string;
    readonly sessionId: string;
    readonly requestId: string;
    readonly approverId: string;
    readonly decision: "allow_once" | "deny";
    readonly ts: number;
    readonly signature: string;
  }): Promise<SubmitApprovalResult> {
    if (input.client !== "mobile") return "phone_required";
    const record = this.approvals.get(input.requestId);
    if (record === undefined) return "not_found";
    const approver = this.deps.approverOfSession(record.nodeId, input.sessionId);
    if (approver === null || approver.approverId !== input.approverId) return "not_approver";
    if (!desktopApprovalOpen(record, this.deps.now())) return "resolved";
    const sent = await this.deps.dispatch(record.nodeId, {
      type: "approval",
      actionId: record.actionId,
      requestId: record.requestId,
      approverId: input.approverId,
      actionHash: record.actionHash,
      decision: input.decision,
      ts: input.ts,
      signature: input.signature,
    });
    return sent.ok ? "accepted" : "desktop_offline";
  }

  /**
   * 用户点 Stop：这条 Run 还在等结果的调用当场停（§5.4「Run 取消时整组回收」）。执行器收到 `cancel` 后整组
   * SIGTERM → 5 s → SIGKILL；挂着的工具调用立刻收成 `desktop_stopped`，不拖到 5 分钟超时。
   */
  async cancelRun(runId: string): Promise<void> {
    const inFlight = [...this.pending].filter(([, pending]) => pending.runId === runId);
    await Promise.all(
      inFlight.map(async ([actionId, pending]) => {
        await this.deps.dispatch(pending.nodeId, { type: "cancel", actionId });
        this.deps.actions.settle(actionId);
        pending.settle({ error: "desktop_stopped" });
        this.forget(actionId, pending);
      }),
    );
  }

  /**
   * Run 结束：通知它下发到过的电脑收尾（关掉为它新开的标签，§5.1）；还在跑的调用同上停掉。
   * 尽力而为——电脑离线就算了，标签留给用户、命令等执行器自己收尾。
   */
  async runEnded(runId: string): Promise<void> {
    await this.cancelRun(runId);
    const nodes = this.runNodes.get(runId);
    if (nodes === undefined) return;
    this.runNodes.delete(runId);
    await Promise.all(
      [...nodes].map((nodeId) => this.deps.dispatch(nodeId, { type: "run_finished", runId })),
    );
  }

  /** 节点被移除（含父会话结束）：在途账本落 `unresolved`，挂着的调用当场回 `desktop_stopped`。 */
  nodeRemoved(nodeId: string, nodeName = ""): void {
    this.deps.actions.unresolvedForNode(nodeId);
    for (const [actionId, assembly] of this.copies)
      if (assembly.nodeId === nodeId) this.copies.delete(actionId);
    // 电脑被移除 / 父会话结束：执行器那边整组回收（`removed`），但它再也连不上来交回执。节点行已删，名字由调用方带来。
    this.backgroundKilled(nodeId, "removed", nodeName);
    for (const [actionId, pending] of this.pending) {
      if (pending.nodeId !== nodeId) continue;
      pending.settle({ error: "desktop_stopped" });
      this.forget(actionId, pending);
    }
  }

  /** 在途条数（测试 / 诊断用）。 */
  inFlight(nodeId: string): number {
    return this.deps.actions.countInFlight(nodeId);
  }

  /**
   * 选电脑 + 能力 / 并发闸（§3.2–§3.4 / §6）：
   * - 至少一台开着开关才有包（可见性另由注册表判，这里只兜底）；
   * - 候选不含离线 / 能力停用，但这两项在调用时回码，不改候选；
   * - Routine 来源传了 `boundNodeId`：候选收窄到绑定的那一台（ADR-0267 §2 / ADR-0274 §9）。
   */
  private async select(
    capability: DesktopCapability,
    requested: string | undefined,
    boundNodeId?: string,
  ): Promise<
    | {
        readonly ok: true;
        readonly nodeId: string;
        readonly name: string;
        readonly view: DesktopNodeView;
        readonly concurrency: number;
        readonly financeSites: readonly string[];
      }
    | {
        readonly ok: false;
        readonly error: DesktopErrorCode;
        readonly extra: Readonly<Record<string, unknown>>;
      }
  > {
    const config = await this.deps.config();
    if (!config.enabled) return { ok: false, error: "desktop_unavailable", extra: {} };
    // 驱逐 / 重启后等不到结果的旧行先收成 unresolved，别让它们永久占着该电脑的在途名额。
    this.deps.actions.expireDispatched(
      new Date(
        this.deps.now().getTime() - (this.deps.timeoutMs ?? DESKTOP_ACTION_TIMEOUT_MS),
      ).toISOString(),
    );
    const selection = selectDesktopNode(this.deps.views(), requested, boundNodeId);
    if (!selection.ok)
      return { ok: false, error: selection.error, extra: { candidates: selection.candidates } };
    const view = selection.node;
    if (!view.online)
      return {
        ok: false,
        error: "desktop_offline",
        extra: { name: view.name, lastSeenAt: view.lastSeenAt },
      };
    if (config.disabledCapabilities.includes(capability))
      return { ok: false, error: "capability_unavailable", extra: { capability } };
    return {
      ok: true,
      nodeId: view.nodeId,
      name: view.name,
      view,
      concurrency: config.nodeConcurrency,
      financeSites: config.financeSites,
    };
  }

  /** 落账 → 挂等待 → 下发；下发失败就撤账并回码。 */
  private async dispatchAction(
    request: DesktopActionRequest,
    view: DesktopNodeView,
    action: DesktopAction,
    concurrency: number,
    financeSites: readonly string[],
  ): Promise<DesktopDispatchOutcome> {
    const actionId = this.deps.newId();
    const actionHash = await desktopActionHash(action);
    // 并发闸与落账在同一个同步块里判（中间不 await）：同时来的第三条不会都判成「还有空位」（每台至多 2 条，§6）。
    // Routine 来源另有子上限：每台至多 1 条，保证聊天至少还有 1 条可用（ADR-0267 §7）。
    if (this.deps.actions.countInFlight(action.nodeId) >= concurrency)
      return { ok: false, error: "desktop_busy", extra: {} };
    if (
      request.source === "routine" &&
      this.deps.actions.countInFlight(action.nodeId, "routine") >= 1
    )
      return { ok: false, error: "desktop_busy", extra: {} };
    this.deps.actions.dispatch({
      actionId,
      nodeId: action.nodeId,
      toolCallId: request.toolCallId,
      actionHash,
      source: request.source ?? "user",
    });
    let resolve!: (value: DesktopActionResult | { readonly error: DesktopErrorCode }) => void;
    const result = new Promise<DesktopActionResult | { readonly error: DesktopErrorCode }>(
      (settle) => {
        resolve = settle;
      },
    );
    const pending: PendingAction = {
      botId: request.botId,
      nodeId: action.nodeId,
      nodeName: view.name,
      runId: request.runId,
      toolCallId: request.toolCallId,
      actionHash,
      category: action.category,
      requestId: null,
      decidedBy: null,
      settle: resolve,
      timer: setTimeout(() => {
        this.deps.actions.settle(actionId);
        resolve({ error: "confirmation_timeout" });
        this.forget(actionId, pending);
      }, this.deps.timeoutMs ?? DESKTOP_ACTION_TIMEOUT_MS),
    };
    this.pending.set(actionId, pending);
    const runNodes = this.runNodes.get(request.runId) ?? new Set<string>();
    runNodes.add(action.nodeId);
    this.runNodes.set(request.runId, runNodes);
    const dispatched = await this.deps.dispatch(action.nodeId, {
      type: "dispatch",
      actionId,
      toolCallId: request.toolCallId,
      runId: request.runId,
      botId: request.botId,
      // Routine 来源在执行器侧直接推手机（不弹电脑上的确认窗，ADR-0267 §2 / ADR-0274 §9）。
      ...(request.source === undefined ? {} : { source: request.source }),
      ...(request.context === undefined ? {} : { context: request.context }),
      policy: { financeSites: [...financeSites] },
      deadline: new Date(
        this.deps.now().getTime() + (this.deps.timeoutMs ?? DESKTOP_ACTION_TIMEOUT_MS),
      ).toISOString(),
      action: { ...action, actionHash },
    });
    if (!dispatched.ok) {
      this.deps.actions.unresolve(actionId);
      this.forget(actionId, pending);
      return {
        ok: false,
        error:
          dispatched.error === "desktop_unavailable" || dispatched.error === "session_unavailable"
            ? "desktop_unavailable"
            : "desktop_offline",
        extra:
          dispatched.error === "desktop_offline" || dispatched.error === "node_removed"
            ? { name: view.name, lastSeenAt: view.lastSeenAt }
            : {},
      };
    }
    const settledResult = await result;
    if ("error" in settledResult) return { ok: false, error: settledResult.error, extra: {} };
    return {
      ok: true,
      node: { nodeId: action.nodeId, name: view.name },
      result: settledResult,
      decidedBy: pending.decidedBy,
    };
  }

  private forget(actionId: string, pending: PendingAction): void {
    clearTimeout(pending.timer);
    this.pending.delete(actionId);
    this.copies.delete(actionId);
    // 结果已回 / 超时 / 移除：手机上那张批准卡不再可批（其余端的提示随即关闭，§4.2）。
    this.closeApproval(pending, "stopped", null, null);
  }

  /** 确认在某一端有了结论 → 手机批准卡跟着落定（`pending` / `trusted` 不动它）。 */
  private closeApproval(
    pending: PendingAction,
    state: "pending" | "allowed" | "denied" | "timeout" | "user_away" | "trusted" | "stopped",
    by: "desktop" | "phone" | null,
    byName: string | null,
  ): void {
    const status = desktopApprovalStatusOf(state);
    if (pending.requestId === null || status === null) return;
    const record = this.approvals.get(pending.requestId);
    if (record === undefined || record.status !== "pending") return;
    record.status = status;
    record.by = status === "closed" ? null : by;
    record.byName = byName;
  }

  private approverName(nodeId: string, approverId: string): string | null {
    const view = this.deps.views().find((node) => node.nodeId === nodeId);
    return view?.approvers.find((item) => item.approverId === approverId)?.deviceName ?? null;
  }

  /** 清掉过期的批准请求（DO 内存态，量很小）。 */
  private prune(): void {
    const cutoff = this.deps.now().getTime() - APPROVAL_RETENTION_MS;
    for (const [requestId, record] of this.approvals)
      if (record.createdAt < cutoff) this.approvals.delete(requestId);
  }

  private terminalErrorOf(
    state: "pending" | "allowed" | "denied" | "timeout" | "user_away" | "trusted" | "stopped",
  ): DesktopErrorCode | null {
    switch (state) {
      case "denied":
        return "confirmation_denied";
      case "timeout":
        return "confirmation_timeout";
      case "user_away":
        return "user_away";
      case "stopped":
        return "desktop_stopped";
      default:
        return null;
    }
  }

  /** 账本行状态（测试断言补交不重复用）。 */
  ledgerState(actionId: string): DesktopActionState | null {
    return this.deps.actions.get(actionId)?.state ?? null;
  }
}

/** 分片的 base64 → 字节；不是合法 base64 → null（NDJSON 之外没有别的编码）。 */
function decodeBase64Bytes(text: string): Uint8Array | null {
  try {
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}
