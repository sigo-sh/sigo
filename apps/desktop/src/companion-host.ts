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

const STOP_TIMEOUT_MS = 5_000;
const DEVICE_REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESTART_DELAY_MS = 30_000;

/**
 * 在 utility process 里托管 Companion。意外退出时按退避重启；stop() 先请求优雅停止
 * （关闭监听、断开中继、关闭本地存储），超时再强制结束。
 */
export class CompanionHost {
  readonly #entry: string;
  #child: UtilityProcess | undefined;
  #stopping = false;
  #restarting = false;
  #restartDelay = 1_000;
  #restartTimer: ReturnType<typeof setTimeout> | undefined;
  #nextRequest = 1;
  readonly #requests = new Map<number, (result: DeviceResult | TicketResult | undefined) => void>();
  readonly #onDevicesChange: () => void;

  constructor(entry: string, options: { onDevicesChange: () => void }) {
    this.#entry = entry;
    this.#onDevicesChange = options.onDevicesChange;
  }

  start(): void {
    if (this.#stopping || this.#child) return;
    const child = utilityProcess.fork(this.#entry, [], {
      serviceName: "Sigo Companion",
      stdio: "inherit",
    });
    this.#child = child;
    child.on("message", (data: unknown) => {
      const message = companionMessageSchema.safeParse(data);
      if (!message.success) return;
      if (message.data === "ready") this.#restartDelay = 1_000;
      else if (message.data === "devices-changed") this.#onDevicesChange();
      else this.#requests.get(message.data.id)?.(message.data.result);
    });
    child.once("exit", (code) => {
      this.#child = undefined;
      // 进行中的设备操作结果未知：按失败交回，由用户在页面上核对后重试。
      for (const settle of this.#requests.values()) settle(undefined);
      if (this.#stopping || this.#restarting) return;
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

  /** 换了 core：优雅停止当前进程后立即重新启动，断开连向旧 core 的流。退出 App 期间不再启动。 */
  async restart(): Promise<void> {
    if (this.#stopping) return;
    clearTimeout(this.#restartTimer);
    this.#restarting = true;
    try {
      await this.#halt();
    } finally {
      this.#restarting = false;
    }
    if (this.#stopping) return;
    this.#restartDelay = 1_000;
    this.start();
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    clearTimeout(this.#restartTimer);
    await this.#halt();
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
