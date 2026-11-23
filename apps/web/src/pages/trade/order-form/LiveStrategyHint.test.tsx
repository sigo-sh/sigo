// @vitest-environment jsdom
// 交易页的实盘策略提示（SIGLA-2055，稿 `web-trade` 的 strategyHint）：该币有实盘部署在跑时提示手动交易会干扰策略，不拦下单，
// 链到部署页。
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import type { ActiveLiveDeployment } from "@sigla/strategy";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { LiveStrategyHint } from "./LiveStrategyHint";

// 部署页链接（Link）：路由上下文换成最小替身，只验去向
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    to,
    params,
    children,
    ...rest
  }: {
    to: string;
    params: Record<string, string>;
    children: ReactNode;
  }) => (
    <a
      href={Object.entries(params).reduce(
        (path, [key, value]) => path.replace(`$${key}`, value),
        to,
      )}
      {...rest}
    >
      {children}
    </a>
  ),
}));

const deployment: ActiveLiveDeployment = {
  deploymentId: "d-1",
  scriptId: "s-1",
  coin: "BTC",
  direction: "long",
  scriptName: "RSI Dip Buyer",
  versionNumber: 3,
};

describe("LiveStrategyHint：交易页的实盘策略提示（SIGLA-2055）", () => {
  it("该币有实盘部署在跑：提示手动交易会干扰策略，链到部署页", () => {
    render(<LiveStrategyHint deployment={deployment} />);

    const note = screen.getByRole("note");
    expect(note.textContent).toContain(
      "A live strategy is running on BTC. Manual trades can interfere with it.",
    );
    expect(screen.getByRole("link", { name: "View deployment" }).getAttribute("href")).toBe(
      "/en-US/strategies/s-1/deployments/d-1",
    );
  });

  it("没有实盘部署在跑：什么都不画", () => {
    const { container } = render(<LiveStrategyHint deployment={null} />);

    expect(container.textContent).toBe("");
  });
});
