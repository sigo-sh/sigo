import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { StatusDot, StatusLabel, statusTone } from "./status-badge.tsx";

const CASES = [
  ["attention", "text-status-attention", "Needs you"],
  ["active", "text-status-active", "In progress"],
  ["done", "text-status-done", "Done"],
  ["idle", "text-status-idle", "Idle"],
] as const;

describe("StatusBadge", () => {
  test.each(CASES)("%s uses %s", (status, tone, label) => {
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

  test("StatusLabel supports custom copy while preserving status color", () => {
    render(<StatusLabel status="attention">Waiting for reply</StatusLabel>);
    expect(screen.getByText("Waiting for reply")).toHaveClass("text-status-attention");
  });
});
