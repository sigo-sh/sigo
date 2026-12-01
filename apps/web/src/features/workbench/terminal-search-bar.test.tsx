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

test("换端口暂时不可用时，搜索草稿和焦点留在栏内", () => {
  const props = searchProps();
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

test("基础 Host 如实显示截断，分页 Host 显示已加载页和重试入口", () => {
  const props = searchProps();
  const result = { query: "Err", index: 0, total: 1004, range: { start: 0, end: 1000 } };
  const { rerender } = render(
    <TerminalSearchBar {...props} result={{ ...result, status: "ready" }} />,
  );
  const status = screen.getByRole("status");
  expect(status).toHaveTextContent("第 1 项，可遍历 1000 项，共 1004 项，结果已截断。");
  rerender(<TerminalSearchBar {...props} result={{ ...result, status: "ready", paged: true }} />);
  expect(status).toHaveTextContent("第 1 项，共 1004 项，当前页已加载 1000 项。");
  rerender(
    <TerminalSearchBar
      {...props}
      result={{ ...result, status: "page-error", paged: true, targetIndex: 1003 }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "重试加载匹配" }));
  expect(props.retryPage).toHaveBeenCalledOnce();
  rerender(<TerminalSearchBar {...props} result={{ ...result, status: "error", index: null }} />);
  fireEvent.click(screen.getByRole("button", { name: "重试搜索" }));
  expect(props.search).toHaveBeenCalledWith("Err");
  expect(screen.getByRole("searchbox")).toHaveFocus();
});
