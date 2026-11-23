// @vitest-environment jsdom
/**
 * CommentsPanel —— 票 14 T8 的十条夹具。
 *
 * 值得渲染测的理由是**这些判据都只在这一层成立**：四态之间的分辨、`content` 判别式四档各自的排版、
 * 徽章 top 1、回复缩进、到底态不留按钮——全是「壳拿到同一份数据该渲成什么」。域层的折树 / 徽章净额 /
 * 兜底链已各自有单测，hook 的缓冲区与顶插有 integration 测，e2e 只留**空流 vs 502 可辨**那一条
 * （ADR-0051：能低层抓的 bug 不上高层）。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  type CommentAuthorFields,
  type OutcomeTokenIndex,
  type OutcomeTokenMeta,
  type PredictionCommentFields,
  type UseCommentsResult,
} from "@sigla/prediction";
import { COMMENT_SORTS, groupCommentThreads } from "@sigla/prediction/shell";
import { PredictionComment } from "@sigla/prediction/testing";

import { SORT_MENU_ORDER } from "./commentFormat";
import { CommentsPanel, type CommentsPanelProps } from "./CommentsPanel";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

afterEach(cleanup);

/** 2026-08-05 12:00 UTC —— 夹具的「现在」，相对时间因此是确定的。 */
const NOW_MS = Date.parse("2026-08-05T12:00:00Z");

const author = (overrides: Partial<CommentAuthorFields> = {}): CommentAuthorFields => ({
  proxyWallet: "0x7a3f00000000000000000000000000000000e21c",
  name: "satoshi",
  pseudonym: "Beneficial-Act",
  displayUsernamePublic: true,
  avatarUrl: null,
  ...overrides,
});

const comment = (overrides: Partial<PredictionCommentFields> = {}): PredictionComment =>
  new PredictionComment({
    id: "c1",
    parentCommentId: null,
    createdAtIso: "2026-08-05T11:55:00Z",
    body: "Rules are crystal clear on this one, easy Yes.",
    media: null,
    likeCount: 3,
    author: author(),
    positions: [],
    ...overrides,
  });

/** 一条二元腿（Up/Down）的定侧表——`sideIndex` 决定壳给徽章什么 tone。 */
const tokenIndex: OutcomeTokenIndex = new Map<string, OutcomeTokenMeta>([
  ["up", { label: "Up", oppositeTokenId: "down", sideIndex: 0, isYesNo: false }],
  ["down", { label: "Down", oppositeTokenId: "up", sideIndex: 1, isYesNo: false }],
]);

function commentsResult(overrides: Partial<UseCommentsResult> = {}): UseCommentsResult {
  return {
    threads: [],
    isLoading: false,
    isError: false,
    isStalePanel: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    pendingCount: 0,
    applyPending: vi.fn(),
    ...overrides,
  };
}

function renderPanel(overrides: Partial<CommentsPanelProps> = {}) {
  const props: CommentsPanelProps = {
    comments: commentsResult(),
    sort: "newest",
    audience: "all",
    onSortChange: vi.fn(),
    onAudienceChange: vi.fn(),
    tokenIndex,
    nowMs: NOW_MS,
    ...overrides,
  };
  const ui: ReactNode = (
    <I18nProvider i18n={i18n}>
      <CommentsPanel {...props} />
    </I18nProvider>
  );
  return { ...render(ui), props };
}

/** 一组扁平评论 → 壳吃的 `threads`（折树口径与生产同源，别在夹具里手搓树）。 */
const threadsOf = (...flat: PredictionComment[]) => groupCommentThreads(flat);

describe("排序菜单的展示序", () => {
  it("照稿：Newest / Most liked / Oldest", () => {
    expect(SORT_MENU_ORDER).toEqual(["newest", "most-liked", "oldest"]);
  });

  it("🔴 与 domain 的档位清单**同集**：加一档忘了排，新档会静默消失在菜单里", () => {
    expect([...SORT_MENU_ORDER].sort()).toEqual([...COMMENT_SORTS].sort());
  });
});

