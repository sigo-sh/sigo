import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { TerminalSearchBar } from "./terminal-search-bar.tsx";

test("换端口暂时不可用时，搜索草稿和焦点留在栏内", () => {
  const props = {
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
  };
  const { rerender } = render(<TerminalSearchBar {...props} />);
  const input = screen.getByRole("searchbox", { name: "查找终端内容" });
  expect(input).toHaveFocus();
  rerender(<TerminalSearchBar {...props} available={false} />);
  expect(input).toHaveAttribute("readonly");
  expect(input).toHaveFocus();
  expect(input).toHaveValue("Err");
  rerender(<TerminalSearchBar {...props} />);
  expect(input).not.toHaveAttribute("readonly");
  expect(input).toHaveFocus();
});
