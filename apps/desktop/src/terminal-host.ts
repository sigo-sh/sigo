import type { TerminalHostConnectMessage } from "@sigo/terminal-host/node";
import {
  MessageChannelMain,
  utilityProcess,
  type UtilityProcess,
  type WebContents,
} from "electron";

/** 主进程把端口发给渲染端用的 IPC 通道（preload 再转进页面）。 */
export const terminalHostChannels = {
  /** 渲染端 → 主进程：要一条 Host 端口（页面加载或重载时）。 */
  connect: "terminal-host-connect",
  /** 主进程 → preload：附带端口。 */
  port: "terminal-host-port",
} as const;

/**
 * 终端 Host 的 utility process（ADR-0017）。按需启动，意外退出后下次有窗口要端口时重启。主进程只做端口交接：
 * 每次 {@link connect} 新建一对 MessagePort，一头给 Host、一头给渲染端，之后不经手任何终端数据。
 * 与托管 Companion 分开两个进程：原生模块崩溃不带走 Companion，开发模式（不托管 Companion）也照常有 Host。
 */
export class TerminalHostProcess {
  readonly #entry: string;
  #child: UtilityProcess | undefined;

  constructor(entry: string) {
    this.#entry = entry;
  }

  #process(): UtilityProcess {
    if (this.#child) return this.#child;
    const child = utilityProcess.fork(this.#entry, [], {
      serviceName: "Sigo Terminal Host",
      stdio: "inherit",
    });
    child.once("exit", (code) => {
      if (this.#child === child) this.#child = undefined;
      if (code !== 0) console.error(`终端 Host 进程退出：${code}`);
    });
    this.#child = child;
    return child;
  }

  /** 给这个渲染端接一条 Host 端口。 */
  connect(target: WebContents): void {
    const { port1, port2 } = new MessageChannelMain();
    const message: TerminalHostConnectMessage = { kind: "connect" };
    this.#process().postMessage(message, [port1]);
    target.postMessage(terminalHostChannels.port, null, [port2]);
  }

  /** 退出 App 时结束 Host 进程。 */
  stop(): void {
    this.#child?.kill();
    this.#child = undefined;
  }
}
