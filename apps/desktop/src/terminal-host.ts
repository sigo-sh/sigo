import type { TerminalHostConnectMessage } from "@sigo/terminal-host/node";
import {
  MessageChannelMain,
  utilityProcess,
  type MessagePortMain,
  type WebContents,
} from "electron";

import type { TerminalHostDiagnosticEvent } from "./process-log.ts";
import {
  TerminalHostSupervisor,
  type TerminalHostProcessState,
} from "./terminal-host-supervisor.ts";

/** 主进程把端口与生命周期状态发给渲染端用的 IPC 通道（preload 再转进页面）。 */
export const terminalHostChannels = {
  /** 渲染端 → 主进程：要一条 Host 端口（页面加载或重载时）。 */
  connect: "terminal-host-connect",
  /** 主进程 → preload：附带端口（页面要的，或 Host 进程重启后主动补发的）。 */
  port: "terminal-host-port",
  /** 主进程 → preload：终端 Host 进程运行 / 重启中 / 停止状态。 */
  status: "terminal-host-status",
} as const;

/**
 * 终端 Host 的 utility process（ADR-0017）。按需启动；意外退出后退避重启，起来后给已开窗口重新交接端口
 * （监管逻辑见 {@link TerminalHostSupervisor}）。主进程只做端口交接与生命周期广播：每次新建一对 MessagePort，
 * 一头给 Host、一头给渲染端，之后不经手任何终端数据。
 * 与托管 Companion 分开两个进程：原生模块崩溃不带走 Companion，开发模式（不托管 Companion）也照常有 Host。
 */
export class TerminalHostProcess {
  readonly #supervisor: TerminalHostSupervisor<WebContents, MessagePortMain>;
  readonly #targets = new Set<WebContents>();

  constructor(
    entry: string,
    attachmentScope: (target: WebContents) => string | undefined,
    options?: {
      baseDelayMs?: number;
      onDiagnostic?: (event: TerminalHostDiagnosticEvent) => void;
    },
  ) {
    this.#supervisor = new TerminalHostSupervisor({
      fork() {
        const child = utilityProcess.fork(entry, [], {
          serviceName: "Sigo Terminal Host",
          stdio: "inherit",
        });
        return {
          connect(port, target) {
            const scope = attachmentScope(target);
            const message: TerminalHostConnectMessage = {
              kind: "connect",
              ...(scope && { scope }),
            };
            child.postMessage(message, [port]);
          },
          kill: () => child.kill(),
          onSpawn: (listener) => child.once("spawn", listener),
          onExit: (listener) => child.once("exit", listener),
        };
      },
      channel() {
        const { port1, port2 } = new MessageChannelMain();
        return { host: port1, renderer: port2 };
      },
      deliver: (target, port) => target.postMessage(terminalHostChannels.port, null, [port]),
      alive: (target) => !target.isDestroyed(),
      now: () => performance.now(),
      ...(options?.baseDelayMs !== undefined && { baseDelayMs: options.baseDelayMs }),
      ...(options?.onDiagnostic && { onDiagnostic: options.onDiagnostic }),
      onStateChange: (state) => this.#broadcastStatus(state),
      log: (message) => console.error(message),
    });
  }

  #broadcastStatus(state: TerminalHostProcessState): void {
    for (const target of this.#targets) {
      if (target.isDestroyed()) {
        this.#targets.delete(target);
        continue;
      }
      target.send(terminalHostChannels.status, state);
    }
  }

  /** 给这个渲染端接一条 Host 端口，并同步当前 Host 进程状态。 */
  connect(target: WebContents): void {
    this.#targets.add(target);
    this.#supervisor.connect(target);
    if (!target.isDestroyed()) {
      target.send(terminalHostChannels.status, this.#supervisor.state);
    }
  }

  /** 退出 App 时结束 Host 进程（之后不再重启）。 */
  stop(): void {
    this.#supervisor.stop();
  }
}
