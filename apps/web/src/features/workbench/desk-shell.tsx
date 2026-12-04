import { MOTION_DURATION } from "@sigo/design-tokens";
import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";

export type SidebarPhase = "expanded" | "collapsing" | "collapsed" | "expanding";

const NARROW_VIEWPORT = "(max-width: 720px)";
const TRANSITION_FALLBACK_BUFFER_MS = 60;

const SidebarPhaseContext = createContext<SidebarPhase>("expanded");

/** Current visual lifecycle phase of the DeskShell sidebar; `"expanded"` when rendered outside a DeskShell. */
export function useSidebarPhase(): SidebarPhase {
  return use(SidebarPhaseContext);
}

/** Whether the DeskShell sidebar is actively animating between expanded and collapsed widths. */
export function useSidebarTransitioning(): boolean {
  const phase = useSidebarPhase();
  return phase === "collapsing" || phase === "expanding";
}

function subscribeNarrowViewport(onChange: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => undefined;
  const media = window.matchMedia(NARROW_VIEWPORT);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getNarrowViewportSnapshot() {
  return typeof window !== "undefined" && (window.matchMedia?.(NARROW_VIEWPORT).matches ?? false);
}

function getNarrowViewportServerSnapshot() {
  return false;
}

function useNarrowViewport(): boolean {
  return useSyncExternalStore(
    subscribeNarrowViewport,
    getNarrowViewportSnapshot,
    getNarrowViewportServerSnapshot,
  );
}

function visibleExpandButton(shell: HTMLElement): HTMLElement | null {
  return shell.querySelector<HTMLElement>(
    '.workbench-tabs [data-sidebar-expand]:not([data-scene-role="hidden"] *, [data-layer-hidden] *)',
  );
}

function collapseButton(shell: HTMLElement): HTMLElement | null {
  return shell.querySelector<HTMLElement>(".workbench-sidebar [data-sidebar-collapse]");
}

/**
 * Tracks DeskShell's sidebar animation lifecycle (`expanded` | `collapsing` | `collapsed` | `expanding`).
 * Registers `transitionend` in `useLayoutEffect` (before focus-induced style recalc) so 0.01ms reduced-motion transitions settle immediately without waiting on the fallback timer.
 */
function useSidebarTransitionPhase(
  shellRef: RefObject<HTMLDivElement | null>,
  hasSidebar: boolean,
  sidebarCollapsed: boolean,
): SidebarPhase {
  const narrow = useNarrowViewport();
  const [trackedCollapsed, setTrackedCollapsed] = useState(sidebarCollapsed);
  const [phase, setPhase] = useState<SidebarPhase>(() =>
    sidebarCollapsed ? "collapsed" : "expanded",
  );

  if (trackedCollapsed !== sidebarCollapsed) {
    setTrackedCollapsed(sidebarCollapsed);
    if (!hasSidebar || narrow) {
      setPhase(sidebarCollapsed ? "collapsed" : "expanded");
    } else {
      setPhase(sidebarCollapsed ? "collapsing" : "expanding");
    }
  }

  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell || !hasSidebar) return;
    if (phase !== "collapsing" && phase !== "expanding") return;

    const targetPhase: SidebarPhase = phase === "collapsing" ? "collapsed" : "expanded";
    const settle = () => setPhase(targetPhase);

    function onTransitionEnd(event: TransitionEvent) {
      if (event.target === shell && event.propertyName === "grid-template-columns") settle();
    }

    const durationMs =
      phase === "expanding" ? MOTION_DURATION.moderate.value : MOTION_DURATION.base.value;
    shell.addEventListener("transitionend", onTransitionEnd);
    const timer = window.setTimeout(settle, durationMs + TRANSITION_FALLBACK_BUFFER_MS);
    return () => {
      shell.removeEventListener("transitionend", onTransitionEnd);
      window.clearTimeout(timer);
    };
  }, [shellRef, hasSidebar, phase]);

  return hasSidebar ? phase : "expanded";
}

