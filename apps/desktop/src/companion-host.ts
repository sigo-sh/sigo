import type { CompanionHolder, CompanionHostState } from "@sigo/environment/contract";
import { utilityProcess, type MessagePortMain, type UtilityProcess } from "electron";

import { companionMessageSchema } from "./companion-messages.ts";
import { watchHolderExit } from "./holder-exit.ts";
import type { CompanionDiagnosticEvent } from "./process-log.ts";

const STOP_TIMEOUT_MS = 5_000;
const MAX_RESTART_DELAY_MS = 30_000;
/**
 * 另一个 Companion 在服务时的兜底重试间隔。平时靠盯住持有者进程，它一退出就接手；
 * 兜底只防进程号被复用导致盯不到退出。
 */
const EXTERNAL_RETRY_MS = 60_000;
/** 启动前确认已有 Companion 在服务最多等这么久；超时按没有，自己托管（拿不到锁时子进程会回报持有者）。 */
const PROBE_TIMEOUT_MS = 2_000;

/**
 * 在 utility process 里托管 Companion。意外退出时按退避重启；stop() 先请求优雅停止
 * （关闭监听、断开中继、关闭本地存储），超时再强制结束。
 * 状态目录已被另一个 Companion（通常是命令行的 sigo）持有时进入 `external`：桌面作为客户端经本机凭据连它，
 * 不负责它的生命周期；盯住持有者进程，它退出后转入 `restarting` 接手托管，拿到锁后回到 `running`。
 * {@link launch} 先经 `probe` 确认（本机凭据 + loopback），确认在服务就不起子进程；没确认到才起子进程，
 * 子进程拿不到锁时回报持有者，同样进入 `external`。
 * 宿主只管生命周期（ADR-0014）：工作台窗口经 loopback 以本机主人身份访问 Companion，不经宿主消息同步状态。
 */
export class CompanionHost {
  readonly #entry: string;
  readonly #initialRestartDelay: number;
  #child: UtilityProcess | undefined;
  #stopping = false;
  #restartDelay: number;
  #restartAttempt = 0;
  #hadUnexpectedExit = false;
  #restartTimer: ReturnType<typeof setTimeout> | undefined;
  /** 本次启动收到的持有者；子进程退出时据此决定等它退出还是退避重启。 */
  #heldBy: CompanionHolder | undefined;
  /** 取消对持有者进程的盯守。 */
  #unwatchHolder: (() => void) | undefined;
  #state: CompanionHostState = { state: "stopped" };
  /** 等 Companion 可用的请求（{@link whenServing}）；状态变成可用时一起放行。 */
  readonly #waiting = new Set<() => void>();
  readonly #onStateChange: (state: CompanionHostState) => void;
  readonly #onDiagnostic: (event: CompanionDiagnosticEvent) => void;
  readonly #probe: (signal: AbortSignal) => Promise<CompanionHolder | undefined>;

  constructor(
    entry: string,
    options: {
      /** 托管状态变化时回调（主进程再推给渲染进程和托盘）。 */
      onStateChange?: (state: CompanionHostState) => void;
      /** 进程退出/重启/恢复的结构化脱敏诊断回调。 */
      onDiagnostic?: (event: CompanionDiagnosticEvent) => void;
      /** 状态目录上已在服务的 Companion 的持有者；没有时为 undefined（见 `findServingCompanion`）。 */
      probe?: (signal: AbortSignal) => Promise<CompanionHolder | undefined>;
      /** 意外退出后的首次重启退避延迟（毫秒，测试观测用，默认 1000）。 */
      restartDelayMs?: number;
    },
  ) {
    this.#entry = entry;
    this.#initialRestartDelay = options.restartDelayMs ?? 1_000;
    this.#restartDelay = this.#initialRestartDelay;
    this.#onStateChange = options.onStateChange ?? (() => undefined);
    this.#onDiagnostic = options.onDiagnostic ?? (() => undefined);
    this.#probe = options.probe ?? (() => Promise.resolve(undefined));
  }

  /** 当前托管状态。 */
  get state(): CompanionHostState {
    return this.#state;
  }

  #setState(state: CompanionHostState) {
    const current = this.#state;
    if (
      current.state === state.state &&
      (current.state !== "external" ||
        (state.state === "external" &&
          current.holder.pid === state.holder.pid &&
          current.holder.startedAt === state.holder.startedAt))
    )
      return;
    this.#state = state;
    if (this.serving) for (const release of this.#waiting) release();
    this.#onStateChange(state);
  }

  /**
   * 状态目录上有 Companion 在服务：本宿主托管的在运行，或另一个 Companion（命令行）在服务同一个状态目录，
   * 工作台经本机凭据连它。
   */
  get serving(): boolean {
    return this.#state.state === "running" || this.#state.state === "external";
  }

