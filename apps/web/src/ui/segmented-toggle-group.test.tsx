import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import { SegmentedToggleGroup, SegmentedToggleGroupItem } from "./segmented-toggle-group.tsx";

describe("SegmentedToggleGroup", () => {
  test("分段切换选中项", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <SegmentedToggleGroup
        type="single"
        defaultValue="pct"
        aria-label="Order size unit"
        onValueChange={onValueChange}
      >
        <SegmentedToggleGroupItem value="usd">$</SegmentedToggleGroupItem>
        <SegmentedToggleGroupItem value="pct">%</SegmentedToggleGroupItem>
      </SegmentedToggleGroup>,
    );

    await user.click(screen.getByRole("radio", { name: "$" }));

    expect(onValueChange).toHaveBeenCalledWith("usd");
    expect(screen.getByRole("radio", { name: "$" })).toBeChecked();
  });
});
