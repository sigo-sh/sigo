// @vitest-environment jsdom
/**
 * HoldersTab —— 只判**展开态的归零**（票 06 / ADR-0065 A-20.6）。
 *
 * 这一条判得动的地方只有这里：`HoldersPanel` 收的是外面给的整份产物，它自己不知道换没换榜；换盘 /
 * 换腿的归零靠本件挂的 `key={conditionId}`（重挂是结构性的，不是 effect）。这道闸没了 = 换腿后仍是
 * 上一条腿展开的 50 行，**没有任何红灯**。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { HoldersColumnsRef } from "@sigla/prediction";
import { HOLDER_ROWS_COLLAPSED } from "@sigla/prediction/shell";
import { createTestPredictionRuntime } from "@sigla/prediction/testing";

import { HoldersTab } from "./HoldersTab";

/** 每列都比折叠上限多两行 ⇒ 按钮恒该出。 */
const OVERFLOWING = HOLDER_ROWS_COLLAPSED + 2;

/** `data-api /holders` 的线上形状：每侧一组，`name` + `displayUsernamePublic` ⇒ 渲成 handle。 */
function holderGroup(token: string, prefix: string) {
  return {
    token,
    holders: Array.from({ length: OVERFLOWING }, (_, index) => ({
      proxyWallet: `0x${prefix}${index}`,
      name: `${prefix}-${index}`,
      pseudonym: "",
      displayUsernamePublic: true,
      profileImage: "",
      amount: 100,
    })),
  };
}

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

let restoreFetch: (() => void) | undefined;

beforeEach(() => {
  // 取数无关：本件要判的是「换锚 ⇒ 面板重挂」，两个盘给同一份榜即可。
  restoreFetch = createTestPredictionRuntime({
    routes: { "GET /holders": [holderGroup("t-up", "Up"), holderGroup("t-down", "Down")] },
  }).installFetch();
});

afterEach(() => {
  cleanup();
  restoreFetch?.();
});

const refOf = (conditionId: string): HoldersColumnsRef => ({
  conditionId,
  columns: [
    { tokenId: "t-up", label: "Up", sideIndex: 0, isYesNo: false },
    { tokenId: "t-down", label: "Down", sideIndex: 1, isYesNo: false },
  ],
});

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

const tabOf = (ref: HoldersColumnsRef): ReactNode => (
  <QueryClientProvider client={queryClient}>
    <I18nProvider i18n={i18n}>
      <HoldersTab columnsRef={ref} legLabel={null} settlement={{ kind: "live" }} />
    </I18nProvider>
  </QueryClientProvider>
);

const printed = () => screen.queryAllByText(/^Up-\d+$/);

describe("HoldersTab", () => {
  it("🔴 换锚（换盘 / 换腿 / 切窗）⇒ 展开态归零，`Show more` 回来", async () => {
    const { rerender } = render(tabOf(refOf("0xcond-a")));

    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(printed()).toHaveLength(OVERFLOWING);

    // 换 conditionId = 换榜：展开是「这个榜」的视图态，不能跟着看客走到下一条腿。
    rerender(tabOf(refOf("0xcond-b")));

    await waitFor(() => expect(printed()).toHaveLength(HOLDER_ROWS_COLLAPSED));
    expect(screen.getByRole("button", { name: "Show more" })).toBeTruthy();
  });

  it("同一个锚重渲 ⇒ 展开态**留着**（别把归零做成每次渲染都塌回去）", async () => {
    const { rerender } = render(tabOf(refOf("0xcond-a")));

    fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
    rerender(tabOf(refOf("0xcond-a")));

    expect(printed()).toHaveLength(OVERFLOWING);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
