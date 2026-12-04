import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { DeskShell, useSidebarPhase } from "./desk-shell.tsx";

function PhaseProbe() {
  const phase = useSidebarPhase();
  return <output data-testid="phase">{phase}</output>;
}

function Harness({
  sidebarCollapsed,
  dimMain = false,
}: {
  sidebarCollapsed: boolean;
  dimMain?: boolean;
}) {
  return (
    <DeskShell
      sidebar={
        <aside className="workbench-sidebar" aria-label="Sidebar">
          <div className="workbench-sidebar-inner">
            <button type="button" data-sidebar-collapse="">
              Collapse sidebar
            </button>
          </div>
        </aside>
      }
      sidebarCollapsed={sidebarCollapsed}
      dimMain={dimMain}
    >
      <div className="workbench-tabs">
        {sidebarCollapsed && (
          <button type="button" data-sidebar-expand="">
            Expand sidebar
          </button>
        )}
      </div>
      <div className="workbench-panes">
        <button type="button" data-testid="terminal">
          Terminal
        </button>
        <PhaseProbe />
      </div>
    </DeskShell>
  );
}

function dispatchColumnTransitionEnd(shell: Element) {
  const event = new Event("transitionend", { bubbles: true });
  Object.defineProperty(event, "propertyName", { value: "grid-template-columns" });
  fireEvent(shell, event);
}

describe("DeskShell sidebar transition lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("starts settled with no transition on initial mount whether expanded or collapsed", () => {
    const expanded = render(<Harness sidebarCollapsed={false} />);
    const expandedShell = expanded.container.querySelector(".workbench-shell");
    expect(expandedShell).toHaveAttribute("data-sidebar", "expanded");
    expect(expandedShell).toHaveAttribute("data-sidebar-phase", "expanded");
    expect(expanded.getByTestId("phase")).toHaveTextContent("expanded");
    expect(expanded.container.querySelector<HTMLElement>(".workbench-sidebar")?.inert).toBe(false);
    expanded.unmount();

    const collapsed = render(<Harness sidebarCollapsed={true} />);
    const collapsedShell = collapsed.container.querySelector(".workbench-shell");
    expect(collapsedShell).toHaveAttribute("data-sidebar", "collapsed");
    expect(collapsedShell).toHaveAttribute("data-sidebar-phase", "collapsed");
    expect(collapsed.getByTestId("phase")).toHaveTextContent("collapsed");
    expect(collapsed.container.querySelector<HTMLElement>(".workbench-sidebar")?.inert).toBe(true);
  });

  test("enters collapsing/expanding phases on toggle and settles on grid-template-columns transitionend", () => {
    const view = render(<Harness sidebarCollapsed={false} />);
    const shell = view.container.querySelector(".workbench-shell")!;

    view.rerender(<Harness sidebarCollapsed={true} />);
    expect(shell).toHaveAttribute("data-sidebar", "collapsed");
    expect(shell).toHaveAttribute("data-sidebar-phase", "collapsing");
    expect(view.getByTestId("phase")).toHaveTextContent("collapsing");

    // Unrelated property transitions must not prematurely settle the sidebar phase.
    const opacityEvent = new Event("transitionend", { bubbles: true });
    Object.defineProperty(opacityEvent, "propertyName", { value: "opacity" });
    fireEvent(shell, opacityEvent);
    expect(shell).toHaveAttribute("data-sidebar-phase", "collapsing");

    dispatchColumnTransitionEnd(shell);
    expect(shell).toHaveAttribute("data-sidebar-phase", "collapsed");
    expect(view.getByTestId("phase")).toHaveTextContent("collapsed");

    view.rerender(<Harness sidebarCollapsed={false} />);
    expect(shell).toHaveAttribute("data-sidebar", "expanded");
    expect(shell).toHaveAttribute("data-sidebar-phase", "expanding");

    dispatchColumnTransitionEnd(shell);
    expect(shell).toHaveAttribute("data-sidebar-phase", "expanded");
  });

  test("settles via fallback timer when transitionend does not fire and handles mid-flight reversal", () => {
    vi.useFakeTimers();
    const view = render(<Harness sidebarCollapsed={false} />);
    const shell = view.container.querySelector(".workbench-shell")!;

    view.rerender(<Harness sidebarCollapsed={true} />);
    expect(shell).toHaveAttribute("data-sidebar-phase", "collapsing");

    // Reverse mid-flight before the collapse timer fires.
    act(() => {
      vi.advanceTimersByTime(100);
    });
    view.rerender(<Harness sidebarCollapsed={false} />);
    expect(shell).toHaveAttribute("data-sidebar-phase", "expanding");

    act(() => {
      vi.advanceTimersByTime(350);
    });
    expect(shell).toHaveAttribute("data-sidebar-phase", "expanded");
  });

  test("settles immediately on narrow viewports where sidebar stacks vertically", () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: query === "(max-width: 720px)",
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) satisfies MediaQueryList,
    );

    const view = render(<Harness sidebarCollapsed={false} />);
    const shell = view.container.querySelector(".workbench-shell")!;

    view.rerender(<Harness sidebarCollapsed={true} />);
    expect(shell).toHaveAttribute("data-sidebar-phase", "collapsed");

    view.rerender(<Harness sidebarCollapsed={false} />);
    expect(shell).toHaveAttribute("data-sidebar-phase", "expanded");
  });

  test("hands focus between collapse and expand buttons without stealing terminal focus", () => {
    const view = render(<Harness sidebarCollapsed={false} />);
    const collapseButton = view.getByRole("button", { name: "Collapse sidebar" });
    collapseButton.focus();
    expect(document.activeElement).toBe(collapseButton);

    view.rerender(<Harness sidebarCollapsed={true} />);
    const expandButton = view.getByRole("button", { name: "Expand sidebar" });
    expect(document.activeElement).toBe(expandButton);

    view.rerender(<Harness sidebarCollapsed={false} />);
    expect(document.activeElement).toBe(collapseButton);

    // Focusing the terminal before collapsing keeps terminal focus intact.
    const terminal = view.getByTestId("terminal");
    terminal.focus();
    view.rerender(<Harness sidebarCollapsed={true} />);
    expect(document.activeElement).toBe(terminal);
  });

  test("does not steal focus back to collapse button after focus moved to a portal outside the shell", () => {
    const view = render(<Harness sidebarCollapsed={true} />);
    const expandButton = view.getByRole("button", { name: "Expand sidebar" });
    expandButton.focus();

    // Simulate focus entering a dialog portal outside DeskShell, then closing back to document.body.
    const portalButton = document.createElement("button");
    document.body.append(portalButton);
    portalButton.focus();
    portalButton.remove();
    expect(document.activeElement).toBe(document.body);

    view.rerender(<Harness sidebarCollapsed={false} />);
    expect(document.activeElement).toBe(document.body);
  });
});
