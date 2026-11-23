import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import type { FeedFreshness } from "@sigla/shared-kernel";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { FreshnessFrame, FreshnessMark } from "./FreshnessMark";

beforeEach(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

function renderMark(freshness: FeedFreshness) {
  return render(
    <I18nProvider i18n={i18n}>
      <TooltipProvider>
        <FreshnessMark freshness={freshness}>
          <span data-testid="value">64,250.0</span>
        </FreshnessMark>
      </TooltipProvider>
    </I18nProvider>,
  );
}

describe("FreshnessMark", () => {
  it("fresh：只渲染内容，无标记", () => {
    const { container } = renderMark("fresh");
    expect(screen.getByTestId("value").textContent).toBe("64,250.0");
    expect(container.querySelector("[data-freshness='stale'], [data-freshness='lost']")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("fresh ↔ stale 翻转不重挂内容节点（打开中的下拉 / 草稿不随一次断流丢掉）", () => {
    const view = renderMark("fresh");
    const before = screen.getByTestId("value");
    view.rerender(
      <I18nProvider i18n={i18n}>
        <TooltipProvider>
          <FreshnessMark freshness="stale">
            <span data-testid="value">64,250.0</span>
          </FreshnessMark>
        </TooltipProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId("value")).toBe(before);
  });

  it("stale：内容仍在但弱化，带 Delayed 标记", () => {
    const { container } = renderMark("stale");
    expect(screen.getByTestId("value").textContent).toBe("64,250.0");
    expect(container.querySelector("[data-freshness='stale']")).not.toBeNull();
    expect(screen.getByRole("img", { name: "Delayed" })).toBeTruthy();
    expect(screen.getByTestId("value").parentElement?.className).toContain("opacity-60");
  });

  it("lost：内容弱化，带 Live updates lost 标记", () => {
    const { container } = renderMark("lost");
    expect(container.querySelector("[data-freshness='lost']")).not.toBeNull();
    expect(screen.getByRole("img", { name: "Live updates lost" })).toBeTruthy();
  });
});

describe("FreshnessFrame", () => {
  const notice = { stale: "Balances are delayed.", lost: "Live balance updates lost." };
  function renderFrame(freshness: FeedFreshness) {
    return render(
      <I18nProvider i18n={i18n}>
        <TooltipProvider>
          <FreshnessFrame freshness={freshness} notice={notice}>
            <div data-testid="body">rows</div>
          </FreshnessFrame>
        </TooltipProvider>
      </I18nProvider>,
    );
  }

  it("fresh：无提示行", () => {
    renderFrame("fresh");
    expect(screen.queryByTestId("freshness-notice")).toBeNull();
    expect(screen.getByTestId("body")).toBeTruthy();
  });

  it("fresh → lost 翻转不重挂块内容", () => {
    const view = renderFrame("fresh");
    const before = screen.getByTestId("body");
    view.rerender(
      <I18nProvider i18n={i18n}>
        <TooltipProvider>
          <FreshnessFrame freshness="lost" notice={notice}>
            <div data-testid="body">rows</div>
          </FreshnessFrame>
        </TooltipProvider>
      </I18nProvider>,
    );
    expect(screen.getByTestId("freshness-notice")).toBeTruthy();
    expect(screen.getByTestId("body")).toBe(before);
  });

  it("stale / lost：提示行各自文案，内容仍渲染", () => {
    const stale = renderFrame("stale");
    expect(screen.getByTestId("freshness-notice").textContent).toContain("Balances are delayed.");
    expect(screen.getByTestId("body")).toBeTruthy();
    stale.unmount();
    renderFrame("lost");
    expect(screen.getByTestId("freshness-notice").textContent).toContain(
      "Live balance updates lost.",
    );
  });

  it("stale：块内容走叶子级弱化，不整块压灰（可点入口保持原色，不像禁用）", () => {
    renderFrame("stale");
    const content = screen.getByTestId("body").parentElement?.className ?? "";
    expect(content).toContain("freshness-dim-content");
    expect(content).not.toContain("text-muted-foreground");
    expect(content).not.toContain("opacity-60");
  });
});
