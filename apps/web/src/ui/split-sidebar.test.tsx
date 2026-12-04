import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, test } from "vitest";

import { SplitSidebar } from "./split-sidebar.tsx";

function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <SplitSidebar
      aria-label="侧栏导航"
      top={{
        slot: "top",
        title: "Inbox",
        adornment: <span>3</span>,
        open,
        onOpenChange: setOpen,
        keepMounted: true,
        content: <p>inbox 内容</p>,
      }}
      bottom={{ slot: "bottom", title: "Spaces", content: <p>spaces 内容</p> }}
    />
  );
}

describe("SplitSidebar", () => {
  test("两段各自折叠；下段停底最多 45%", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const inbox = screen.getByRole("button", { name: /^Inbox/ });
    const spaces = screen.getByRole("button", { name: "Spaces" });
    expect(inbox).toHaveAttribute("aria-expanded", "true");
    expect(spaces).toHaveAttribute("aria-expanded", "true");
    expect(document.querySelector('[data-slot="bottom"]')).toHaveClass("max-h-[45%]");
    expect(document.querySelector('[data-slot="top"]')).toHaveClass("flex-1");

    await user.click(spaces);
    expect(spaces).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("spaces 内容")).toBeNull();
    expect(inbox).toHaveAttribute("aria-expanded", "true");

    // keepMounted: content remains mounted after collapsing and is only hidden.
    await user.click(inbox);
    expect(inbox).toHaveAttribute("aria-expanded", "false");
    const content = screen.getByText("inbox 内容").parentElement;
    expect(content).toHaveAttribute("data-state", "closed");
    expect(content).toHaveClass("data-[state=closed]:hidden");
    await user.click(inbox);
    expect(content).toHaveAttribute("data-state", "open");
  });

  test("段头固定：每段只有内容区滚动，滚动容器不含段头按钮", () => {
    render(<Harness />);
    for (const [slot, name] of [
      ["top", /^Inbox/],
      ["bottom", "Spaces"],
    ] as const) {
      const section = document.querySelector(`[data-slot="${slot}"]`);
      expect(section).toHaveClass("overflow-hidden");
      expect(section).not.toHaveClass("overflow-auto");
      const scroll = section?.querySelector('[data-slot="split-sidebar-scroll"]');
      expect(scroll).toHaveClass("min-h-0", "overflow-auto");
      expect(scroll?.contains(screen.getByRole("button", { name }))).toBe(false);
    }
  });
});
