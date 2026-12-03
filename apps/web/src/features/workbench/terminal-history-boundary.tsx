// 本地历史顶端的边界提示（ADR-0028「本地历史」，SIGO-301）：herdr-core 只保留有限的历史，挂载时本地已全部重放，
// 滚到顶端之上没有更早的输出可取。只在本地 VT 路径、视口停在历史顶端时出现，不拦截指针。
export function TerminalHistoryBoundary({ atTop }: { readonly atTop: boolean }) {
  if (!atTop) return null;
  return (
    <p
      role="status"
      aria-live="polite"
      data-terminal-history-boundary=""
      className="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2 rounded-control border border-line bg-surface-card px-2 py-1 text-label text-fg-muted shadow-lift"
    >
      已是 core 保留的最早输出
    </p>
  );
}
