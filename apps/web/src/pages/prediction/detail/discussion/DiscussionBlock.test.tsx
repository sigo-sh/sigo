// @vitest-environment jsdom
/**
 * DiscussionBlock —— tab 壳自己的三条判据（票 14 / ADR-0088 D5）。
 *
 * `CommentsTab` / `HoldersTab` 在这里被替身掉：两者都是**取数件**（要 runtime + QueryClient + 一条真
 * WS），而本文件要判的三件事全在 tab 壳上——把取数拖进来只会让这三条依赖一堆与它们无关的接线。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { CommentStreamRef, HoldersColumnsRef, OutcomeTokenIndex } from "@sigla/prediction";

import { DiscussionBlock } from "./DiscussionBlock";

vi.mock("./CommentsTab", () => ({
  CommentsTab: () => <div data-testid="comments-tab-stub" />,
}));

vi.mock("./HoldersTab", () => ({
  HoldersTab: () => <div data-testid="holders-tab-stub" />,
}));

vi.mock("./ActivityTab", () => ({
  ActivityTab: ({ scope }: { scope: { readonly eventId: string } | null }) => (
    <div data-testid="activity-tab-stub">{scope?.eventId ?? "loading"}</div>
  ),
}));

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

afterEach(cleanup);

const stream: CommentStreamRef = { kind: "series", id: "10684" };
const tokenIndex: OutcomeTokenIndex = new Map();
const holdersRef: HoldersColumnsRef = {
  conditionId: "0xcond",
  columns: [
    { tokenId: "t-yes", label: "Yes", sideIndex: 0, isYesNo: true },
    { tokenId: "t-no", label: "No", sideIndex: 1, isYesNo: true },
  ],
};

function renderBlock(commentCount: number) {
  const ui: ReactNode = (
    <I18nProvider i18n={i18n}>
      <DiscussionBlock
        activityScope={{
          eventId: "699735",
          eventSlug: "ordinary-event",
          allowedConditionIds: ["0xcond"],
          allowedAssetIds: ["t-yes", "t-no"],
          markets: [{ id: "market-a", label: "Only market", assetIds: ["t-yes", "t-no"] }],
        }}
        stream={stream}
        commentCount={commentCount}
        tokenIndex={tokenIndex}
        holdersRef={holdersRef}
        holdersLegLabel={null}
        holdersSettlement={{ kind: "live" }}
      />
    </I18nProvider>
  );
  return render(ui);
}

describe("DiscussionBlock", () => {
  it("三 tab 全渲：Activity 收当前 eventId，不依赖登录或新路由", () => {
    renderBlock(12);

    expect(screen.getByTestId("comments-tab-stub")).toBeTruthy();

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Top Holders" }));
    expect(screen.getByTestId("holders-tab-stub")).toBeTruthy();
    expect(screen.queryByText("Coming soon")).toBeNull();

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Activity" }));
    expect(screen.getByTestId("activity-tab-stub").textContent).toBe("699735");
  });

  it("`commentCount = 0` → 整个徽章不渲（不印一个 `0`）", () => {
    renderBlock(0);

    expect(screen.getByRole("tab", { name: "Comments" }).textContent).toBe("Comments");
  });

  it("四位数计数按稿压成 `k`", () => {
    renderBlock(2227);

    expect(screen.getByRole("tab", { name: /Comments/ }).textContent).toBe("Comments2.2k");
  });
});
