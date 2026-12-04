import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { TerminalHistoryBoundary } from "./terminal-history-boundary.tsx";

// SIGO-301：到顶有两种，本地历史没被裁时说最早，已满上限时说更早的输出已超出保留范围。

test("hidden when not at top", () => {
  render(<TerminalHistoryBoundary atTop={false} trimmed={false} />);
  expect(screen.queryByRole("status")).toBeNull();
});

test("shows earliest available output when local history was not trimmed", () => {
  render(<TerminalHistoryBoundary atTop trimmed={false} />);
  expect(screen.getByRole("status").textContent).toBe("Earliest available output");
});

test("shows retention limit message when local history was trimmed", () => {
  render(<TerminalHistoryBoundary atTop trimmed />);
  expect(screen.getByRole("status").textContent).toBe("Earlier output exceeded retention limit");
});
