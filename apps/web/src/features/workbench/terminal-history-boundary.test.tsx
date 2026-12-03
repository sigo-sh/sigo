import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { TerminalHistoryBoundary } from "./terminal-history-boundary.tsx";

// SIGO-301：到顶有两种，本地历史没被裁时说最早，已满上限时说更早的输出已超出保留范围。

test("不在顶端不显示", () => {
  render(<TerminalHistoryBoundary atTop={false} trimmed={false} />);
  expect(screen.queryByRole("status")).toBeNull();
});

test("本地历史没被裁：已是最早的输出", () => {
  render(<TerminalHistoryBoundary atTop trimmed={false} />);
  expect(screen.getByRole("status").textContent).toBe("已是最早的输出");
});

test("本地历史已被裁：更早的输出已超出保留范围", () => {
  render(<TerminalHistoryBoundary atTop trimmed />);
  expect(screen.getByRole("status").textContent).toBe("更早的输出已超出保留范围");
});
