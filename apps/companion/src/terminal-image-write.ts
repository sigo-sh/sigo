import type { HostAttachment, LoadedTerminalHost } from "@sigo/terminal-host/node";
import { TERMINAL_IMAGE_WRITE_TIMEOUT_MS, type TerminalGrid } from "@sigo/terminals/contract";

type Result = "written" | "unsent" | "unknown";
type Lease = { valid(): boolean; release(): void };
type NativeHost = Extract<LoadedTerminalHost, { kind: "loaded" }>["native"];

/** Windows 路径只在前台 shell 已识别时使用该 shell 独有的引用规则。 */
export function terminalImagePathArgument(path: string, foreground?: string): string | undefined {
  if (path.length > 4096 || /\p{Cc}/u.test(path)) return;
  if (path.startsWith("/")) return `'${path.replaceAll("'", "'\\''")}'`;
  if (!(/^[a-z]:\\/i.test(path) || path.startsWith("\\\\")) || path.includes('"')) return;
  const shell = foreground?.toLowerCase().replace(/\.exe$/u, "");
  if (shell === "powershell" || shell === "pwsh") return `'${path.replace(/['‘’‚‛]/gu, "$&$&")}'`;
  // cmd 的环境变量和延迟展开依赖会话设置，无法确认时拒绝插入。
  if (/[%!]/u.test(path)) return;
  if (shell === "cmd" || !/[$`“”„‟]/u.test(path)) return `"${path}"`;
}

/** 观察与 active attach 都核对原实例，只在已建立的 active 通道上写一次。 */
export function writeTerminalImage(
  host: NativeHost,
  route: HostAttachment,
  grid: TerminalGrid,
  bracketed: boolean,
  argument: string,
  signal: AbortSignal,
  claim: () => Lease | undefined,
): Promise<Result> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve("unsent");
    const bytes = Buffer.from(bracketed ? `\x1b[200~${argument}\x1b[201~` : argument);
    let matched = false;
    let lease: Lease | undefined;
    let attempted = false;
    let settled = false;
    const uncertain = () => settle(attempted ? "unknown" : "unsent");
    const limit = setTimeout(uncertain, TERMINAL_IMAGE_WRITE_TIMEOUT_MS);
    function settle(result: Result) {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      signal.removeEventListener("abort", uncertain);
      observation.close();
      lease?.release();
      resolve(result);
    }
    const observation = host.observeTerminal(
      [route.socket],
      route.coreId,
      route.address,
      (event) => {
        if (settled) return;
        if (event.kind === "route") {
          matched =
            event.direct === !route.machine &&
            event.machine?.hostCoreId === route.machine?.hostCoreId &&
            event.machine?.name === route.machine?.name &&
            event.socket === route.socket &&
            event.instance?.pid === route.pid &&
            event.instance.createdMs === route.createdMs;
          if (!matched) settle("unsent");
        } else if (event.kind === "frame" && event.frame[1] === 1 && !lease) {
          if (!matched || signal.aborted || !observation.guardedPaste) return settle("unsent");
          lease = claim();
          if (!lease) return settle("unsent");
          observation.take(grid.cols, grid.rows, 1);
        } else if (event.kind === "control") {
          if (event.state !== "active") return uncertain();
          if (attempted) return;
          if (signal.aborted || !lease?.valid() || !observation.guardedPaste)
            return settle("unsent");
          attempted = true;
          observation.guardedPaste(0, bytes, 1, bracketed);
        } else if (
          event.kind === "written" ||
          event.kind === "unsent" ||
          event.kind === "unknown"
        ) {
          settle(event.kind);
        } else if (event.kind === "end") uncertain();
      },
      { reportRoute: true, expectedPid: route.pid, expectedCreatedMs: route.createdMs },
    );
    signal.addEventListener("abort", uncertain, { once: true });
  });
}
