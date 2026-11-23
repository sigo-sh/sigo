import { DESKTOP_COPY_CHUNK_BYTES } from "@sigla/execution-target/contract";
import {
  DESKTOP_APPROVAL_SKEW_MS,
  DESKTOP_APPROVER_PAIRING_TTL_MS,
  DESKTOP_APPROVERS_MAX,
  DESKTOP_BACKGROUND_MAX_RUNNING,
  DESKTOP_COMMAND_DEFAULT_TIMEOUT_SEC,
  DESKTOP_COPY_MAX_BYTES,
  desktopApproverIdOf,
  desktopConfirmationEvent,
  desktopConfirmationWakeAt,
  desktopElementText,
  desktopProtectedPathMatch,
  desktopWritePreview,
  encodeDesktopApproverPairingCode,
  financeSiteMatch,
  isDesktopApproverPublicKey,
  newDesktopApproverPairingKey,
  startDesktopConfirmation,
  verifyDesktopApprovalSignature,
  verifyDesktopApproverPairingMac,
  type DesktopApprovalContent,
  type DesktopApproverPairingOutcome,
  type DesktopBackgroundKilledReason,
  type DesktopBackgroundStoppedBy,
  type DesktopConfirmationEffect,
  type DesktopConfirmationRoute,
  type DesktopConfirmationRouteEvent,
  type DesktopNodeDownFrame,
  type DesktopNodeMirror,
  type DesktopNodeUpFrame,
} from "@sigla/execution-target/server";

import type { CanaryVerdict } from "../sandbox/canary";
import type { SandboxRunResult } from "../sandbox/sandboxLauncher";
import type {
  AddApproverVerdict,
  ApproverPairingCode,
  ConfirmRequestContent,
  ConfirmVerdict,
  LocalAuthorization,
  PendingIncident,
} from "../shared/executorChannel";
import type {
  BackgroundFinished,
  BackgroundPort,
  CommandsPort,
  FilesPort,
  MainPort,
  RelayActResult,
  RelayFailure,
  RelayPort,
  RelayReadResult,
  RelayScreenshotResult,
  RelayTabsResult,
} from "./ports";
import {
  isBackgroundQuery,
  isCopyAction,
  isFileAction,
  isPathAction,
  verifyAction,
  type VerifiedAction,
  type VerifiedBackgroundQuery,
  type VerifiedCopyAction,
  type VerifiedFileAction,
  type VerifiedPathAction,
} from "./verifiedAction";

/**
 * 执行器核心（规格 `docs/bot/desktop-node.md` §2 / §4 / §5.1，SIGLA-2242 接缝 C）：只由节点线协议帧驱动。
 *
 * 一个 `dispatch` 的流程：验结构化动作（类别 / 节点 / 工具调用 / `actionHash` 逐字节重算）→ 本机开关 → 扩展在不在 →
 * **`browser_act` 先判 H1**（资金类网站 / 浏览器内部页命中即回 `blocked_finance_site`，不弹确认）；文件三件先看金丝雀
 *（没过回 `capability_unavailable`）再做 **H2 预判**（helper 在沙箱里 realpath，命中黑名单 / 沙箱 `EPERM` 回
 * `blocked_protected_path`，不弹确认，SIGLA-2254）→ 信任则直接执行，
 * 否则按确认路由（`desktopConfirmationRoute`，§4.2）：未锁先弹电脑、20 s 没人点推所有审批手机；锁屏直接推手机；
 * 先到的结论生效，总等 5 分钟 → 经 relay 执行 → `result`。断线期间产生的结果攒着，下次 `hello` 的 `inflight` 补交
 * （DO 只结账上已有的行，不重发）。
 *
 * 🔒 放宽结论只认两处：main 的 `confirm` 回执（加固确认窗硬件点击），或手机的批准——执行器自己验五项（公钥在列表 /
 * 签名有效 / `actionHash` 等于即将执行的动作 / `ts` ±120 s / `requestId` 未用过），任一不过不执行、发事故
 * `approval_signature_invalid`，继续等其他端或超时。收紧（`trust_off` / 托盘停止）当场生效。
 */

export type ResultFrame = Extract<DesktopNodeUpFrame, { type: "result" }>;

export interface UpLink {
  /** 发出去了返回 true；没连着返回 false（调用方自己决定攒不攒）。 */
  send(frame: DesktopNodeUpFrame): boolean;
}

export interface ExecutorCoreOptions {
  readonly nodeId: string;
  readonly appVersion: string;
  readonly authorization: LocalAuthorization;
  readonly pendingIncidents: readonly PendingIncident[];
  readonly main: MainPort;
  readonly relay: RelayPort;
  /** 文件三件的沙箱启动器；没有（非 macOS / 没装好）= `files` 不可用。 */
  readonly files?: FilesPort | null;
  /** 前台命令的沙箱启动器；没有 = `shell` 不可用。 */
  readonly commands?: CommandsPort | null;
  /** 后台命令（SIGLA-2256）：落盘日志与生命周期；没有 = 后台命令不可用（`shell` 停用同回 `capability_unavailable`）。 */
  readonly background?: BackgroundPort | null;
  readonly link: UpLink;
  readonly now?: () => number;
  /** 确认路由的定时器（转推 / 到期）；测试里换成手动时钟。回取消函数。 */
  readonly schedule?: (run: () => void, delayMs: number) => () => void;
  /** 零内容遥测的系统版本（§9）。 */
  readonly osVersion?: string;
  readonly newRequestId?: () => string;
  /** 一次性扫码密钥 `k`（测试里固定）。 */
  readonly newPairingKey?: () => string;
}

/** 正在显示的「添加审批手机」二维码（规格 §4.4）：一次只有一个，新的顶掉旧的。 */
type PendingPairing = { readonly k: string; readonly expiresAt: number };

type Running = {
  readonly actionId: string;
  /** 本次动作的 `actionHash`（已逐字节重算过）：手机签的必须是它。 */
  readonly actionHash: string;
  /** 发起它的 Run：`run_finished` / DO 取消时按它收尾。 */
  readonly runId: string | null;
  /** 前台命令：停止时 abort，让沙箱启动器整组回收并把已产生的输出交上来。 */
  readonly command: boolean;
  readonly abort: AbortController;
  confirmRequestId: string | null;
  /** 确认中的由 main 关成 `stopped`；执行中的由核心回 `desktop_stopped`。 */
  phase: "confirming" | "executing";
  /** 托盘停止 / DO 取消后作废：迟到的执行结果不再上交。 */
  stopped: boolean;
  /** 确认路由（未信任时才有）。 */
  confirmation: Confirming | null;
};

/** 一次确认的进行态：路由状态 + 定时器 + 等结论的回调。 */
type Confirming = {
  route: DesktopConfirmationRoute;
  readonly content: ConfirmRequestContent;
  cancelTimer: (() => void) | null;
  settle: ((resolution: Resolution) => void) | null;
  /** 手机批准生效时是哪部审批手机。 */
  approverId: string | null;
};

/** 确认的最终结论（路由给的 4 种 + 停止 / 不可用 / 被取消）。 */
type Resolution =
  | {
      readonly kind: "route";
      readonly outcome: "allowed" | "denied" | "timeout" | "user_away";
      readonly by: "desktop" | "phone" | null;
    }
  | { readonly kind: "stopped" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "cancelled" };

/** 手机批准没过五项校验的原因（遥测 `reason`，不含内容）。 */
type ApprovalRejection =
  "approver_unknown" | "signature_invalid" | "action_mismatch" | "stale" | "request_reused";

/** 已用过的 `requestId` 记多少个（一次确认一个，够防重放）。 */
const USED_REQUEST_IDS_MAX = 1_000;

function defaultSchedule(run: () => void, delayMs: number): () => void {
  const timer = setTimeout(run, delayMs);
  return () => clearTimeout(timer);
}

/** 确认窗的展示内容 → 推给手机的那份（同一份结构化动作，§4.3）。 */
function approvalContentOf(content: ConfirmRequestContent): DesktopApprovalContent {
  return {
    botName: content.botName,
    ...(content.userIntent === "" ? {} : { userIntent: content.userIntent }),
    category: content.category,
    fields: content.fields.slice(0, 8).map(({ kind, value }) => ({
      kind,
      value: value.length > 4_000 ? value.slice(0, 4_000) : value,
    })),
    tainted: content.tainted,
    background: content.background,
  };
}

