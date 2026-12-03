import type { TerminalHostDiagnosticEvent } from "./process-log.ts";

/** Host 子进程在监管里用到的成员（Electron 的 utilityProcess 由 terminal-host.ts 适配）。 */
export interface TerminalHostChild<Port, Target> {
  /** 把一对端口的 Host 那头交给进程（`{kind: "connect"}`）。 */
  connect(port: Port, target: Target): void;
  kill(): void;
  onSpawn(listener: () => void): void;
  onExit(listener: (code: number) => void): void;
}

/** 终端 Host 子进程生命周期状态（推给渲染端按范围展示，绝不误判为 core 失联）。 */
export type TerminalHostProcessState =
  | { readonly state: "running" }
  | { readonly state: "restarting"; readonly attempt: number; readonly nextRetryAt: number }
  | { readonly state: "stopped"; readonly attempt: number; readonly nextRetryAt: null };

export interface TerminalHostSupervisorOptions<Target, Port> {
  fork(): TerminalHostChild<Port, Target>;
  /** 新建一对端口：一头给 Host，一头给渲染端。 */
  channel(): { readonly host: Port; readonly renderer: Port };
  /** 把渲染端那头交给窗口（经 preload 投进页面）。 */
  deliver(target: Target, port: Port): void;
  /** 窗口还在（没销毁）。 */
  alive(target: Target): boolean;
  now(): number;
  /** 墙钟毫秒（用于向渲染端报告下次重启倒计时）；默认 `Date.now()`。 */
  wallNow?(): number;
  /** 重启基础延迟覆盖（测试观测用，默认 `TERMINAL_HOST_RESTART.baseDelayMs`）。 */
  baseDelayMs?: number;
  /** Host 子进程运行/重启/停止状态变化回调。 */
  onStateChange?(state: TerminalHostProcessState): void;
  /** Host 退出/重启/恢复的结构化脱敏诊断回调。 */
  onDiagnostic?(event: TerminalHostDiagnosticEvent): void;
  log(message: string): void;
}

/**
 * 重启策略：第一次等 `baseDelayMs`，之后每次加倍、封顶 `maxDelayMs`；连续 `maxAttempts` 次都没稳定下来就停，
 * 等下次窗口要端口（页面重载）再试。进程起来后连续跑满 `stableMs` 才算稳定，下次崩溃退避从头算。
 */
export const TERMINAL_HOST_RESTART = {
  baseDelayMs: 250,
  maxDelayMs: 8_000,
  maxAttempts: 5,
  stableMs: 30_000,
} as const;

/**
 * 终端 Host 进程的监管（ADR-0017）：按需启动，进程起来（spawn）后才交接端口；意外退出时按
 * {@link TERMINAL_HOST_RESTART} 退避重启，起来后给每个还开着、要过端口的窗口重新交接一条（页面换端口、
 * 在新端口上重新订阅，拿整屏快照恢复画面）。没有窗口时不急着重启，等下次要端口。退出 App 时不重启。
 */
export class TerminalHostSupervisor<Target, Port> {
  readonly #options: TerminalHostSupervisorOptions<Target, Port>;
  /** 要过端口的窗口：Host 重启后都重新交接一条。 */
  readonly #targets = new Set<Target>();
  /** 进程起来之前要端口的窗口：spawn 时交接。 */
  readonly #pending = new Set<Target>();
  #child: TerminalHostChild<Port, Target> | undefined;
  #spawned = false;
  #spawnedAt = 0;
  /** 连续没稳定下来的重启次数。 */
  #failures = 0;
  #hadUnexpectedExit = false;
  #restart: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;
  #state: TerminalHostProcessState = { state: "running" };

  constructor(options: TerminalHostSupervisorOptions<Target, Port>) {
    this.#options = options;
  }

  /** 当前 Host 子进程状态。 */
  get state(): TerminalHostProcessState {
    return this.#state;
  }