/**
 * Coordinates sidebar inertness and focus handoff between collapse and expand triggers without stealing focus from terminals.
 * Listens at document level for `focusin`/`pointerdown` so focus moving into portals (CommandPalette, Settings) clears the expand-trigger memory.
 */
function useSidebarFocusHandoff(
  shellRef: RefObject<HTMLDivElement | null>,
  hasSidebar: boolean,
  sidebarCollapsed: boolean,
) {
  const lastFocusedExpand = useRef(false);
  const previousCollapsed = useRef(sidebarCollapsed);

  useEffect(() => {
    if (!hasSidebar) return;
    function onFocusIn(event: FocusEvent) {
      const shell = shellRef.current;
      const target = event.target instanceof Element ? event.target : null;
      lastFocusedExpand.current = Boolean(
        shell && target && shell.contains(target) && target.closest("[data-sidebar-expand]"),
      );
    }
    function onPointerDown(event: PointerEvent) {
      const shell = shellRef.current;
      const target = event.target instanceof Element ? event.target : null;
      if (
        !shell ||
        !target ||
        !shell.contains(target) ||
        !target.closest("[data-sidebar-expand]")
      ) {
        lastFocusedExpand.current = false;
      }
    }
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [shellRef, hasSidebar]);

  useLayoutEffect(() => {
    const shell = shellRef.current;
    const wasCollapsed = previousCollapsed.current;
    previousCollapsed.current = sidebarCollapsed;
    if (!shell || !hasSidebar) return;

    const sidebarEl = shell.querySelector<HTMLElement>(".workbench-sidebar");
    if (!sidebarEl) return;

    if (sidebarCollapsed) {
      if (!wasCollapsed && sidebarEl.contains(document.activeElement)) {
        visibleExpandButton(shell)?.focus({ preventScroll: true });
      }
      sidebarEl.inert = true;
      return;
    }

    sidebarEl.inert = false;
    if (wasCollapsed) {
      const active = document.activeElement;
      const fromExpand =
        Boolean(active instanceof Element && active.closest("[data-sidebar-expand]")) ||
        (active === document.body && lastFocusedExpand.current);
      if (fromExpand) {
        lastFocusedExpand.current = false;
        collapseButton(shell)?.focus({ preventScroll: true });
      }
    }
  }, [shellRef, hasSidebar, sidebarCollapsed]);
}

/**
 * Horizontal reveal wrapper for collapsed-only tab-bar controls (expand trigger, Space breadcrumb).
 * Animates width and opacity in lockstep with DeskShell's sidebar column transition and marks exiting content inert.
 */
export function TabBarReveal({
  exiting,
  slot,
  children,
}: {
  exiting: boolean;
  slot?: string;
  children: ReactNode;
}) {
  return (
    <div
      className="workbench-tabs-reveal"
      data-slot={slot}
      data-reveal={exiting ? "out" : "in"}
      inert={exiting}
      aria-hidden={exiting || undefined}
    >
      <div className="workbench-tabs-reveal-inner">{children}</div>
    </div>
  );
}

/**
 * Full-window workbench shell: sidebar and main area (tab bar / pane area / status bar) share one grid.
 * Renders the same root element whether or not the sidebar is present, keeping the main area's tree position stable so it does not remount when the sidebar appears.
 * Coordinates the wide-screen sidebar width transition lifecycle, inert/focus handoff, and deferred terminal grid settling (ADR-0010 Addendum).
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
  const shellRef = useRef<HTMLDivElement>(null);
  const phase = useSidebarTransitionPhase(shellRef, hasSidebar, sidebarCollapsed);
  useSidebarFocusHandoff(shellRef, hasSidebar, sidebarCollapsed);

  return (
    <SidebarPhaseContext value={phase}>
      <div
        ref={shellRef}
        className={hasSidebar ? "workbench-shell" : "contents"}
        data-sidebar={hasSidebar ? (sidebarCollapsed ? "collapsed" : "expanded") : undefined}
        data-sidebar-phase={hasSidebar ? phase : undefined}
        data-core={hasSidebar && dimMain ? "lost" : undefined}
      >
        {sidebar}
        {children}
      </div>
    </SidebarPhaseContext>
  );
}
