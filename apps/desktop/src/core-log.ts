// 连接日志（DeskStateCoreLost 画板「查看连接日志」）：工作台每次向本机 core 读目录的结果。
// 只记连通状态的变化（连上、连不上、原因变了）和改选 core，留在内存里，最多 MAX_ENTRIES 条；不落盘。

const MAX_ENTRIES = 200;

export interface CoreLogEntry {
  /** 毫秒时间戳。 */
  at: number;
  kind: "connected" | "unreachable" | "selected";
  /** 连上时写终端数，连不上时写原因，改选时写新的 socket。 */
  detail: string;
}

export class CoreLog {
  readonly #entries: CoreLogEntry[] = [];

  /** 读到目录：只在从断开（或刚启动）变为连上时记一条，写明连的是哪些 socket。 */
  connected(sockets: readonly string[], terminals: number) {
    if (this.#entries.at(-1)?.kind === "connected") return;
    this.#push("connected", `${sockets.join("、")} · ${terminals} 个终端`);
  }

  /** 读目录失败：同一原因连续出现只记第一次，避免退避重试刷屏。本机扫描不到任何 socket 时单独写明。 */
  unreachable(sockets: readonly string[], error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    const detail = sockets.length ? `${sockets.join("、")}：${reason}` : "本机没有找到 core socket";
    const last = this.#entries.at(-1);
    if (last?.kind === "unreachable" && last.detail === detail) return;
    this.#push("unreachable", detail);
  }

  selected(socket: string) {
    this.#push("selected", socket);
  }

  entries(): CoreLogEntry[] {
    return [...this.#entries];
  }

  #push(kind: CoreLogEntry["kind"], detail: string) {
    this.#entries.push({ at: Date.now(), kind, detail });
    if (this.#entries.length > MAX_ENTRIES)
      this.#entries.splice(0, this.#entries.length - MAX_ENTRIES);
  }
}