  #setState(state: TerminalHostProcessState): void {
    this.#state = state;
    this.#options.onStateChange?.(state);
  }

  /** 给这个窗口接一条 Host 端口（页面加载或重载时）。Host 不在时（含放弃重启之后）重新起。 */
  connect(target: Target): void {
    if (this.#stopped) return;
    this.#targets.add(target);
    if (this.#child && this.#spawned) return this.#hand(target);
    this.#pending.add(target);
    if (this.#child) return;
    // 窗口主动要端口（页面重载）：不等退避，失败计数从头算。
    clearTimeout(this.#restart);
    this.#restart = undefined;
    this.#failures = 0;
    this.#start();
  }

  /** 退出 App 时结束 Host 进程，之后不再重启。 */
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#restart);
    this.#restart = undefined;
    const child = this.#child;
    this.#child = undefined;
    child?.kill();
  }

  #hand(target: Target): void {
    if (!this.#child || !this.#options.alive(target)) {
      this.#targets.delete(target);
      return;
    }
    const { host, renderer } = this.#options.channel();
    this.#child.connect(host, target);
    this.#options.deliver(target, renderer);
  }

  #start(): void {
    const child = this.#options.fork();
    this.#child = child;
    this.#spawned = false;
    child.onSpawn(() => {
      if (this.#child !== child) return;
      this.#spawned = true;
      this.#spawnedAt = this.#options.now();
      const recovered = this.#hadUnexpectedExit;
      this.#hadUnexpectedExit = false;
      this.#setState({ state: "running" });
      this.#options.onDiagnostic?.({
        kind: "running",
        attempt: this.#failures,
        recovered,
      });
      const waiting = [...this.#pending];
      this.#pending.clear();
      for (const target of waiting) this.#hand(target);
    });
    child.onExit((code) => {
      if (this.#child !== child) return;
      const ran = this.#spawned ? this.#options.now() - this.#spawnedAt : 0;
      this.#child = undefined;
      this.#spawned = false;
      if (this.#stopped) return;
      this.#hadUnexpectedExit = true;
      this.#options.log(`终端 Host 进程退出：${code}`);
      if (ran >= TERMINAL_HOST_RESTART.stableMs) this.#failures = 0;
      this.#scheduleRestart(code);
    });
  }

  #scheduleRestart(exitCode: number): void {
    for (const target of this.#targets)
      if (!this.#options.alive(target)) this.#targets.delete(target);
    // 重启后要交接的窗口：之前要过端口的全部（含还没交接上的）。
    for (const target of this.#targets) this.#pending.add(target);
    if (this.#pending.size === 0) {
      this.#options.onDiagnostic?.({
        kind: "exited",
        exitCode,
        attempt: this.#failures,
        stopped: false,
      });
      return;
    }
    if (this.#failures >= TERMINAL_HOST_RESTART.maxAttempts) {
      this.#options.log(
        `终端 Host 连续 ${this.#failures} 次重启都没稳定下来，停止重启；重新载入页面会再试`,
      );
      this.#pending.clear();
      this.#setState({ state: "stopped", attempt: this.#failures, nextRetryAt: null });
      this.#options.onDiagnostic?.({
        kind: "exited",
        exitCode,
        attempt: this.#failures,
        stopped: true,
      });
      return;
    }
    const baseDelay = this.#options.baseDelayMs ?? TERMINAL_HOST_RESTART.baseDelayMs;
    const delay = Math.min(baseDelay * 2 ** this.#failures, TERMINAL_HOST_RESTART.maxDelayMs);
    this.#failures++;
    const wallNow = this.#options.wallNow?.() ?? Date.now();
    this.#setState({ state: "restarting", attempt: this.#failures, nextRetryAt: wallNow + delay });
    this.#options.onDiagnostic?.({
      kind: "exited",
      exitCode,
      attempt: this.#failures,
      stopped: false,
    });
    this.#restart = setTimeout(() => {
      this.#restart = undefined;
      if (!this.#stopped && !this.#child) this.#start();
    }, delay);
  }
}
