import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { TerminalSearchBar } from "./terminal-search-bar.tsx";

function searchProps() {
  return {
    query: "Err",
    available: true,
    caseSensitive: true,
    canStep: false,
    result: undefined,
    close: vi.fn(),
    changeCase: vi.fn(),
    search: vi.fn(),
    setQuery: vi.fn(),
    step: vi.fn(),
    retryPage: vi.fn(),
  };
}

test("preserves search draft and focus when search becomes temporarily unavailable", () => {
  const props = searchProps();
  const { rerender } = render(<TerminalSearchBar {...props} />);
  const input = screen.getByRole("searchbox", { name: "Find terminal content" });
  expect(input).toHaveFocus();
  rerender(<TerminalSearchBar {...props} available={false} />);
  expect(input).toHaveAttribute("readonly");
  expect(input).toHaveFocus();
  expect(input).toHaveValue("Err");
  rerender(<TerminalSearchBar {...props} />);
  expect(input).not.toHaveAttribute("readonly");
  expect(input).toHaveFocus();
});

test("reports truncated results for basic hosts and loaded pages with retry for paged hosts", () => {
  const props = searchProps();
  const result = { query: "Err", index: 0, total: 1004, range: { start: 0, end: 1000 } };
  const { rerender } = render(
    <TerminalSearchBar {...props} result={{ ...result, status: "ready" }} />,
  );
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent(
    "Item 1, can step through 1000 of 1004 items; results truncated.",
  );
  rerender(<TerminalSearchBar {...props} result={{ ...result, status: "ready", paged: true }} />);
  expect(status).toHaveTextContent("Item 1 of 1004; 1000 items loaded on the current page.");
  rerender(
    <TerminalSearchBar
      {...props}
      result={{ ...result, status: "page-error", paged: true, targetIndex: 1003 }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry loading matches" }));
  expect(props.retryPage).toHaveBeenCalledOnce();
  rerender(<TerminalSearchBar {...props} result={{ ...result, status: "error", index: null }} />);
  fireEvent.click(screen.getByRole("button", { name: "Retry search" }));
  expect(props.search).toHaveBeenCalledWith("Err");
  expect(screen.getByRole("searchbox")).toHaveFocus();
});
