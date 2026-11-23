import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { PageHeader } from "./page-header";

describe("PageHeader", () => {
  it("标题是页面唯一的 h1，动作与副行都在页头 banner 内", () => {
    render(
      <PageHeader
        title="Markets"
        actions={<button type="button">Deposit</button>}
        toolbar={<span>filters</span>}
      />,
    );

    const header = screen.getByRole("banner");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Markets");
    expect(header.contains(screen.getByRole("button", { name: "Deposit" }))).toBe(true);
    expect(header.contains(screen.getByText("filters"))).toBe(true);
  });

  it("没传副行就不渲染副行容器", () => {
    const { container } = render(<PageHeader title="Portfolio" />);
    expect(container.querySelector("[data-slot=page-header-toolbar]")).toBeNull();
  });

  it("leading 与 subtitle 挂在标题左侧 / 下方，标题仍是唯一 h1", () => {
    render(<PageHeader title="Morning Brief" leading={<i>avatar</i>} subtitle="1 routine on" />);
    const header = screen.getByRole("banner");
    expect(header.querySelector("[data-slot=page-header-leading]")?.textContent).toBe("avatar");
    expect(header.querySelector("[data-slot=page-header-subtitle]")?.textContent).toBe(
      "1 routine on",
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Morning Brief");
  });

  it("没传 leading / subtitle 就不渲染对应容器", () => {
    const { container } = render(<PageHeader title="Portfolio" />);
    expect(container.querySelector("[data-slot=page-header-leading]")).toBeNull();
    expect(container.querySelector("[data-slot=page-header-subtitle]")).toBeNull();
  });
});