describe("CommentsPanel · 列表项", () => {
  it("超长无空格正文照渲，且断行策略是逐字符（jsdom 量不到宽度，闸只能钉在这一条 class 上）", () => {
    const long = "0x".concat("a".repeat(400));
    renderPanel({ comments: commentsResult({ threads: threadsOf(comment({ body: long })) }) });

    const body = screen.getByText(long);
    expect(body.className).toContain("break-all");
  });

  it("🔴 handle 本身就是 60+ 字符无空格串 → 名字那格也得逐字符断行", () => {
    // ⚠️ 别把这串换成 `0x<40hex>-<ts>` 形态：那是上游的机器占位串，会被共享判别式挡在 handle 档外
    //（ADR-0065 A-20.3），闸就再也测不到「长名字怎么排版」这件事了。
    const handle = "supercalifragilisticexpialidocious-onchain-degen-maximalist-9000";
    renderPanel({
      comments: commentsResult({
        threads: threadsOf(comment({ author: author({ name: handle }) })),
      }),
    });

    expect(screen.getByText(handle).className).toContain("break-all");
  });

  it("纯 GIF（`body: null`）→ 只剩头部行 + 图，不渲空正文段", () => {
    renderPanel({
      comments: commentsResult({
        threads: threadsOf(
          comment({ body: null, media: { url: "https://media.example/g.gif", altText: "lol" } }),
        ),
      }),
    });

    expect(screen.getByTestId("prediction-comment-media")).toBeTruthy();
    expect(screen.getByText("satoshi")).toBeTruthy();
    // 头部行仍在 ⇒ 这条不是「整条不渲」，只是没有正文段。
    expect(document.querySelectorAll("p").length).toBe(0);
  });

  it("🔴 GIF 加载失败 → 整块摘掉（不占位、不留 alt 框），其余内容照渲", () => {
    renderPanel({
      comments: commentsResult({
        threads: threadsOf(
          comment({ media: { url: "https://media.example/broken.gif", altText: null } }),
        ),
      }),
    });

    fireEvent.error(screen.getByTestId("prediction-comment-media"));

    expect(screen.queryByTestId("prediction-comment-media")).toBeNull();
    expect(screen.getByText(/Rules are crystal clear/)).toBeTruthy();
  });

  it("`content` 为 empty 的评论**整条不渲**（连头像那行都没有）", () => {
    renderPanel({
      comments: commentsResult({
        threads: threadsOf(comment({ id: "blank", body: "​ ​", media: null })),
      }),
    });

    expect(screen.queryByText("satoshi")).toBeNull();
    expect(screen.getByTestId("prediction-comments-empty")).toBeTruthy();
  });

  it("无持仓 → 不渲徽章（不渲 `0 Up` 这种空壳）", () => {
    renderPanel({ comments: commentsResult({ threads: threadsOf(comment()) }) });

    expect(screen.queryByText(/Up$/)).toBeNull();
    expect(screen.queryByText(/Down$/)).toBeNull();
  });

  it("有持仓 → 只渲 top 1，数取净额、tone 取行内位次", () => {
    renderPanel({
      comments: commentsResult({
        threads: threadsOf(
          comment({
            positions: [
              { tokenId: "down", shares: new BigNumber("2370.9") },
              { tokenId: "up", shares: new BigNumber("12") },
            ],
          }),
        ),
      }),
    });

    // 净额 = 2370.9 − 12 = 2358.9 → 向下取整 + 千分位；Up 那条净额为负，出局。
    const badge = screen.getByText(/2,358 Down/);
    expect(badge.className).toContain("text-short");
    expect(screen.queryByText(/Up/)).toBeNull();
  });

  it("Yes/No 家族的持仓徽章走恒定结果色，不随冷暖轴翻转（ADR-0139 §10 / SIGLA-804）", () => {
    const yesNoTokenIndex: OutcomeTokenIndex = new Map<string, OutcomeTokenMeta>([
      ["yes", { label: "Yes", oppositeTokenId: "no", sideIndex: 0, isYesNo: true }],
      ["no", { label: "No", oppositeTokenId: "yes", sideIndex: 1, isYesNo: true }],
    ]);
    renderPanel({
      tokenIndex: yesNoTokenIndex,
      comments: commentsResult({
        threads: threadsOf(
          comment({ positions: [{ tokenId: "no", shares: new BigNumber("50") }] }),
        ),
      }),
    });

    const badge = screen.getByText(/50 No/);
    expect(badge.className).toContain("text-outcome-no");
    expect(badge.className).not.toContain("text-short");
  });

  it("一根多回复：回复全渲、不折叠、缩进一层", () => {
    const root = comment({ id: "root" });
    const replies = ["r1", "r2", "r3"].map((id) =>
      comment({ id, parentCommentId: "root", body: `reply ${id}` }),
    );
    const { container } = renderPanel({
      comments: commentsResult({ threads: threadsOf(root, ...replies) }),
    });

    for (const id of ["r1", "r2", "r3"]) {
      expect(screen.getByText(`reply ${id}`)).toBeTruthy();
    }
    // 「展开 N 条」不存在；缩进由左内边距承担（对齐父头像右缘 = 30 + 11）。
    expect(container.querySelectorAll(".pl-\\[41px\\]").length).toBe(3);
  });

  it("展示名四档：handle / pseudonym / 截地址 / Anon", () => {
    renderPanel({
      comments: commentsResult({
        threads: threadsOf(
          comment({ id: "a", author: author() }),
          comment({ id: "b", author: author({ displayUsernamePublic: false }) }),
          comment({ id: "c", author: author({ displayUsernamePublic: false, pseudonym: null }) }),
          comment({
            id: "d",
            author: author({ displayUsernamePublic: false, pseudonym: null, proxyWallet: null }),
          }),
        ),
      }),
    });

    expect(screen.getByText("satoshi")).toBeTruthy();
    expect(screen.getByText("Beneficial-Act")).toBeTruthy();
    expect(screen.getByText("0x7a3f…e21c")).toBeTruthy();
    expect(screen.getByText("Anon")).toBeTruthy();
  });
});

