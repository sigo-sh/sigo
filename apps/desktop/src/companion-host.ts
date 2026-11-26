import type { CompanionHolder, CompanionHostState } from "@sigo/environment/contract";
import { utilityProcess, type UtilityProcess } from "electron";

import {
  companionMessageSchema,
  deviceResultSchema,
  ticketResultSchema,
  type DeviceAction,
  type DeviceResult,
  type ComputerControl,
  type DeviceControl,
  type TerminalViewers,
  type DesktopFocus,
  type DesktopPresence,
  type HostMessage,
  type TicketAction,
  type TicketResult,
} from "./companion-messages.ts";

const STOP_TIMEOUT_MS = 5_000;
const DEVICE_REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESTART_DELAY_MS = 30_000;
/** 被另一个 Companion 挡住时多久再试一次：对方退出后在这个间隔内接管。 */
const BLOCKED_RETRY_MS = 10_000;

/**
 * 在 utility process 里托管 Companion。意外退出时按退避重启；stop() 先请求优雅停止
 * （关闭监听、断开中继、关闭本地存储），超时再强制结束。
 * 状态目录已被另一个 Companion 持有时进入 `blocked_by_cli`：停掉这次启动，不走退避，
 * 每 BLOCKED_RETRY_MS 重试一次，拿到锁后回到 `running`。
 */
