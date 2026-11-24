import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { FlatBadge, FlatButton } from "./flat.js";

describe("flat wrappers", () => {
  it("FlatButton 保留按钮行为并压成 12 / 400 扁平静排", async () => {
    const user = userEvent.setup();
    let clicks = 0;
    render(<FlatButton onClick={() => (clicks += 1)}>Refresh</FlatButton>);

    const button = screen.getByRole("button", { name: "Refresh" });
    expect(button.className).toContain("text-label");
    expect(button.className).toContain("font-normal");
    await user.click(button);
    expect(clicks).toBe(1);
  });

  it("FlatBadge 只改字号，不改徽标语义", () => {
    render(<FlatBadge color="green">Running</FlatBadge>);
    const badge = screen.getByText("Running");
    expect(badge.getAttribute("data-slot")).toBe("badge");
    expect(badge.className).toContain("text-label");
  });
});
