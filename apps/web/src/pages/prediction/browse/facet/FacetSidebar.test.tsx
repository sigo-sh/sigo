// @vitest-environment jsdom
import type { ReactElement, ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Coins } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FacetSidebar, type FacetSidebarGroup } from "./FacetSidebar";

function href(to: string, params: Record<string, string>): string {
  return to.replace(/\$(\w+)/g, (_, key: string) => params[key] ?? "");
}

vi.mock("@tanstack/react-router", async () => {
  const React = await import("react");
  const MockLink = React.forwardRef<
    HTMLAnchorElement,
    {
      readonly to: string;
      readonly params: Record<string, string>;
      readonly search?: unknown;
      readonly activeOptions?: unknown;
      readonly children: ReactNode;
    } & React.AnchorHTMLAttributes<HTMLAnchorElement>
  >(({ to, params, search, activeOptions: _activeOptions, children, onClick, ...rest }, ref) => (
    <a
      ref={ref}
      href={href(to, params)}
      data-search={JSON.stringify(search)}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
      {...rest}
    >
      {children}
    </a>
  ));
  MockLink.displayName = "MockLink";

  return {
    useParams: () => ({ locale: "en-US" }),
    Link: MockLink,
  };
});

const groups: readonly FacetSidebarGroup[] = [
  {
    items: [
      { slug: "5M", label: "5 Minutes", icon: Coins, count: "5" },
      { slug: "15M", label: "15 Minutes", icon: Coins, count: "15" },
      { slug: "1H", label: "1 Hour", icon: Coins, count: "1" },
      { slug: "4h", label: "4 Hours", icon: Coins, count: "4" },
      { slug: "daily", label: "Daily", icon: Coins, count: "20" },
    ],
  },
  {
    items: [{ slug: "bitcoin", label: "Bitcoin", icon: Coins, count: "30" }],
  },
];

function renderSidebar(activeSlug: string | undefined): ReactElement {
  i18n.load("en", {});
  i18n.activate("en");
  return (
    <I18nProvider i18n={i18n}>
      <FacetSidebar
        testIdPrefix="crypto"
        ariaLabel="Crypto filters"
        category="crypto"
        allItem={{ label: "All", count: "75" }}
        groups={groups}
        activeSlug={activeSlug}
        search={{ q: undefined, type: "up-or-down" }}
      />
    </I18nProvider>
  );
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("FacetSidebar responsive presentation", () => {
  it("共享输入同时渲染 md 桌面侧栏与窄屏 compact rail", () => {
    render(renderSidebar(undefined));

    expect(screen.getAllByRole("navigation", { name: "Crypto filters" })).toHaveLength(2);
    expect(screen.getByTestId("crypto-facet-rail-all").getAttribute("aria-current")).toBe("page");
  });

  it("深链隐藏 active 被提升、保留 search 语义并滚入 rail 可视区", () => {
    render(renderSidebar("bitcoin"));

    const promoted = screen.getByTestId("crypto-facet-rail-bitcoin");
    expect(promoted.getAttribute("aria-current")).toBe("page");
    expect(promoted.getAttribute("href")).toBe("/en-US/prediction/crypto/bitcoin");
    expect(promoted.getAttribute("data-search")).toBe(
      JSON.stringify({ q: undefined, type: "up-or-down" }),
    );
    expect(promoted.scrollIntoView).toHaveBeenCalledWith({
      block: "nearest",
      inline: "nearest",
    });
  });

  it("More 支持焦点返回，选择菜单链接后关闭", async () => {
    const user = userEvent.setup();
    render(renderSidebar(undefined));
    const trigger = screen.getByTestId("crypto-facet-more");

    await user.click(trigger);
    expect(screen.getByTestId("crypto-facet-menu")).toBeDefined();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("crypto-facet-menu")).toBeNull());
    expect(document.activeElement).toBe(trigger);

    await user.keyboard("{Enter}");
    const firstMenuItem = screen.getByTestId("crypto-facet-menu-daily");
    await waitFor(() => expect(document.activeElement).toBe(firstMenuItem));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByTestId("crypto-facet-menu")).toBeNull());
  }, 15_000);
});