  /** 等到有 Companion 在服务；`signal` 中止时以它的原因拒绝。重启期间到达的请求在这里排队。 */
  whenServing(signal: AbortSignal): Promise<void> {
    if (this.serving) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const release = () => {
        this.#waiting.delete(release);
        signal.removeEventListener("abort", abort);
        resolve();
      };
      const abort = () => {
        this.#waiting.delete(release);
        reject(signal.reason);
      };
      if (signal.aborted) return abort();
      this.#waiting.add(release);
      signal.addEventListener("abort", abort, { once: true });
    });
  }

  /**
   * 启动或复查：已有 Companion 在服务就直接连它（`external`），不起子进程去抢锁；否则自己托管。
   * 也用于 `external` 时的兜底复查（防进程号复用导致盯不到持有者退出）。
   */
  async launch(): Promise<void> {
    if (this.#stopping || this.#child) return;
    const holder = await this.#probe(AbortSignal.timeout(PROBE_TIMEOUT_MS));
    if (this.#stopping || this.#child) return;
    if (holder) this.#adopt(holder);
    else this.start();
  }

  /** 连已在服务的 Companion：不起子进程，盯住持有者，它退出后接手托管。 */
  #adopt(holder: CompanionHolder) {
    clearTimeout(this.#restartTimer);
    this.#unwatchHolder?.();
    this.#setState({ state: "external", holder });
    this.#awaitHolderExit(holder);
  }

  start(): void {
    if (this.#stopping || this.#child) return;
    clearTimeout(this.#restartTimer);
    this.#unwatchHolder?.();
    this.#unwatchHolder = undefined;
    this.#heldBy = undefined;
    // 兜底重试期间保持 external，直到真正启动或换了持有者，免得状态来回闪。
    if (this.#state.state !== "external") this.#setState({ state: "restarting" });
    const child = utilityProcess.fork(this.#entry, [], {
      serviceName: "Sigo Companion",
      stdio: "inherit",
    });
    this.#child = child;
    child.on("message", (data: unknown) => {
      const message = companionMessageSchema.safeParse(data);
      if (!message.success) return;
      if (message.data === "ready") {
        const attempt = this.#restartAttempt;
        const recovered = this.#hadUnexpectedExit;
        this.#restartDelay = this.#initialRestartDelay;
        this.#restartAttempt = 0;
        this.#hadUnexpectedExit = false;
        this.#setState({ state: "running" });
        this.#onDiagnostic({ kind: "running", attempt, recovered });
      } else {
        this.#heldBy = message.data.holder;
        this.#setState({ state: "external", holder: message.data.holder });
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- UtilityProcess.postMessage 不是 window.postMessage，没有 targetOrigin 参数。
        child.postMessage("stop");
      }
    });
    child.once("exit", (code) => {
      this.#child = undefined;
      if (this.#stopping) return;
      if (this.#heldBy) {
        this.#awaitHolderExit(this.#heldBy);
        return;
      }
      this.#restartAttempt += 1;
      this.#hadUnexpectedExit = true;
      this.#setState({ state: "restarting" });
      this.#onDiagnostic({ kind: "exited", exitCode: code, attempt: this.#restartAttempt });
      console.error(`Companion exited (${code}); restarting in ${this.#restartDelay} ms.`);
      this.#restartTimer = setTimeout(() => this.start(), this.#restartDelay);
      this.#restartDelay = Math.min(this.#restartDelay * 2, MAX_RESTART_DELAY_MS);
    });
  }

  // 持有者退出时锁已释放：先转入 restarting（工作台据此在接手后重连终端流），再立即接手托管。
  #awaitHolderExit(holder: CompanionHolder) {
    this.#unwatchHolder = watchHolderExit(holder.pid, () => {
      this.#unwatchHolder = undefined;
      if (this.#stopping) return;
      this.#hadUnexpectedExit = true;
      this.#setState({ state: "restarting" });
      this.#onDiagnostic({ kind: "holder_exited" });
      this.start();
    });
    this.#restartTimer = setTimeout(() => void this.launch(), EXTERNAL_RETRY_MS);
  }

  /**
   * 把一条数据通道端口交给本宿主托管、正在运行的 Companion（SIGO-289），`cookie` 是窗口本机主人会话的 cookie。
   * 没在托管（命令行的 Companion 在服务、重启中、开发模式）时返回 false，端口不动，由调用方改走回环 WebSocket。
   */
  openRecords(port: MessagePortMain, cookie: string): boolean {
    const child = this.#child;
    if (!child || this.#state.state !== "running") return false;
    child.postMessage({ kind: "records", cookie }, [port]);
    return true;
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    clearTimeout(this.#restartTimer);
    this.#unwatchHolder?.();
    await this.#halt();
    this.#setState({ state: "stopped" });
  }

  // 先请求优雅停止，超时再强制结束。
  async #halt(): Promise<void> {
    const child = this.#child;
    if (!child) return;
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- UtilityProcess.postMessage 不是 window.postMessage，没有 targetOrigin 参数。
    child.postMessage("stop");
    const timer = setTimeout(() => child.kill(), STOP_TIMEOUT_MS);
    await exited;
    clearTimeout(timer);
  }
}