/** 审计只记 host + path（去掉 query 与 fragment），不记页面内容（ADR-0271 §3）。 */
function auditTarget(url: string): { readonly target?: string } {
  try {
    const parsed = new URL(url);
    return { target: `${parsed.host}${parsed.pathname}` };
  } catch {
    return {};
  }
}

/** 扩展回来的错误 → 结果帧的 output（`blocked_finance_site` 带 reason / host，§7）。 */
function failureOutput(failure: RelayFailure): Record<string, unknown> {
  return failure.error === "blocked_finance_site"
    ? { error: failure.error, reason: failure.reason, host: failure.host }
    : { error: failure.error };
}

/** 文件类审计：只记路径（ADR-0271 §3「文件记路径」），不记内容。 */
function fileTarget(action: VerifiedPathAction, resolved: string | null): string {
  return resolved ?? (action.category === "list_files" ? action.dir : action.path);
}

/** helper 的结果 → 结果帧（沙箱起不来按这一类停用回码）。 */
function fileResultOf(run: SandboxRunResult): { status: "ok" | "error"; output: unknown } {
  switch (run.kind) {
    case "ok":
      return { status: "ok", output: run.result };
    case "error":
      return { status: "error", output: { ...run.extra, error: run.error } };
    case "unavailable":
      return { status: "error", output: { error: "capability_unavailable", capability: "files" } };
  }
}

