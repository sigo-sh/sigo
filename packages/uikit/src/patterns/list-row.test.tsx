import type * as React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ListRow, ListRowGroup } from "./list-row";

// 替身 = react-router 的 <Link>：asChild 时 ListRow 把内容塞进它，消费方只写空元素
function Link({ children, ...props }: React.ComponentProps<"a">) {
  return <a {...props}>{children}</a>;
}

describe("ListRow", () => {
  it("asChild 时整行就是那个链接，主次文字与右侧 meta 都在里面", () => {
    render(
      <ListRowGroup>
        <ListRow
          asChild
          title="Momentum scout"
          description="Watches BTC 4h breakouts"
          trailing="2m ago"
        >
          <Link href="/bot/1" />
        </ListRow>
      </ListRowGroup>,
    );

    const link = screen.getByRole("link", { name: /Momentum scout/ });
    expect(link.getAttribute("href")).toBe("/bot/1");
    expect(link.textContent).toContain("Watches BTC 4h breakouts");
    expect(link.textContent).toContain("2m ago");
  });

  it("选中行带 aria-current，未选中不带", () => {
    render(
      <ListRowGroup>
        <ListRow asChild selected title="iPhone">
          <Link href="/d/1" />
        </ListRow>
        <ListRow asChild title="MacBook">
          <Link href="/d/2" />
        </ListRow>
      </ListRowGroup>,
    );

    expect(screen.getByRole("link", { name: "iPhone" }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("link", { name: "MacBook" }).hasAttribute("aria-current")).toBe(false);
  });
});
