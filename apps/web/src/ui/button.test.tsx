import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";

import { Button } from "./button.tsx";

describe("Button", () => {
  test("触发点击并保留可访问名", async () => {
    const user = userEvent.setup();
    let clicks = 0;
    render(<Button onClick={() => (clicks += 1)}>接管</Button>);

    await user.click(screen.getByRole("button", { name: "接管" }));

    expect(clicks).toBe(1);
  });

  test("禁用时不触发点击", async () => {
    const user = userEvent.setup();
    let clicks = 0;
    render(
      <Button disabled onClick={() => (clicks += 1)}>
        接管
      </Button>,
    );

    await user.click(screen.getByRole("button", { name: "接管" }));

    expect(clicks).toBe(0);
  });

  test("accent 变体走品牌强调色", () => {
    render(<Button variant="accent">新建终端</Button>);
    const button = screen.getByRole("button", { name: "新建终端" });
    expect(button).toHaveClass("bg-accent", "text-accent-foreground");
    expect(button).toHaveAttribute("data-variant", "accent");
  });
});