/** 预判结论：命中黑名单 / 沙箱不可用，或带上 realpath 与是否已存在（确认窗显示）。 */
type FilePrejudge =
  | { readonly kind: "blocked" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ok"; readonly path: string | null; readonly exists: boolean | null };

/** 命令 cwd 的预判（§5.4「cwd 缺省 ~，预判同 H2」）：命中黑名单 / 沙箱不可用 / 目录不存在。 */
type CommandPrejudge =
  | { readonly kind: "blocked" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "path_not_found" }
  | { readonly kind: "ok"; readonly cwd: string };

export class ExecutorCore {
  private authorization: LocalAuthorization;
  private pendingIncidents: readonly PendingIncident[];
  /** 断线期间完成的结果（key = actionId），下一次 `hello` 补交。 */
  private readonly unsent = new Map<string, ResultFrame>();
  private readonly running = new Map<string, Running>();
  private readonly options: ExecutorCoreOptions;
  private readonly now: () => number;
  private readonly newRequestId: () => string;
  private pairing: PendingPairing | null = null;
  private readonly schedule: (run: () => void, delayMs: number) => () => void;
  /** 手机批准用过的 `requestId`（防重放）。 */
  private readonly usedRequestIds = new Set<string>();
  /** 金丝雀结论（启动时跑一次；跑完前文件调用等它）。 */
  private canary: CanaryVerdict | null = null;
  private readonly canaryReady: Promise<CanaryVerdict>;
  private resolveCanary!: (verdict: CanaryVerdict) => void;
  /** 没送出去的零内容信号（金丝雀），下次连上补发。 */
  private pendingSignals: Extract<DesktopNodeUpFrame, { type: "telemetry" }>["signals"] = [];
  /** 同一节点前台命令串行（§5.4）：一条跑完才轮到下一条。 */
  private commandQueue: Promise<void> = Promise.resolve();

  constructor(options: ExecutorCoreOptions) {
    this.options = options;
    this.authorization = options.authorization;
    this.pendingIncidents = options.pendingIncidents;
    this.now = options.now ?? Date.now;
    this.newRequestId = options.newRequestId ?? (() => crypto.randomUUID());
    this.schedule = options.schedule ?? defaultSchedule;
    this.canaryReady = new Promise((resolve) => {
      this.resolveCanary = resolve;
    });
    // 没有沙箱启动器（非 macOS / 原生件缺失）：等同沙箱起不来。
    if ((options.files ?? null) === null)
      this.setCanary({ state: "unavailable", reason: "launcher_missing" });
    // 后台命令（ADR-0277 §6 / §8）：终态立即交 DO（离线缓存到 DO 回执）；在跑清单交 main（托盘 / 阻止睡眠 / 崩溃回收）。
    const background = options.background ?? null;
    if (background !== null) {
      background.onFinished((finished) => {
        this.options.main.audit({
          at: new Date(this.now()).toISOString(),
          event: "background",
          category: "run",
          commandId: finished.commandId,
          outcome: finished.state === "exited" ? "background_exited" : "background_killed",
          ...(finished.killedReason === null ? {} : { target: finished.killedReason }),
        });
        this.sendFinished(finished);
      });
      background.onRunningChange((running) => this.options.main.background(running));
    }
  }

  /** 后台命令的终态 → DO（`command_finished`）。没连着就留在本机，下次 `hello` 后补交；DO 回执后才算交出去。 */
  private sendFinished(finished: BackgroundFinished): void {
    this.options.link.send({
      type: "command_finished",
      commandId: finished.commandId,
      state: finished.state,
      ...(finished.exitCode === null ? {} : { exitCode: finished.exitCode }),
      ...(finished.killedReason === null ? {} : { killedReason: finished.killedReason }),
      endedAt: finished.endedAt,
      command: {
        commandId: finished.commandId,
        botId: finished.botId,
        summary: finished.summary,
        startedAt: finished.startedAt,
      },
    });
  }

  /**
   * 托盘停后台命令（一条或全部，ADR-0277 §8）：收紧、不确认。托盘原有的「停止」不碰后台命令。
   */
  stopBackground(commandId: string | null): void {
    const background = this.options.background ?? null;
    if (background === null) return;
    const ids =
      commandId === null ? background.running().map((item) => item.commandId) : [commandId];
    for (const id of ids) void this.stopBackgroundCommand(id, "desktop", null);
  }

  /**
   * 生命周期回收（ADR-0277 §4）：关开关（`disabled`）、移除 / 父会话结束（`removed`）、运维急停与停用 `shell`。原因分别记；
   * 回收完才 resolve（main 关执行器前等它，等不到的由 main 按 pgid 兜底）。
   */
  shutdownBackground(
    reason: Exclude<DesktopBackgroundKilledReason, "stopped" | "max_duration" | "app_quit">,
  ): Promise<void> {
    return (this.options.background ?? null)?.stopAll(reason) ?? Promise.resolve();
  }

  private async stopBackgroundCommand(
    commandId: string,
    by: DesktopBackgroundStoppedBy,
    botId: string | null,
  ) {
    const background = this.options.background ?? null;
    if (background === null) return null;
    const stopped = await background.stop(commandId, by, botId);
    if (stopped !== null)
      this.options.main.audit({
        at: new Date(this.now()).toISOString(),
        event: "background",
        category: "run",
        commandId,
        outcome: "background_stop_requested",
        side: by,
      });
    return stopped;
  }

  /**
   * 金丝雀结论（规格 §5.2 / §9）：没过 = 停用 `files`（命令切片同样停用 `shell`），浏览器照常；`breach` 记事故、
   * `unavailable` 记健康信号，都经零内容遥测上报。本机审计由执行器入口在跑完时直接写（连不上 DO 也留痕）。只认第一次结论。
   */
  setCanary(verdict: CanaryVerdict): void {
    if (this.canary !== null) return;
    this.canary = verdict;
    this.resolveCanary(verdict);
    if (verdict.state !== "ok") {
      const code = verdict.state === "breach" ? "canary_breach" : "canary_unavailable";
      this.pendingSignals = [
        ...this.pendingSignals,
        {
          category: verdict.state === "breach" ? "incident" : "health",
          code,
          reason: verdict.reason,
          capability: "files",
        },
      ];
    }
    this.options.link.send({ type: "mirror", mirror: this.mirror() });
    this.flushSignals();
  }

  private flushSignals(): void {
    if (this.pendingSignals.length === 0) return;
    const sent = this.options.link.send({
      type: "telemetry",
      appVersion: this.options.appVersion,
      osVersion: this.options.osVersion ?? "unknown",
      signals: this.pendingSignals,
    });
    if (sent) this.pendingSignals = [];
  }

  /** 本机授权的镜像（DO 只用来算可见集与三端显示）。 */
  mirror(): DesktopNodeMirror {
    return {
      enabled: this.authorization.enabled,
      trusted: this.authorization.trusted,
      approvers: this.authorization.approvers.map(({ approverId, deviceName }) => ({
        approverId,
        deviceName,
      })),
      // 浏览器能力本身没被停用；扩展没连上在调用时回 `browser_unavailable`（§5.1），不改镜像。文件 / 命令看金丝雀与
      // 沙箱启动器，没跑完不报；金丝雀失败两者一并停用（§5.2 / §5.4，SIGLA-2254 遗留项 4）。
      capabilities: {
        browser: true,
        ...(this.canary === null
          ? {}
          : { files: this.canary.state === "ok", shell: this.shellAvailable() }),
      },
    };
  }

  /** 命令能力此刻可用：金丝雀过了且沙箱启动器在（`capability_unavailable { capability: "shell" }` 的另一半）。 */
  private shellAvailable(): boolean {
    return this.canary?.state === "ok" && (this.options.commands ?? null) !== null;
  }

  /** 连上之后：先 `hello`（带补交结果），再补报待上报事故，报完让 main 清掉。 */
  onOpen(): void {
    const inflight = [...this.unsent.values()].map(({ actionId, status, output }) => ({
      actionId,
      status,
      output,
    }));
    const sent = this.options.link.send({
      type: "hello",
      appVersion: this.options.appVersion,
      mirror: this.mirror(),
      inflight,
      // 在跑的后台命令：启动结果断线丢了时 DO 据此补镜像（ADR-0277 §8）。
      background: (this.options.background?.running() ?? []).map(
        ({ commandId, botId, summary, startedAt }) => ({ commandId, botId, summary, startedAt }),
      ),
    });
    if (!sent) return;
    this.unsent.clear();
    // 断线 / 执行器重启期间结束的后台命令：补交终态（DO 按 `commandId` 幂等，回执后本机才删）。
    for (const finished of this.options.background?.undelivered() ?? [])
      this.sendFinished(finished);
    this.flushSignals();
    if (this.pendingIncidents.length === 0) return;
    const incidents = this.pendingIncidents.slice(0, 50);
    if (
      this.options.link.send({
        type: "pending_incidents",
        incidents: incidents.map(({ signal, at }) => ({ code: signal, at })),
      })
    ) {
      this.pendingIncidents = this.pendingIncidents.slice(incidents.length);
      this.options.main.incidentsReported(incidents.map(({ at }) => at));
    }
  }

  /** main 改了本机授权（开关 / 信任 / 审批手机）：当场生效并上报镜像。 */
  setAuthorization(authorization: LocalAuthorization): void {
    // 本机关开关：后台命令全部回收（`disabled`，ADR-0277 §4）；关信任不动它们。
    if (this.authorization.enabled && !authorization.enabled)
      void this.shutdownBackground("disabled");
    this.authorization = authorization;
    this.options.link.send({ type: "mirror", mirror: this.mirror() });
  }

  /** 托盘停止（§4.3 / §10.5）：当前调用作废并回 `desktop_stopped`；排队中的确认由 main 关成 `stopped`。 */
  stop(): void {
    for (const item of this.running.values()) {
      if (item.stopped) continue;
      if (item.phase === "confirming") {
        item.abort.abort();
        // 只在等手机（电脑上没弹窗，如锁屏）的确认 main 关不到：这里直接收成 stopped。
        this.settleConfirmation(item, { kind: "stopped" });
        continue;
      }
      item.stopped = true;
      item.abort.abort();
      // 前台命令：让沙箱启动器整组回收后把已产生的输出交上来（§7「命令附已产生的输出」）。
      if (item.command) continue;
      this.finish(item, { status: "error", output: { error: "desktop_stopped" } });
    }
  }

  /**
   * 「添加审批手机」第 1 步（规格 §4.4）：现生成 32 字节 `k`，回给 main 显示成二维码 `{ nodeId, nodePubKey, k }`。
   * `k` 只走屏幕与摄像头：不上报 DO、不进日志。2 分钟过期；再开一次即作废上一个。
   */
  startApproverPairing(nodePubKey: string): ApproverPairingCode {
    const k = (this.options.newPairingKey ?? newDesktopApproverPairingKey)();
    const expiresAt = this.now() + DESKTOP_APPROVER_PAIRING_TTL_MS;
    this.pairing = { k, expiresAt };
    return {
      code: encodeDesktopApproverPairingCode({
        nodeId: this.options.nodeId,
        nodePubKey,
        k,
        expiresAt,
      }),
      expiresAt,
    };
  }

  handle(frame: DesktopNodeDownFrame): void {
    switch (frame.type) {
      case "approver_pair":
        void this.pairApprover(frame).catch(() =>
          this.pairingResult(frame.pairingId, "unavailable"),
        );
        return;
      case "dispatch":
        void this.dispatch(frame).catch(() => {
          this.deliver({
            type: "result",
            actionId: frame.actionId,
            status: "error",
            output: { error: "internal" },
          });
        });
        return;
      case "command_stop":
        // 三端电脑详情停一条（收紧、不看归属：所有者自己的电脑详情）。终态经 `command_finished` 回去。
        void this.stopBackgroundCommand(frame.commandId, "remote", null);
        return;
      case "commands_stop_all":
        void this.shutdownBackground(frame.reason);
        return;
      case "command_finished_ack":
        this.options.background?.markDelivered(frame.commandId);
        return;
      case "cancel":
      case "confirmation_resolved": {
        const item = this.running.get(frame.actionId);
        if (item === undefined) return;
        item.stopped = true;
        item.abort.abort();
        // 电脑上的窗还开着就顺手关掉（`settleConfirmation` 里关）。
        this.settleConfirmation(item, { kind: "cancelled" });
        // 执行中的前台命令由 `executeCommand` 收尾（整组回收 + 已产生的输出），这里先留着。
        if (item.phase === "executing" && item.command) return;
        this.running.delete(frame.actionId);
        this.options.main.activity(frame.actionId, null, false);
        return;
      }
      case "approval":
        void this.phoneApproval(frame).catch(() => undefined);
        return;
      case "trust_off":
        // 收紧当场生效：main 落盘后会再推一次授权，这里先关，免得中间窗口里下一条动作被当成已信任。
        this.authorization = { ...this.authorization, trusted: false };
        this.options.main.trustOff();
        return;
      case "approver_remove":
        this.authorization = {
          ...this.authorization,
          approvers: this.authorization.approvers.filter(
            (approver) => approver.approverId !== frame.approverId,
          ),
        };
        this.options.main.approverRemove(frame.approverId);
        return;
      case "run_finished":
        // Run 收尾 / 取消：这条 Run 还在跑的前台命令整组回收（§5.4），标签关掉（§5.1）。
        for (const item of this.running.values()) {
          if (item.runId !== frame.runId || !item.command || item.stopped) continue;
          item.stopped = true;
          item.abort.abort();
        }
        void this.options.relay.closeRunTabs(frame.runId).catch(() => undefined);
        return;
    }
  }

  private async dispatch(
    frame: Extract<DesktopNodeDownFrame, { type: "dispatch" }>,
  ): Promise<void> {
    const { actionId } = frame;
    const fail = (error: string, extra: Record<string, unknown> = {}) =>
      this.deliver({ type: "result", actionId, status: "error", output: { error, ...extra } });
    const action = await this.verifiedAction(frame);
    if (action === null) return fail("internal");
    if (!this.authorization.enabled) return fail("desktop_stopped");
    // 后台命令的读 / 停 / 列（ADR-0277 §5）：不确认，只认本 bot 起的。
    if (isBackgroundQuery(action)) return this.backgroundQuery(frame, action);

    // 前台命令（§5.4）：金丝雀 / 沙箱启动器不在 → `shell` 停用；cwd 预判同 H2（缺省 `~`）。
    let commandCwd: string | null = null;
    let prejudge: FilePrejudge | null = null;
    if (action.category === "run") {
      // Routine 不能起后台命令（SIGLA-2259，规格 §6 / ADR-0277 §7）：DO 侧已拒，执行器照样拒（模型臆造也到不了这里）。
      if (action.background && frame.source === "routine") return fail("invalid_input");
      if ((await this.canaryReady).state !== "ok" || (this.options.commands ?? null) === null)
        return fail("capability_unavailable", { capability: "shell" });
      if (action.background) {
        const background = this.options.background ?? null;
        if (background === null) return fail("capability_unavailable", { capability: "shell" });
        // 满额先回码，不让用户确认一条注定起不来的命令（启动时还会再判一次）。
        if (background.running().length >= DESKTOP_BACKGROUND_MAX_RUNNING)
          return fail("desktop_busy", { reason: "background_limit" });
      }
      const command = await this.prejudgeCommand(action);
      if (command.kind === "unavailable")
        return fail("capability_unavailable", { capability: "shell" });
      if (command.kind === "blocked") {
        this.auditAction(
          "run",
          null,
          "blocked_protected_path",
          null,
          action.cwd ?? "~",
          action.command,
        );
        this.blockSignal("blocked_protected_path", "command_cwd");
        return fail("blocked_protected_path");
      }
      if (command.kind === "path_not_found") {
        this.auditAction("run", null, "path_not_found", null, action.cwd ?? "~", action.command);
        return fail("path_not_found");
      }
      commandCwd = command.cwd;
    }

    // 文件四件（§5.2）：金丝雀没过 → 这一类停用；再做 H2 预判，命中不弹确认。
    else if (isPathAction(action)) {
      if ((await this.canaryReady).state !== "ok")
        return fail("capability_unavailable", { capability: "files" });
      prejudge = await this.prejudgeFile(action);
      if (prejudge.kind === "unavailable")
        return fail("capability_unavailable", { capability: "files" });
      if (prejudge.kind === "blocked") {
        // 硬拦在确认之前：没有哪一端批过，审计不写 side。
        this.auditAction(
          action.category,
          null,
          "blocked_protected_path",
          null,
          fileTarget(action, null),
        );
        this.blockSignal("blocked_protected_path", "file_path");
        return fail("blocked_protected_path");
      }
    } else if (!this.options.relay.connected()) return fail("browser_unavailable");

    // H1 在执行器这一侧先于确认判定（§5.1，ADR-0274 §6）：命中资金类网站 / 浏览器内部页当场回码，不弹窗。
    // 扩展在派发前还会用同一份纯函数再判一次；DO 给的 KV 追加项只加不减随包底线。
    let currentUrl: string | null = null;
    if (action.category === "browser_act") {
      currentUrl = await this.options.relay.tabUrl(action.tabId);
      if (currentUrl === null) return fail("element_not_found");
      const blocked = this.blockedAct(frame, action, currentUrl);
      if (blocked !== null) {
        this.auditAction("browser_act", currentUrl, blocked["error"] as string, "desktop");
        this.blockSignal("blocked_finance_site", String(blocked["reason"]));
        return this.deliver({
          type: "result",
          actionId,
          status: "error",
          output: blocked,
        });
      }
    }

    const source =
      frame.context === undefined
        ? null
        : { bot: frame.context.botName, routine: frame.context.routineName ?? null };
    const item: Running = {
      actionId,
      // `verifyAction` 已按精确参数本机重算并逐字节比过：这里的就是即将执行的那一份。
      actionHash: frame.action["actionHash"] as string,
      runId: frame.runId ?? null,
      // 后台命令的启动调用不算前台命令：托盘停止 / Run 结束不碰它起的那条命令（ADR-0277 §4）。
      command: action.category === "run" && !action.background,
      abort: new AbortController(),
      confirmRequestId: null,
      phase: "confirming",
      stopped: false,
      confirmation: null,
    };
    this.running.set(actionId, item);
    this.options.main.activity(actionId, source, true);
    this.options.link.send({ type: "accepted", actionId });

    let side: "desktop" | "phone" | "trusted";
    if (this.authorization.trusted) {
      side = "trusted";
      this.status(actionId, "trusted");
    } else {
      const content = await this.confirmContent(frame, action, currentUrl, prejudge, commandCwd);
      if (content === null)
        return this.finish(item, { status: "error", output: { error: "element_not_found" } });
      item.confirmRequestId = this.newRequestId();
      this.status(actionId, "pending");
      const deadline = Date.parse(frame.deadline);
      const resolution = await this.confirm(item, content, deadline, frame.source === "routine");
      // DO 已取消 / 别端已决定：账已结，不再上交。
      if (item.stopped) return;
      const allowedBy = this.settleResolution(item, resolution, action, currentUrl);
      if (allowedBy === null) return;
      side = allowedBy;
    }

    item.phase = "executing";
    if (action.category === "run" && action.background) {
      await this.executeBackground(item, frame, action, side, commandCwd);
      return;
    }
    await this.execute(item, frame, action, side, prejudge, commandCwd);
  }

  /**
   * H2 进程内预判（§5.2）：先按字面（展开 `~`、规整 `..`）比黑名单，再请 helper 在沙箱里 realpath 后比一次——软链 / firmlink
   * 指进 Sigla 的路径也拦在确认之前；沙箱自己拒了（`EPERM`）同样归 `blocked_protected_path`。路径不存在不在这里回码
   *（否则模型不经确认就能探测文件在不在），留给执行时回 `path_not_found`。
   */
  private async prejudgeFile(action: VerifiedPathAction): Promise<FilePrejudge> {
    const files = this.options.files;
    if (files === null || files === undefined) return { kind: "unavailable" };
    const raw = action.category === "list_files" ? action.dir : action.path;
    const literal = normalizePosix(
      raw === "~" ? files.home : raw.startsWith("~/") ? `${files.home}${raw.slice(1)}` : raw,
    );
    if (desktopProtectedPathMatch(literal, files.protectedPaths)) return { kind: "blocked" };
    const resolved = await files.run("resolve", {
      path: raw,
      forWrite: action.category === "write_file",
    });
    if (resolved.kind === "unavailable") return { kind: "unavailable" };
    if (resolved.kind === "error")
      return resolved.error === "blocked_protected_path"
        ? { kind: "blocked" }
        : { kind: "ok", path: null, exists: null };
    const path = typeof resolved.result["path"] === "string" ? resolved.result["path"] : null;
    if (path !== null && desktopProtectedPathMatch(path, files.protectedPaths))
      return { kind: "blocked" };
    const exists =
      typeof resolved.result["exists"] === "boolean" ? resolved.result["exists"] : null;
    return { kind: "ok", path, exists };
  }

  /**
   * 命令 cwd 的预判（§5.4「cwd 缺省 `~`，预判同 H2」）：先按字面比黑名单，再请 helper 在沙箱里 realpath 后比一次。
   * 目录不存在回 `path_not_found`（命令本来就会跑，提前说不存在不算探测）；命中黑名单不弹确认。
   */
  private async prejudgeCommand(
    action: Extract<VerifiedAction, { category: "run" }>,
  ): Promise<CommandPrejudge> {
    const files = this.options.files;
    if (files === null || files === undefined) return { kind: "unavailable" };
    const raw = action.cwd ?? "~";
    const literal = normalizePosix(
      raw === "~" ? files.home : raw.startsWith("~/") ? `${files.home}${raw.slice(1)}` : raw,
    );
    if (desktopProtectedPathMatch(literal, files.protectedPaths)) return { kind: "blocked" };
    const resolved = await files.run("resolve", { path: raw });
    if (resolved.kind === "unavailable") return { kind: "unavailable" };
    if (resolved.kind === "error") {
      if (resolved.error === "blocked_protected_path") return { kind: "blocked" };
      if (resolved.error === "path_not_found") return { kind: "path_not_found" };
      // 其余（权限等）交给 zsh 自己报错。
      return { kind: "ok", cwd: literal };
    }
    const cwd = typeof resolved.result["path"] === "string" ? resolved.result["path"] : literal;
    if (desktopProtectedPathMatch(cwd, files.protectedPaths)) return { kind: "blocked" };
    if (resolved.result["exists"] === false) return { kind: "path_not_found" };
    return { kind: "ok", cwd };
  }

  /**
   * 「添加审批手机」第 3 步（规格 §4.4，ADR-0274 §5 / 0275 §5）：DO 转来手机的回传。
   * 二维码过期 / 已用 → `expired`；公钥或 `mac` 不对 → `invalid`（不消耗 `k`，真手机还能重扫）；
   * 过了才请 main 弹加固确认窗，**写入只由 main 在硬件点击后做**。
   */
  private async pairApprover(
    frame: Extract<DesktopNodeDownFrame, { type: "approver_pair" }>,
  ): Promise<void> {
    const pending = this.pairing;
    if (pending === null || this.now() >= pending.expiresAt)
      return this.pairingResult(frame.pairingId, "expired");
    const valid =
      (await isDesktopApproverPublicKey(frame.approverPubKey)) &&
      (await verifyDesktopApproverPairingMac({
        k: pending.k,
        nodeId: this.options.nodeId,
        approverPubKey: frame.approverPubKey,
        mac: frame.mac,
      }));
    if (!valid) return this.pairingResult(frame.pairingId, "invalid");
    // 用一次即废：同一张二维码不能再钉第二部。
    if (this.pairing !== pending) return this.pairingResult(frame.pairingId, "expired");
    this.pairing = null;
    const approverId = await desktopApproverIdOf(frame.approverPubKey);
    const replacing = this.authorization.approvers.some((item) => item.approverId === approverId);
    if (
      !this.authorization.enabled ||
      (!replacing && this.authorization.approvers.length >= DESKTOP_APPROVERS_MAX)
    )
      return this.pairingResult(frame.pairingId, "unavailable");
    const verdict = await this.options.main.confirmAddApprover(
      this.newRequestId(),
      { approverId, deviceName: frame.deviceName, publicKey: frame.approverPubKey },
      pending.expiresAt,
    );
    this.pairingResult(frame.pairingId, pairingOutcomeOf(verdict));
  }

  private pairingResult(pairingId: string, outcome: DesktopApproverPairingOutcome): void {
    this.options.link.send({ type: "approver_pair_result", pairingId, outcome });
  }

  /** 复验命中：回给 DO 的 output（形状同 §7 的错误结果）。 */
  private blockedAct(
    frame: Extract<DesktopNodeDownFrame, { type: "dispatch" }>,
    action: Extract<VerifiedAction, { category: "browser_act" }>,
    currentUrl: string,
  ): Record<string, unknown> | null {
    const block = financeSiteMatch(currentUrl, frame.policy?.financeSites ?? []);
    if (block !== null) return { error: "blocked_finance_site", ...block };
    if (action.action.type !== "navigate") return null;
    const target = financeSiteMatch(action.action.url, []);
    return target?.reason === "browser_internal"
      ? { error: "blocked_finance_site", ...target }
      : null;
  }

  private async execute(
    item: Running,
    frame: Extract<DesktopNodeDownFrame, { type: "dispatch" }>,
    action: VerifiedAction,
    side: "desktop" | "phone" | "trusted",
    prejudge: FilePrejudge | null = null,
    commandCwd: string | null = null,
  ): Promise<void> {
    if (action.category === "run") {
      await this.executeCommand(item, action, side, commandCwd);
      return;
    }
    if (isCopyAction(action)) {
      await this.executeCopyToComputer(item, action, side, prejudge);
      return;
    }
    if (isFileAction(action)) {
      const run = await this.runFile(action, prejudge);
      const result = fileResultOf(run);
      const resolvedPath =
        run.kind === "ok"
          ? typeof run.result["path"] === "string"
            ? run.result["path"]
            : typeof run.result["dir"] === "string"
              ? run.result["dir"]
              : null
          : null;
      // 先记审计再看是否已停：写入已经发生了就得留痕（只是结果不再上交）。
      this.auditAction(
        action.category,
        null,
        run.kind === "ok" ? "ok" : String((result.output as Record<string, unknown>)["error"]),
        side,
        fileTarget(action, resolvedPath),
      );
      if (run.kind === "unavailable") this.healthSignal("helper_spawn_failed", run.reason);
      if (item.stopped) return;
      this.finish(item, result);
      return;
    }
    switch (action.category) {
      case "browser_tabs": {
        const result: RelayTabsResult = await this.options.relay.tabs();
        if (item.stopped) return;
        this.auditAction("browser_tabs", null, result.ok ? "ok" : result.error, side);
        this.finish(
          item,
          result.ok
            ? { status: "ok", output: { tabs: result.tabs } }
            : { status: "error", output: failureOutput(result) },
        );
        return;
      }
      case "browser_read": {
        const result: RelayReadResult = await this.options.relay.read({
          ...(action.params.tabId === null ? {} : { tabId: action.params.tabId }),
          ...(action.params.url === null ? {} : { url: action.params.url }),
          runId: frame.runId ?? null,
        });
        if (item.stopped) return;
        this.auditAction(
          "browser_read",
          result.ok ? result.snapshot.url : null,
          result.ok ? "ok" : result.error,
          side,
        );
        this.finish(
          item,
          result.ok
            ? { status: "ok", output: result.snapshot }
            : { status: "error", output: failureOutput(result) },
        );
        return;
      }
      case "browser_screenshot": {
        const result: RelayScreenshotResult = await this.options.relay.screenshot(action.tabId);
        if (item.stopped) return;
        this.auditAction(
          "browser_screenshot",
          result.ok ? result.screenshot.url : null,
          result.ok ? "ok" : result.error,
          side,
        );
        this.finish(
          item,
          result.ok
            ? { status: "ok", output: result.screenshot }
            : { status: "error", output: failureOutput(result) },
        );
        return;
      }
      case "browser_act": {
        const result: RelayActResult = await this.options.relay.act({
          tabId: action.tabId,
          action: action.action,
          financeSites: frame.policy?.financeSites ?? [],
        });
        if (item.stopped) return;
        this.auditAction(
          "browser_act",
          result.ok ? result.page.url : null,
          result.ok ? "ok" : result.error,
          side,
        );
        // 扩展侧也判一次 H1（§5.1）：命中同样计拦截信号（不带 host）。
        if (!result.ok && result.error === "blocked_finance_site")
          this.blockSignal("blocked_finance_site", String(result.reason));
        this.finish(
          item,
          result.ok
            ? { status: "ok", output: result.page }
            : { status: "error", output: failureOutput(result) },
        );
        return;
      }
    }
  }

  /**
   * 前台命令（§5.4）：同一节点串行；超时 / 停止整组回收并把已产生的输出交上来。
   * `desktop_stopped` 也带输出（§7「命令附已产生的输出」），即使 DO 已取消（结果会被它忽略）。
   */
  private async executeCommand(
    item: Running,
    action: Extract<VerifiedAction, { category: "run" }>,
    side: "desktop" | "phone" | "trusted",
    commandCwd: string | null,
  ): Promise<void> {
    const commands = this.options.commands;
    const cwd = commandCwd ?? action.cwd ?? "~";
    if (commands === null || commands === undefined) {
      this.finish(item, {
        status: "error",
        output: { error: "capability_unavailable", capability: "shell" },
      });
      return;
    }
    const outcome = await this.runCommandSerial(async () => {
      // 排队期间被停止 / 取消：不再起进程。
      if (item.abort.signal.aborted)
        return {
          kind: "stopped" as const,
          exitCode: 0,
          output: "",
          durationMs: 0,
          truncated: false,
          leftoverProcesses: 0,
        };
      return commands.run(
        {
          command: action.command,
          cwd,
          timeoutSec: action.timeoutSec ?? DESKTOP_COMMAND_DEFAULT_TIMEOUT_SEC,
        },
        item.abort.signal,
      );
    });
    if (outcome.kind === "unavailable") {
      this.auditAction("run", null, "capability_unavailable", side, cwd, action.command);
      this.healthSignal("helper_spawn_failed", outcome.reason, "shell");
      this.finish(item, {
        status: "error",
        output: { error: "capability_unavailable", capability: "shell" },
      });
      return;
    }
    const result = {
      exitCode: outcome.exitCode,
      output: outcome.output,
      durationMs: outcome.durationMs,
      truncated: outcome.truncated,
      leftoverProcesses: outcome.leftoverProcesses,
    };
    this.auditAction(
      "run",
      null,
      outcome.kind === "ok"
        ? "ok"
        : outcome.kind === "timeout"
          ? "command_timeout"
          : "desktop_stopped",
      side,
      cwd,
      action.command,
    );
    if (outcome.kind === "ok") {
      this.finish(item, { status: "ok", output: result });
      return;
    }
    this.finish(item, {
      status: "error",
      output: {
        error: outcome.kind === "timeout" ? "command_timeout" : "desktop_stopped",
        command: action.command,
        cwd,
        timeoutSec: action.timeoutSec ?? DESKTOP_COMMAND_DEFAULT_TIMEOUT_SEC,
        result,
      },
    });
  }

  /**
   * 后台命令启动（ADR-0277 §2–§4）：确认过的那一份交给后台启动器，立即回 `{ commandId, startedAt }`；不占前台串行队列。
   * 归属记在 DO 下发帧带来的 `botId` 上。
   */
  private async executeBackground(
    item: Running,
    frame: Extract<DesktopNodeDownFrame, { type: "dispatch" }>,
    action: Extract<VerifiedAction, { category: "run" }>,
    side: "desktop" | "phone" | "trusted",
    commandCwd: string | null,
  ): Promise<void> {
    const background = this.options.background ?? null;
    const cwd = commandCwd ?? action.cwd ?? "~";
    if (background === null || frame.botId === undefined) {
      this.finish(item, {
        status: "error",
        output:
          background === null
            ? { error: "capability_unavailable", capability: "shell" }
            : { error: "internal" },
      });
      return;
    }
    const started = await background.start({ command: action.command, cwd, botId: frame.botId });
    if (!started.ok) {
      this.auditAction("run", null, started.error, side, cwd, action.command);
      if (started.error === "unavailable")
        this.healthSignal("helper_spawn_failed", started.reason, "shell");
      this.finish(item, {
        status: "error",
        output:
          started.error === "background_limit"
            ? { error: "desktop_busy", reason: "background_limit" }
            : { error: "capability_unavailable", capability: "shell" },
      });
      return;
    }
    this.options.main.audit({
      at: new Date(this.now()).toISOString(),
      event: "background",
      category: "run",
      target: cwd,
      command: action.command,
      commandId: started.commandId,
      outcome: "background_started",
      side,
    });
    // 已经起了：即使调用此刻被停（托盘停止只停调用），结果照交，命令由后台命令自己的生命周期管。
    this.finish(item, {
      status: "ok",
      output: { commandId: started.commandId, startedAt: started.startedAt },
    });
  }

  /** 后台命令的读 / 停 / 列：`shell` 停用或后台启动器不在 → `capability_unavailable`；不属于本 bot → `command_not_found`。 */
  private async backgroundQuery(
    frame: Extract<DesktopNodeDownFrame, { type: "dispatch" }>,
    action: VerifiedBackgroundQuery,
  ): Promise<void> {
    const { actionId } = frame;
    const reply = (status: "ok" | "error", output: unknown) =>
      this.deliver({ type: "result", actionId, status, output });
    const background = this.options.background ?? null;
    if ((await this.canaryReady).state !== "ok" || background === null)
      return reply("error", { error: "capability_unavailable", capability: "shell" });
    const botId = frame.botId;
    if (botId === undefined) return reply("error", { error: "command_not_found" });
    switch (action.category) {
      case "command_output": {
        const chunk = background.output(botId, action.commandId, action.cursor);
        return chunk === null ? reply("error", { error: "command_not_found" }) : reply("ok", chunk);
      }
      case "command_stop": {
        const stopped = await this.stopBackgroundCommand(action.commandId, "bot", botId);
        return stopped === null
          ? reply("error", { error: "command_not_found" })
          : reply("ok", stopped);
      }
      case "command_list":
        return reply("ok", { commands: background.list(botId) });
    }
  }

  /** 同一节点前台命令串行：前一条跑完（成功 / 失败 / 停止）才轮到下一条。 */
  private runCommandSerial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.commandQueue.then(fn, fn);
    this.commandQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  /**
   * 跑确认过的那一份（§4.3「确认窗看到的就是要执行的」）：预判拿到了 realpath 就用它——确认期间有人把路径中间的软链换掉，
   * 也不会落到用户没看过的位置；确认窗写的是「新建」时要求目标仍不存在（helper 用 `RENAME_EXCL`，不静默覆盖）。
   */
  private runFile(
    action: VerifiedFileAction,
    prejudge: FilePrejudge | null,
  ): Promise<SandboxRunResult> {
    const files = this.options.files;
    if (files === null || files === undefined)
      return Promise.resolve({ kind: "unavailable", reason: "launcher_missing" });
    const confirmed = prejudge?.kind === "ok" ? prejudge.path : null;
    switch (action.category) {
      case "list_files":
        return files.run("list", {
          dir: confirmed ?? action.dir,
          ...(action.glob === null ? {} : { glob: action.glob }),
        });
      case "read_file":
        return files.run("read", {
          path: confirmed ?? action.path,
          ...(action.offset === null ? {} : { offset: action.offset }),
          ...(action.limit === null ? {} : { limit: action.limit }),
        });
      case "write_file":
        return files.run("write", {
          path: confirmed ?? action.path,
          content: action.content,
          ...(prejudge?.kind === "ok" && prejudge.exists === false ? { createOnly: true } : {}),
        });
    }
  }

  /**
   * `desktop__copy_to_computer`（SIGLA-2257，规格 §3.1 / §5.3）：经沙箱 helper 一次读出整个文件（≤ 25 MB），按 512 KiB
   * 分片 base64 随节点 WS 上行，最后交一条 `result`；字节不进模型上下文。确认窗看到的是 realpath 与「复制到云电脑」。
   */
  private async executeCopyToComputer(
    item: Running,
    action: VerifiedCopyAction,
    side: "desktop" | "phone" | "trusted",
    prejudge: FilePrejudge | null,
  ): Promise<void> {
    const files = this.options.files;
    const target = fileTarget(action, prejudge?.kind === "ok" ? prejudge.path : null);
    const fail = (output: Record<string, unknown>) => {
      this.auditAction("copy_to_computer", null, String(output["error"]), side, target);
      if (item.stopped) return;
      this.finish(item, { status: "error", output });
    };
    if (files === null || files === undefined)
      return fail({ error: "capability_unavailable", capability: "files" });
    const confirmed = prejudge?.kind === "ok" ? prejudge.path : null;
    const run = await files.run("read_bytes", { path: confirmed ?? action.path });
    if (run.kind === "unavailable") {
      this.healthSignal("helper_spawn_failed", run.reason);
      return fail({ error: "capability_unavailable", capability: "files" });
    }
    if (run.kind === "error") return fail({ ...run.extra, error: run.error });
    const path =
      typeof run.result["path"] === "string" ? run.result["path"] : (confirmed ?? action.path);
    const sizeBytes = run.result["sizeBytes"];
    const data = typeof run.result["data"] === "string" ? decodeBase64(run.result["data"]) : null;
    if (
      data === null ||
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes !== data.byteLength ||
      data.byteLength > DESKTOP_COPY_MAX_BYTES
    )
      return fail(
        data !== null && data.byteLength > DESKTOP_COPY_MAX_BYTES
          ? {
              error: "file_too_large",
              sizeBytes: data.byteLength,
              limitBytes: DESKTOP_COPY_MAX_BYTES,
            }
          : { error: "internal" },
      );
    if (item.stopped) return;
    for (
      let offset = 0, index = 0;
      offset < data.byteLength;
      offset += DESKTOP_COPY_CHUNK_BYTES, index += 1
    ) {
      const sent = this.options.link.send({
        type: "copy_chunk",
        actionId: item.actionId,
        index,
        data: encodeBase64(
          data.subarray(offset, Math.min(offset + DESKTOP_COPY_CHUNK_BYTES, data.byteLength)),
        ),
      });
      // 分片没有补交机制：断线当场作废（DO 侧拼不齐会回 internal，不静默落半份文件）。
      if (!sent) return fail({ error: "internal", reason: "upload_interrupted" });
    }
    this.auditAction("copy_to_computer", null, "ok", side, path);
    if (item.stopped) return;
    this.finish(item, { status: "ok", output: { path, sizeBytes: data.byteLength } });
  }

  /** 零内容健康信号（§9）：连不上就攒到下次连上。 */
  private healthSignal(
    code: string,
    reason: string,
    capability: "files" | "shell" = "files",
  ): void {
    this.pendingSignals = [
      ...this.pendingSignals,
      { category: "health", code, reason, capability },
    ];
    this.flushSignals();
  }

  /** main 侧信号（`confirm_input_rejected` 等）：立即发一帧零内容遥测（SIGLA-2260）。 */
  reportSignal(signal: {
    readonly category: "incident" | "block" | "health";
    readonly code: string;
    readonly reason?: string;
  }): void {
    this.pendingSignals = [...this.pendingSignals, signal];
    this.flushSignals();
  }

  /** 拦截信号（`blocked_*`，ADR-0271 §4）：只计数看趋势，不算事故；`reason` 是封闭取值，不带 host / 路径。 */
  private blockSignal(
    code: "blocked_finance_site" | "blocked_protected_path",
    reason: string,
  ): void {
    this.pendingSignals = [...this.pendingSignals, { category: "block", code, reason }];
    this.flushSignals();
  }

  private auditAction(
    category: string,
    url: string | null,
    outcome: string,
    side: "desktop" | "phone" | "trusted" | null,
    path?: string,
    command?: string,
  ): void {
    this.options.main.audit({
      at: new Date(this.now()).toISOString(),
      event: "action",
      category,
      ...(url === null ? {} : auditTarget(url)),
      ...(path === undefined ? {} : { target: path }),
      ...(command === undefined ? {} : { command }),
      outcome,
      ...(side === null ? {} : { side }),
    });
  }

  /**
   * 走确认路由（§4.2）：电脑上弹窗 / 推手机 / 定时转推与到期都由状态机给出，这里只执行它的 effect。
   * 结论只有一个（先到先生效），之后的电脑回执 / 手机批准一律不算。
   */
  private confirm(
    item: Running,
    content: ConfirmRequestContent,
    deadline: number,
    routine: boolean,
  ): Promise<Resolution> {
    return new Promise<Resolution>((resolve) => {
      const start = startDesktopConfirmation({
        approvers: this.authorization.approvers.length,
        // Routine 没人在电脑前：不弹电脑上的确认窗，每个动作直接推手机（SIGLA-2259，规格 §6 / ADR-0267 §2）。
        routine,
        now: this.now(),
        ...(Number.isNaN(deadline) ? {} : { deadline }),
      });
      item.confirmation = {
        route: start.state,
        content,
        cancelTimer: null,
        settle: resolve,
        approverId: null,
      };
      this.applyEffects(item, start.effects);
    });
  }

  private routeEvent(item: Running, event: DesktopConfirmationRouteEvent): void {
    const confirmation = item.confirmation;
    if (confirmation === null || confirmation.settle === null) return;
    const next = desktopConfirmationEvent(confirmation.route, event, this.now());
    confirmation.route = next.state;
    this.applyEffects(item, next.effects);
  }

  private applyEffects(item: Running, effects: readonly DesktopConfirmationEffect[]): void {
    const confirmation = item.confirmation;
    const requestId = item.confirmRequestId;
    if (confirmation === null || requestId === null) return;
    for (const effect of effects) {
      switch (effect.type) {
        case "show_desktop":
          void this.options.main
            .confirm(requestId, confirmation.content, confirmation.route.expiresAt)
            .then((verdict) => this.desktopVerdict(item, verdict));
          break;
        case "push_phones":
          this.options.link.send({
            type: "approval_request",
            actionId: item.actionId,
            requestId,
            expiresAt: new Date(confirmation.route.expiresAt).toISOString(),
            content: approvalContentOf(confirmation.content),
          });
          break;
        case "close_desktop":
          this.options.main.cancelConfirm(requestId);
          break;
        case "resolve":
          this.settleConfirmation(item, { kind: "route", outcome: effect.outcome, by: effect.by });
          return;
      }
    }
    this.arm(item);
  }

  /** 按状态机给的下一个时刻醒来（转推 / 到期）。 */
  private arm(item: Running): void {
    const confirmation = item.confirmation;
    if (confirmation === null) return;
    confirmation.cancelTimer?.();
    confirmation.cancelTimer = null;
    const wakeAt = desktopConfirmationWakeAt(confirmation.route);
    if (wakeAt === null || confirmation.settle === null) return;
    confirmation.cancelTimer = this.schedule(
      () => this.routeEvent(item, { type: "tick" }),
      Math.max(0, wakeAt - this.now()),
    );
  }

  /** main 的回执 → 路由事件（`cancelled` 是我们自己关的窗，不算结论）。 */
  private desktopVerdict(item: Running, verdict: ConfirmVerdict): void {
    switch (verdict) {
      case "allowed_once":
      case "allowed_and_trusted":
        return this.routeEvent(item, { type: "decision", by: "desktop", decision: "allow" });
      case "denied":
        return this.routeEvent(item, { type: "decision", by: "desktop", decision: "deny" });
      case "locked":
        return this.routeEvent(item, { type: "locked" });
      case "expired":
        return this.routeEvent(item, { type: "desktop_closed" });
      case "cancelled":
        return;
      case "stopped":
        return this.settleConfirmation(item, { kind: "stopped" });
      case "unavailable":
        // 加固确认窗不可用（如读屏 / 远程控制下，§4.3「请在手机上批准」）：已推过手机就继续等；有审批手机就当场推
        // （同锁屏的路由）；一部都没有才 fail-closed。
        if (item.confirmation?.route.phones === true)
          return this.routeEvent(item, { type: "desktop_closed" });
        if (this.authorization.approvers.length > 0)
          return this.routeEvent(item, { type: "locked" });
        return this.settleConfirmation(item, { kind: "unavailable" });
    }
  }

  /** 一次确认只落定一次：停定时器、交出结论。 */
  private settleConfirmation(item: Running, resolution: Resolution): void {
    const confirmation = item.confirmation;
    if (confirmation === null || confirmation.settle === null) return;
    const settle = confirmation.settle;
    confirmation.settle = null;
    confirmation.cancelTimer?.();
    confirmation.cancelTimer = null;
    if (confirmation.route.desktop && resolution.kind !== "route" && item.confirmRequestId !== null)
      this.options.main.cancelConfirm(item.confirmRequestId);
    settle(resolution);
  }

  /**
   * 手机的批准（§4.4「每次批准」）：五项全过才算一端的结论；任一不过不执行、发事故 `approval_signature_invalid`，
   * 继续等其他端或超时。确认已落定 / 不在等（迟到的批准）直接忽略，不算事故。
   */
  private async phoneApproval(
    frame: Extract<DesktopNodeDownFrame, { type: "approval" }>,
  ): Promise<void> {
    const item = this.running.get(frame.actionId);
    const confirmation = item?.confirmation ?? null;
    if (item === undefined || confirmation === null || confirmation.settle === null) return;
    const rejection = await this.approvalRejection(item, frame);
    if (confirmation.settle === null) return;
    if (rejection !== null) return this.approvalRejected(rejection);
    this.usedRequestIds.add(frame.requestId);
    if (this.usedRequestIds.size > USED_REQUEST_IDS_MAX) {
      const oldest = this.usedRequestIds.values().next().value;
      if (oldest !== undefined) this.usedRequestIds.delete(oldest);
    }
    confirmation.approverId = frame.approverId;
    this.routeEvent(item, {
      type: "decision",
      by: "phone",
      decision: frame.decision === "allow_once" ? "allow" : "deny",
    });
  }

  private async approvalRejection(
    item: Running,
    frame: Extract<DesktopNodeDownFrame, { type: "approval" }>,
  ): Promise<ApprovalRejection | null> {
    const approver = this.authorization.approvers.find(
      (candidate) => candidate.approverId === frame.approverId,
    );
    if (approver === undefined) return "approver_unknown";
    // 验签用执行器自己的 `nodeId` 与即将执行的 `actionHash`：手机签的不是这一份，签名就对不上。
    const valid = await verifyDesktopApprovalSignature({
      approverPubKey: approver.publicKey,
      requestId: frame.requestId,
      nodeId: this.options.nodeId,
      actionHash: item.actionHash,
      decision: frame.decision,
      ts: frame.ts,
      signature: frame.signature,
    });
    if (!valid)
      return frame.actionHash === item.actionHash ? "signature_invalid" : "action_mismatch";
    if (Math.abs(this.now() - frame.ts) > DESKTOP_APPROVAL_SKEW_MS) return "stale";
    if (this.usedRequestIds.has(frame.requestId) || frame.requestId !== item.confirmRequestId)
      return "request_reused";
    return null;
  }

  /** 事故：本机审计 + 零内容遥测（DO 据此记 `desktop_security_incident`，ADR-0271 §4）。 */
  private approvalRejected(reason: ApprovalRejection): void {
    this.options.main.audit({
      at: new Date(this.now()).toISOString(),
      event: "action",
      outcome: "approval_signature_invalid",
      side: "phone",
    });
    this.options.link.send({
      type: "telemetry",
      appVersion: this.options.appVersion,
      osVersion: this.options.osVersion ?? "unknown",
      signals: [{ category: "incident", code: "approval_signature_invalid", reason }],
    });
  }

  /** 确认结论 → 确认状态帧；放行返回放行端，否则 null。 */
  private settleResolution(
    item: Running,
    resolution: Resolution,
    action: VerifiedAction,
    url: string | null,
  ): "desktop" | "phone" | null {
    const { actionId } = item;
    const approverId = item.confirmation?.approverId ?? null;
    const side = resolution.kind === "route" && resolution.by === "phone" ? "phone" : "desktop";
    const audit = (outcome: string) => this.auditAction(action.category, url, outcome, side);
    switch (resolution.kind) {
      case "cancelled":
        this.running.delete(actionId);
        this.options.main.activity(actionId, null, false);
        return null;
      case "unavailable":
        // 加固确认窗不可用：fail-closed，这一类当下做不了（不是用户拒绝）。
        audit("confirm_unavailable");
        this.finish(item, {
          status: "error",
          output: {
            error: "capability_unavailable",
            capability: isFileAction(action)
              ? "files"
              : action.category === "run"
                ? "shell"
                : "browser",
          },
        });
        return null;
      case "stopped":
        audit("confirmation_stopped");
        this.status(actionId, "stopped");
        this.running.delete(actionId);
        this.options.main.activity(actionId, null, false);
        return null;
      case "route": {
        const { outcome, by } = resolution;
        if (outcome === "allowed") {
          this.status(actionId, "allowed", by ?? "desktop", approverId);
          return by === "phone" ? "phone" : "desktop";
        }
        audit(`confirmation_${outcome}`);
        // 确认终态由 DO 收成工具结果（拒绝 / 超时 / 你不在电脑前），不再另发 result。
        this.status(actionId, outcome, by ?? undefined, by === "phone" ? approverId : null);
        this.running.delete(actionId);
        this.options.main.activity(actionId, null, false);
        return null;
      }
    }
  }

  private status(
    actionId: string,
    state: "pending" | "allowed" | "denied" | "timeout" | "user_away" | "trusted" | "stopped",
    by?: "desktop" | "phone",
    approverId?: string | null,
  ): void {
    this.options.link.send({
      type: "confirmation_status",
      actionId,
      state,
      ...(by === undefined ? {} : { by }),
      ...(by === "phone" && approverId !== undefined && approverId !== null ? { approverId } : {}),
    });
  }

  private finish(item: Running, result: { status: "ok" | "error"; output: unknown }): void {
    this.running.delete(item.actionId);
    this.options.main.activity(item.actionId, null, false);
    this.deliver({ type: "result", actionId: item.actionId, ...result });
  }

  /** 发结果；没连着就攒到下次 `hello` 补交（同一 actionId 只留一份）。 */
  private deliver(frame: ResultFrame): void {
    if (!this.options.link.send(frame)) this.unsent.set(frame.actionId, frame);
  }

  /** 结构化动作复验（§3.1）：只认浏览器四件、本节点、同一工具调用；`actionHash` 逐字节重算一致。 */
  private verifiedAction(
    frame: Extract<DesktopNodeDownFrame, { type: "dispatch" }>,
  ): Promise<VerifiedAction | null> {
    return verifyAction(frame, this.options.nodeId);
  }

  /**
   * 确认窗的参数区（§10.3）：URL + 元素描述 + 要输入的文字。拿不到元素描述（ref 失效）→ null。
   */
  private async confirmContent(
    frame: Extract<DesktopNodeDownFrame, { type: "dispatch" }>,
    action: VerifiedAction,
    currentUrl: string | null,
    prejudge: FilePrejudge | null,
    commandCwd: string | null = null,
  ): Promise<ConfirmRequestContent | null> {
    const base = {
      botName: frame.context?.botName ?? "Bot",
      userIntent: frame.context?.userIntent ?? "",
      category: "browser" as const,
      tainted: frame.context?.tainted ?? true,
      // 后台命令的确认多一行「后台运行，最长 6 小时」（ADR-0277 §5）：确认窗与手机批准卡都按它出。
      background: action.category === "run" && action.background,
    };
    if (action.category === "run")
      return {
        ...base,
        category: "command",
        fields: [
          { kind: "command", value: action.command },
          { kind: "cwd", value: commandCwd ?? action.cwd ?? "~" },
        ],
      };
    if (isPathAction(action))
      return fileConfirmContent({ ...base, category: "files" }, action, prejudge);
    // 后台命令的读 / 停 / 列不确认，走不到这里。
    if (isBackgroundQuery(action)) return null;
    const urlField = (value: string) => ({ kind: "url" as const, value });
    switch (action.category) {
      case "browser_tabs":
        return { ...base, fields: [{ kind: "element", value: "All open tabs" }] };
      case "browser_read": {
        const url =
          action.params.url ??
          (action.params.tabId === null
            ? null
            : await this.options.relay.tabUrl(action.params.tabId));
        return url === null ? null : { ...base, fields: [urlField(url)] };
      }
      case "browser_screenshot": {
        const url = await this.options.relay.tabUrl(action.tabId);
        return url === null ? null : { ...base, fields: [urlField(url)] };
      }
      case "browser_act": {
        const url = currentUrl ?? (await this.options.relay.tabUrl(action.tabId));
        if (url === null) return null;
        const fields: { kind: "url" | "element" | "text"; value: string }[] = [urlField(url)];
        const act = action.action;
        if (act.type === "navigate") {
          fields.push(urlField(act.url));
          return { ...base, fields };
        }
        if (act.type === "press") {
          fields.push({ kind: "element", value: `key ${act.key}` });
          return { ...base, fields };
        }
        if (act.type === "scroll") {
          fields.push({ kind: "element", value: `scroll ${String(act.dy)}px` });
          return { ...base, fields };
        }
        const info = await this.options.relay.refInfo(action.tabId, act.ref);
        if (!info.ok) return null;
        fields.push({ kind: "element", value: desktopElementText(info) });
        if (act.type === "type") fields.push({ kind: "text", value: act.text });
        if (act.type === "select") fields.push({ kind: "text", value: act.value });
        return { ...base, fields };
      }
    }
  }
}

/**
 * 文件类确认窗的参数区（§5.3 / §10.3）：路径（能 realpath 就给真实位置）+ 做什么（列 / 读哪几行 / 新建还是覆盖）+ 写入内容前 2,000 字符。
 * 「做什么」一行放在 `element` 字段（同浏览器的「All open tabs」，不另开字段种类，两壳批准卡不用跟着改）。
 */
function fileConfirmContent(
  base: Omit<ConfirmRequestContent, "fields">,
  action: VerifiedPathAction,
  prejudge: FilePrejudge | null,
): ConfirmRequestContent {
  const resolved = prejudge?.kind === "ok" ? prejudge.path : null;
  const path = { kind: "path" as const, value: resolved ?? fileTarget(action, null) };
  switch (action.category) {
    case "list_files":
      return {
        ...base,
        fields: [
          path,
          {
            kind: "element",
            value: action.glob === null ? "List this folder" : `Find files matching ${action.glob}`,
          },
        ],
      };
    case "read_file": {
      const from = action.offset ?? 1;
      const lines =
        action.offset === null && action.limit === null
          ? "Read this file"
          : `Read lines ${String(from)}–${String(from + (action.limit ?? 2_000) - 1)}`;
      return { ...base, fields: [path, { kind: "element", value: lines }] };
    }
    case "write_file": {
      const exists = prejudge?.kind === "ok" ? prejudge.exists : null;
      return {
        ...base,
        fields: [
          path,
          {
            kind: "element",
            value:
              exists === true
                ? "Replace the existing file"
                : exists === false
                  ? "Create a new file"
                  : "Write this file (replaces it if it exists)",
          },
          { kind: "content", value: desktopWritePreview(action.content) },
        ],
      };
    }
    case "copy_to_computer":
      return {
        ...base,
        fields: [path, { kind: "element", value: "Copy this file to the cloud computer" }],
      };
  }
}

/** 分片编码：节点线协议用普通 base64（不带 url 变体）。 */
function encodeBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

/** 分片解码：只认规范 base64（重新编码必须一致），避免宽松解码吞掉坏帧。 */
function decodeBase64(text: string): Uint8Array | null {
  const bytes = new Uint8Array(Buffer.from(text, "base64"));
  return encodeBase64(bytes) === text ? bytes : null;
}

/** POSIX 路径的字面规整（`.` / `..` / 重复斜杠），不碰文件系统。 */
function normalizePosix(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/** main 的结论 → 回给手机结果页的说明（写入与否以镜像为准）。 */
function pairingOutcomeOf(verdict: AddApproverVerdict): DesktopApproverPairingOutcome {
  switch (verdict) {
    case "added":
      return "added";
    case "denied":
    case "cancelled":
      return "denied";
    case "expired":
      return "expired";
    default:
      return "unavailable";
  }
}
