import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { UnreadTitle } from "./unread-title.tsx";

describe("UnreadTitle", () => {
  test("未读：加粗主色，标题外补读屏「未读」", () => {
    const { container } = render(<UnreadTitle unread>修复登录</UnreadTitle>);
    const title = screen.getByText("修复登录");

    expect(title).toHaveClass("font-semibold", "text-foreground");
    expect(title).not.toHaveClass("text-muted-foreground");
    expect(title).toHaveTextContent(/^修复登录$/);
    const hint = screen.getByText("未读");
    expect(hint).toHaveClass("sr-only");
    expect(container).toHaveTextContent("修复登录未读");
  });

  test("已读：常规字重次要色，没有「未读」", () => {
    render(<UnreadTitle unread={false}>修复登录</UnreadTitle>);

    expect(screen.getByText("修复登录")).toHaveClass("font-normal", "text-muted-foreground");
    expect(screen.queryByText("未读")).toBeNull();
  });

  test("透传 data-slot，供壳层定位", () => {
    const { container } = render(
      <UnreadTitle unread data-slot="inbox-title">
        ask
      </UnreadTitle>,
    );
    expect(container.querySelector('[data-slot="inbox-title"]')).toHaveTextContent(/^ask$/);
  });
});
