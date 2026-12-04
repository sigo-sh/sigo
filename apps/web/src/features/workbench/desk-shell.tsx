import type { ReactNode } from "react";

/**
 * Full-window workbench shell: sidebar and main area (tab bar / pane area / status bar) share one grid.
 * Renders the same root element whether or not the sidebar is present, keeping the main area's tree position stable so it does not remount when the sidebar appears.
 */
export function DeskShell({
  sidebar,
  sidebarCollapsed,
  dimMain,
  children,
}: {
  /** Sidebar; when omitted, the root acts as a transparent container (`contents`) occupying no grid track. */
  sidebar?: ReactNode;
  /** Whether the sidebar is collapsed; applies only when the sidebar is present. */
  sidebarCollapsed: boolean;
  /** Whether to dim the main area (local core disconnected); sidebar and status bar stay unchanged. */
  dimMain: boolean;
  /** Main area: tab bar, pane area, and status bar. */
  children: ReactNode;
}) {
  const hasSidebar = Boolean(sidebar);
  return (
    <div
      className={hasSidebar ? "workbench-shell" : "contents"}
      data-sidebar={hasSidebar ? (sidebarCollapsed ? "collapsed" : "expanded") : undefined}
      data-core={hasSidebar && dimMain ? "lost" : undefined}
    >
      {sidebar}
      {children}
    </div>
  );
}
