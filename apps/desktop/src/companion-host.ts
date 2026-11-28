import type { CompanionHolder, CompanionHostState } from "@sigo/environment/contract";
import { utilityProcess, type UtilityProcess } from "electron";

import {
  companionMessageSchema,
  deviceResultSchema,
  ticketResultSchema,
  type DeviceAction,
  type DeviceResult,
  type HostMessage,
  type TicketAction,
  type TicketResult,
} from "./companion-messages.ts";
import { watchHolderExit } from "./holder-exit.ts";

const STOP_TIMEOUT_MS = 5_000;
const DEVICE_REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESTART_DELAY_MS = 30_000;
/**
 * 另一个 Companion 在服务时的兜底重试间隔。平时靠盯住持有者进程，它一退出就接手；
 * 兜底只防进程号被复用导致盯不到退出。
 */
const EXTERNAL_RETRY_MS = 60_000;

/**
 * 在 utility process 里托管 Companion。意外退出时按退避重启；stop() 先请求优雅停止
 * （关闭监听、断开中继、关闭本地存储），超时再强制结束。
 * 状态目录已被另一个 Companion（通常是命令行的 sigo）持有时进入 `external`：停掉这次启动，桌面作为客户端
 * 经本机凭据连它，不负责它的生命周期；盯住持有者进程，它退出后转入 `restarting` 接手托管，拿到锁后回到 `running`。
 * 宿主只管生命周期（ADR-0014）：工作台窗口经 loopback 以本机主人身份访问 Companion，不经宿主消息同步状态。
 */
export class CompanionHost {
  readonly #entry: string;
  #child: UtilityProcess | undefined;
  #stopping = false;
  #restartDelay = 1_000;
  #restartTimer: ReturnType<typeof setTimeout> | undefined;
  /** 本次启动收到的持有者；子进程退出时据此决定等它退出还是退避重启。 */
  #heldBy: CompanionHolder | undefined;
  /** 取消对持有者进程的盯守。 */
  #unwatchHolder: (() => void) | undefined;
  #state: CompanionHostState = { state: "stopped" };
  #nextRequest = 1;
  readonly #requests = new Map<number, (result: DeviceResult | TicketResult | undefined) => void>();
  /** 等 Companion 可用的请求（{@link whenServing}）；状态变成可用时一起放行。 */
  readonly #waiting = new Set<() => void>();
  readonly #onDevicesChange: () => void;
  readonly #onStateChange: (state: CompanionHostState) => void;

  constructor(
    entry: string,
    options: {
      onDevicesChange: () => void;
      /** 托管状态变化时回调（主进程再推给渲染进程和托盘）。 */
      onStateChange?: (state: CompanionHostState) => void;
    },
  ) {
    this.#entry = entry;
    this.#onDevicesChange = options.onDevicesChange;
    this.#onStateChange = options.onStateChange ?? (() => undefined);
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
        this.#restartDelay = 1_000;
        this.#setState({ state: "running" });
      } else if (message.data === "devices-changed") this.#onDevicesChange();
      else if (message.data.kind === "already-running") {
        this.#heldBy = message.data.holder;
        this.#setState({ state: "external", holder: message.data.holder });
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- UtilityProcess.postMessage 不是 window.postMessage，没有 targetOrigin 参数。
        child.postMessage("stop");
      } else this.#requests.get(message.data.id)?.(message.data.result);
    });
    child.once("exit", (code) => {
      this.#child = undefined;
      // 进行中的设备操作结果未知：按失败交回，由用户在页面上核对后重试。
      for (const settle of this.#requests.values()) settle(undefined);
      if (this.#stopping) return;
      if (this.#heldBy) {
        this.#awaitHolderExit(this.#heldBy);
        return;
      }
      this.#setState({ state: "restarting" });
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
      this.#setState({ state: "restarting" });
      this.start();
    });
    this.#restartTimer = setTimeout(() => this.start(), EXTERNAL_RETRY_MS);
  }

  /** 账号链接变了：让 Companion 按新链接重连中继。 */
  refreshRelay(): void {
    this.#post("refresh-relay");
  }

  /**
   * 请 Companion 在环境本机执行设备操作。Companion 未运行、超时或本地存储出错时抛错；
   * 结果未知的操作不自动重试。
   */
  async devices(request: DeviceAction): Promise<DeviceResult> {
    return deviceResultSchema.parse(
      await this.#request((id) => ({ kind: "devices", id, request })),
    );
  }

  /** 请 Companion 在环境本机签发、查看或作废 AddDeviceTicket；失败方式同 devices()。 */
  async tickets(request: TicketAction): Promise<TicketResult> {
    return ticketResultSchema.parse(
      await this.#request((id) => ({ kind: "tickets", id, request })),
    );
  }

  // 应答按 id 配对；调用方再按各自的结果 schema 收窄。
  #request(message: (id: number) => HostMessage): Promise<DeviceResult | TicketResult> {
    const id = this.#nextRequest++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => settle(undefined), DEVICE_REQUEST_TIMEOUT_MS);
      const settle = (result: DeviceResult | TicketResult | undefined) => {
        clearTimeout(timer);
        this.#requests.delete(id);
        if (result) resolve(result);
        else reject(new Error("Companion request failed."));
      };
      this.#requests.set(id, settle);
      if (!this.#post(message(id))) settle(undefined);
    });
  }

  #post(message: HostMessage): boolean {
    if (!this.#child) return false;
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- UtilityProcess.postMessage 不是 window.postMessage，没有 targetOrigin 参数。
    this.#child.postMessage(message);
    return true;
  }

  /** 换了 core 选择：让 Companion 中止连向旧 core 的流，下次连接重新取来源；不重启进程，中继不断。 */
  switchCore(): void {
    this.#post("switch-core");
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