export class CompanionHost {
  readonly #entry: string;
  #child: UtilityProcess | undefined;
  #stopping = false;
  #restartDelay = 1_000;
  #restartTimer: ReturnType<typeof setTimeout> | undefined;
  /** 本次启动收到的持有者；子进程退出时据此决定低频重试还是退避重启。 */
  #blockedBy: CompanionHolder | undefined;
  #state: CompanionHostState = { state: "stopped" };
  #nextRequest = 1;
  readonly #requests = new Map<number, (result: DeviceResult | TicketResult | undefined) => void>();
  /** 工作台此刻持有操作权的终端；Companion 重启就绪后重新告知。 */
  readonly #computerControl = new Map<string, ComputerControl>();
  /** 接力用的最近一次焦点与离开状态；Companion 重启就绪后按原时间补发，接力结果不变。 */
  #desktopFocus: DesktopFocus | undefined;
  #desktopPresence: DesktopPresence | undefined;
  /** 设备经 Companion 持有的终端；Companion 退出时这些操作权随之失效。 */
  readonly #deviceControl = new Map<string, DeviceControl>();
  #onDeviceControl: ((control: DeviceControl) => void) | undefined;
  /** 工作台正在查看的终端；Companion 重启就绪后重新告知。 */
  readonly #computerViewers = new Map<string, TerminalViewers>();
  /** 设备经 Companion 查看的终端；Companion 退出时这些查看流随之断开。 */
  readonly #deviceViewers = new Map<string, TerminalViewers>();
  #onDeviceViewers: ((viewers: TerminalViewers) => void) | undefined;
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
      (current.state !== "blocked_by_cli" ||
        (state.state === "blocked_by_cli" &&
          current.holder.pid === state.holder.pid &&
          current.holder.startedAt === state.holder.startedAt))
    )
      return;
    this.#state = state;
    this.#onStateChange(state);
  }

  start(): void {
    if (this.#stopping || this.#child) return;
    clearTimeout(this.#restartTimer);
    this.#blockedBy = undefined;
    // 被挡住期间的重试保持 blocked_by_cli，直到真正启动或换了持有者，免得状态来回闪。
    if (this.#state.state !== "blocked_by_cli") this.#setState({ state: "restarting" });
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
        for (const control of this.#computerControl.values())
          this.#post({ kind: "computer-control", ...control });
        for (const viewers of this.#computerViewers.values())
          this.#post({ kind: "computer-viewers", ...viewers });
        // 先焦点后离开：Companion 按这个顺序才能复算出同一个接力。
        if (this.#desktopFocus) this.#post({ kind: "desktop-focus", ...this.#desktopFocus });
        if (this.#desktopPresence)
          this.#post({ kind: "desktop-presence", ...this.#desktopPresence });
      } else if (message.data === "devices-changed") this.#onDevicesChange();
      else if (message.data.kind === "device-control") {
        const { kind: _, ...control } = message.data;
        this.#setDeviceControl(control);
      } else if (message.data.kind === "device-viewers") {
        const { kind: _, ...viewers } = message.data;
        this.#setDeviceViewers(viewers);
      } else if (message.data.kind === "already-running") {
        this.#blockedBy = message.data.holder;
        this.#setState({ state: "blocked_by_cli", holder: message.data.holder });
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- UtilityProcess.postMessage 不是 window.postMessage，没有 targetOrigin 参数。
        child.postMessage("stop");
      } else this.#requests.get(message.data.id)?.(message.data.result);
    });
    child.once("exit", (code) => {
      this.#child = undefined;
      // 经这个 Companion 的接管随它一起结束。
      for (const control of this.#deviceControl.values())
        this.#setDeviceControl({ ...control, holder: null });
      for (const viewers of this.#deviceViewers.values())
        this.#setDeviceViewers({ ...viewers, viewers: [] });
      // 进行中的设备操作结果未知：按失败交回，由用户在页面上核对后重试。
      for (const settle of this.#requests.values()) settle(undefined);
      if (this.#stopping) return;
      if (this.#blockedBy) {
        this.#restartTimer = setTimeout(() => this.start(), BLOCKED_RETRY_MS);
        return;
      }
      this.#setState({ state: "restarting" });
      console.error(`Companion exited (${code}); restarting in ${this.#restartDelay} ms.`);
      this.#restartTimer = setTimeout(() => this.start(), this.#restartDelay);
      this.#restartDelay = Math.min(this.#restartDelay * 2, MAX_RESTART_DELAY_MS);
    });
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

  /** 工作台直连 core 接管（held）或放下某个终端：转告 Companion，并记住以便它重启后补发。 */
  setComputerControl(control: ComputerControl): void {
    const key = JSON.stringify([control.coreId, control.address]);
    if (control.held) this.#computerControl.set(key, control);
    else this.#computerControl.delete(key);
    this.#post({ kind: "computer-control", ...control });
  }

  /** 交给工作台：设备经 Companion 接管或放下终端时调用；挂上时先补上当前由设备持有的。 */
  followDeviceControl(listener: (control: DeviceControl) => void): void {
    this.#onDeviceControl = listener;
    for (const control of this.#deviceControl.values()) listener(control);
  }

  #setDeviceControl(control: DeviceControl) {
    const key = JSON.stringify([control.coreId, control.address]);
    if (control.holder) this.#deviceControl.set(key, control);
    else this.#deviceControl.delete(key);
    this.#onDeviceControl?.(control);
  }

  /** 工作台查看某个终端的情况变了：转告 Companion（在场投影），并记住以便它重启后补发。 */
  setComputerViewers(viewers: TerminalViewers): void {
    const key = JSON.stringify([viewers.coreId, viewers.address]);
    if (viewers.viewers.length) this.#computerViewers.set(key, viewers);
    else this.#computerViewers.delete(key);
    this.#post({ kind: "computer-viewers", ...viewers });
  }

  /** 交给工作台：设备经 Companion 查看的终端变了时调用；挂上时先补上当前在看的。 */
  followDeviceViewers(listener: (viewers: TerminalViewers) => void): void {
    this.#onDeviceViewers = listener;
    for (const viewers of this.#deviceViewers.values()) listener(viewers);
  }

  #setDeviceViewers(viewers: TerminalViewers) {
    const key = JSON.stringify([viewers.coreId, viewers.address]);
    if (viewers.viewers.length) this.#deviceViewers.set(key, viewers);
    else this.#deviceViewers.delete(key);
    this.#onDeviceViewers?.(viewers);
  }

  /** 工作台最后聚焦的终端变了：转告 Companion（接力），并记住以便它重启后补发。 */
  setDesktopFocus(focus: DesktopFocus): void {
    this.#desktopFocus = focus;
    this.#post({ kind: "desktop-focus", ...focus });
  }

  /** 电脑锁屏 / 空闲或用户回来：转告 Companion（接力），并记住以便它重启后补发。 */
  setDesktopPresence(presence: DesktopPresence): void {
    this.#desktopPresence = presence;
    this.#post({ kind: "desktop-presence", ...presence });
  }

  /** 换了 core 选择：让 Companion 中止连向旧 core 的流，下次连接重新取来源；不重启进程，中继不断。 */
  switchCore(): void {
    this.#post("switch-core");
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    clearTimeout(this.#restartTimer);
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
