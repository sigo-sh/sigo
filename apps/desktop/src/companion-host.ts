import { utilityProcess, type UtilityProcess } from "electron";

const STOP_TIMEOUT_MS = 5_000;
const MAX_RESTART_DELAY_MS = 30_000;

/**
 * 在 utility process 里托管 Companion。意外退出时按退避重启；stop() 先请求优雅停止
 * （关闭监听、断开中继、关闭本地存储），超时再强制结束。
 */
export class CompanionHost {
  readonly #entry: string;
  #child: UtilityProcess | undefined;
  #stopping = false;
  #restartDelay = 1_000;
  #restartTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(entry: string) {
    this.#entry = entry;
  }

  start(): void {
    if (this.#stopping || this.#child) return;
    const child = utilityProcess.fork(this.#entry, [], {
      serviceName: "Herdbeat Companion",
      stdio: "inherit",
    });
    this.#child = child;
    child.on("message", (message: unknown) => {
      if (message === "ready") this.#restartDelay = 1_000;
    });
    child.once("exit", (code) => {
      this.#child = undefined;
      if (this.#stopping) return;
      console.error(`Companion exited (${code}); restarting in ${this.#restartDelay} ms.`);
      this.#restartTimer = setTimeout(() => this.start(), this.#restartDelay);
      this.#restartDelay = Math.min(this.#restartDelay * 2, MAX_RESTART_DELAY_MS);
    });
  }

  /** 账号链接变了：让 Companion 按新链接重连中继。 */
  refreshRelay(): void {
    this.#child?.postMessage("refresh-relay");
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    clearTimeout(this.#restartTimer);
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