describe("CommentsPanel · 四态与分页", () => {
  it("🔴 后台重取失败（手上还有列表）→ **不换成失败态**：列表留在屏上", () => {
    // React Query 在后台重取失败时翻 `status` 却留着 `data`；恒 120s 轮询下这是常态事件，
    // 只看 `isError` 会让一次瞬时 502 把读到一半的评论整段抹掉。
    renderPanel({
      comments: commentsResult({ threads: threadsOf(comment()), isError: true }),
    });

    expect(screen.getByText(/Rules are crystal clear/)).toBeTruthy();
    expect(screen.queryByTestId("prediction-comments-error")).toBeNull();
  });

  it("🔴 失败态 ≠ 空态，且 Retry 是真控件真 refetch", () => {
    const { props } = renderPanel({ comments: commentsResult({ isError: true }) });

    expect(screen.getByTestId("prediction-comments-error")).toBeTruthy();
    expect(screen.queryByTestId("prediction-comments-empty")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(props.comments.refetch).toHaveBeenCalledTimes(1);
  });

  it("空流出 `No comments yet.`，`Holders only` 档出自己那句", () => {
    const { unmount } = renderPanel();
    expect(screen.getByTestId("prediction-comments-empty").textContent).toBe("No comments yet.");
    unmount();

    renderPanel({ audience: "holders" });
    expect(screen.getByTestId("prediction-comments-empty").textContent).toBe(
      "No comments from holders yet.",
    );
  });

  it("加载中出 3 行骨架（不是整页 LogoLoading），且不渲空态", () => {
    renderPanel({ comments: commentsResult({ isLoading: true }) });

    expect(screen.getByTestId("prediction-comments-skeleton")).toBeTruthy();
    expect(screen.queryByTestId("prediction-comments-empty")).toBeNull();
  });

  it("`hasMore: false` → 整个 Load more 按钮不渲、不留「没有更多了」文案", () => {
    const { container } = renderPanel({
      comments: commentsResult({ threads: threadsOf(comment()), hasNextPage: false }),
    });

    expect(screen.queryByRole("button", { name: /Load more/ })).toBeNull();
    expect(container.textContent).not.toContain("more");
  });

  it("`hasMore: true` → 按钮在，点击追加；取数中禁点", () => {
    const { props, rerender } = renderPanel({
      comments: commentsResult({ threads: threadsOf(comment()), hasNextPage: true }),
    });

    fireEvent.click(screen.getByRole("button", { name: /Load more/ }));
    expect(props.comments.fetchNextPage).toHaveBeenCalledTimes(1);

    rerender(
      <I18nProvider i18n={i18n}>
        <CommentsPanel
          {...props}
          comments={{ ...props.comments, hasNextPage: true, isFetchingNextPage: true }}
        />
      </I18nProvider>,
    );
    expect(screen.getByRole("button", { name: /Load more/ }).hasAttribute("disabled")).toBe(true);
  });

  it("`pendingCount > 0` 出细条，点击 = applyPending（整流重取）；为 0 整条不渲", () => {
    const { props, unmount } = renderPanel({
      comments: commentsResult({ threads: threadsOf(comment()), pendingCount: 2 }),
    });

    const bar = screen.getByTestId("prediction-comments-pending");
    expect(bar.textContent).toBe("2 new comments");
    fireEvent.click(bar);
    expect(props.comments.applyPending).toHaveBeenCalledTimes(1);
    unmount();

    renderPanel({ comments: commentsResult({ threads: threadsOf(comment()) }) });
    expect(screen.queryByTestId("prediction-comments-pending")).toBeNull();
  });

  it("🔴 换档陈旧态只 dim、**不掐交互**（评论纯只读，掐了只是让人点不动）", () => {
    renderPanel({
      comments: commentsResult({ threads: threadsOf(comment()), isStalePanel: true }),
    });

    const panel = screen.getByTestId("prediction-comments").querySelector("[aria-busy='true']");
    expect(panel).not.toBeNull();
    expect(panel!.className).toContain("opacity-50");
    expect(panel!.className).not.toContain("pointer-events-none");
  });
});
