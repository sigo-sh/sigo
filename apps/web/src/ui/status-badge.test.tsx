import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { StatusDot, StatusLabel, statusTone } from "./status-badge.tsx";

const CASES = [
  ["attention", "text-status-attention", "等你处理"],
  ["active", "text-status-active", "进行中"],
  ["done", "text-status-done", "已完成"],
  ["idle", "text-status-idle", "空闲"],
] as const;

describe("StatusBadge", () => {
  test.each(CASES)("%s 取 %s", (status, tone, label) => {
    expect(statusTone(status)).toBe(tone);

    const { container } = render(
      <>
        <StatusDot status={status} />
        <StatusDot status={status} variant="dot" />
        <StatusLabel status={status} />
      </>,
    );

    const dots = container.querySelectorAll('[data-slot="status-dot"]');
    expect(dots).toHaveLength(2);
    for (const dot of dots) {
      expect(dot).toHaveClass(tone);
      expect(dot).toHaveAttribute("aria-hidden", "true");
      expect(dot).toHaveAttribute("data-tone", status);
    }
    expect(screen.getByText(label)).toHaveClass(tone);
  });

  test("StatusLabel 可换文案，仍按状态着色", () => {
    render(<StatusLabel status="attention">等你回复</StatusLabel>);
    expect(screen.getByText("等你回复")).toHaveClass("text-status-attention");
  });
});
