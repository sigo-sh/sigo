// 本地历史顶端的边界提示（ADR-0028「本地历史」，SIGO-301）：herdr-core 只保留有限的历史，挂载时本地已全部重放，
// 滚到顶端之上没有更早的输出可取。只在视口停在历史顶端时出现，不拦截指针。
// 两种到顶要分开说：本地历史没被裁过，顶端就是挂载时 core 给的最早一行；已满上限则更早的输出可能被本地裁掉了。
interface HistoryBoundaryProps {
  readonly atTop: boolean;
  /** 本地历史行数已到保留上限。 */
  readonly trimmed: boolean;
}

export function TerminalHistoryBoundary({ atTop, trimmed }: HistoryBoundaryProps) {
  if (!atTop) return null;
  return (
    <p
      role="status"
      aria-live="polite"
      data-terminal-history-boundary={trimmed ? "trimmed" : "earliest"}
      className="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2 rounded-capsule border border-line bg-surface-card px-2 py-1 text-label text-fg-muted shadow-lift"
    >
      {trimmed ? "Earlier output exceeded retention limit" : "Earliest available output"}
    </p>
  );
}
