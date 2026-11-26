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
    expect(document.querySelector('[data-slot="bottom"]')).toHaveClass(
      "max-h-[45%]",
      "overflow-auto",
    );
    expect(document.querySelector('[data-slot="top"]')).toHaveClass("flex-1", "overflow-auto");

    await user.click(spaces);
    expect(spaces).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("spaces 内容")).toBeNull();
    expect(inbox).toHaveAttribute("aria-expanded", "true");

    // keepMounted：收起后内容仍在，只是隐藏。
    await user.click(inbox);
    expect(inbox).toHaveAttribute("aria-expanded", "false");
    const content = screen.getByText("inbox 内容").parentElement;
    expect(content).toHaveAttribute("data-state", "closed");
    expect(content).toHaveClass("data-[state=closed]:hidden");
    await user.click(inbox);
    expect(content).toHaveAttribute("data-state", "open");
  });
});
