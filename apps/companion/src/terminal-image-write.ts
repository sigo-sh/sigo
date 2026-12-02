import type { DirectAttachment, LoadedTerminalHost } from "@sigo/terminal-host/node";
import type { TerminalGrid } from "@sigo/terminals/contract";

type Result = "written" | "unsent" | "unknown";
type Lease = { valid(): boolean; release(): void };
type NativeHost = Extract<LoadedTerminalHost, { kind: "loaded" }>["native"];

/** 观察与 active attach 都核对原实例，只在已建立的 active 通道上写一次。 */
export function writeTerminalImage(
  host: NativeHost,
  route: DirectAttachment,
  grid: TerminalGrid,
  bracketed: boolean,
  path: string,
  signal: AbortSignal,
  claim: () => Lease | undefined,
): Promise<Result> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve("unsent");
    const argument =
      process.platform === "win32"
        ? `"${path.replaceAll('"', '""')}"`
        : `'${path.replaceAll("'", "'\\''")}'`;
    const bytes = Buffer.from(bracketed ? `\x1b[200~${argument}\x1b[201~` : argument);
    let matched = false;
    let lease: Lease | undefined;
    let attempted = false;
    let settled = false;
    const uncertain = () => settle(attempted ? "unknown" : "unsent");
    const limit = setTimeout(uncertain, 5_000);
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
            event.direct &&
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
