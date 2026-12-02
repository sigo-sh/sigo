import type { TerminalHostSelection } from "@sigo/terminal-host/client";
import type { ScreenMirror, TerminalSubscription } from "@sigo/terminal-host/client";
import type { TerminalRange, TerminalViewHost } from "@sigo/terminal-view";

// 终端视图的选区手势与回看搜索（SIGO-192）交给终端 Host（libghostty-vt，与 Ghostty 一致）。视图按镜像行号说话，
// Host 按历史序号说话，这里经镜像换算（React-free）。

function toView(mirror: ScreenMirror, range: TerminalHostSelection): TerminalRange {
  return {
    start: { row: mirror.rowOfSequence(range.start.row), col: range.start.col },
    end: { row: mirror.rowOfSequence(range.end.row), col: range.end.col },
    rectangle: range.rectangle,
  };
}

export function terminalViewHost(
  subscription: Pick<TerminalSubscription, "select" | "search" | "searchAvailable">,
  mirror: ScreenMirror,
  visibleGrid: () => number | undefined = () => 0,
): TerminalViewHost & Required<Pick<TerminalViewHost, "select">> {
  return {
    async select(gesture) {
      const grid = visibleGrid();
      if (grid === undefined) return null;
      const outcome = await subscription.select({
        ...gesture,
        row: Math.max(0, mirror.sequenceOfRow(gesture.row)),
      });
      if (!outcome || grid !== visibleGrid()) return null;
      return {
        selection: outcome.selection && toView(mirror, outcome.selection),
        clicks: outcome.clicks,
        ...(outcome.text !== undefined && { text: outcome.text }),
      };
    },
    searchAvailable: () => subscription.searchAvailable?.() ?? false,
    async search(query, options, signal, page) {
      const outcome = await subscription.search(
        query,
        page ? { ...options, page } : options,
        signal,
      );
      if (!outcome) return null;
      if (outcome.isCurrent?.() === false) return { status: "stale", total: 0, matches: [] };
      const matches = outcome.matches.map((match) => toView(mirror, match));
      const rows = mirror.getScrollbackLength() + mirror.getDimensions().rows;
      if (outcome.snapshot && matches.some(({ start, end }) => start.row < 0 || end.row >= rows))
        return { status: "stale", total: 0, matches: [] };
      return {
        ...outcome,
        matches,
      };
    },
  };
}
