// @vitest-environment jsdom
/**
 * HoldersPanel —— 展示口径（票 03）+ 四态与头像兜底（票 04 / PRD R-E1~R-E4 · R-D6 · R-G5）
 * + 折叠 / `Show more`（票 06 / ADR-0065 A-20.6）。
 *
 * 打的是**纯件**：列/行的全部判据（列头模板 · tone 走 sideIndex · 折叠行数与展开 · 份额格式 · 单行截断
 * · 四态 · 头像降级）都不需要取数，拖 `useTopHolders` 进来只会让它们依赖一堆 QueryClient 接线。
 */
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  type HolderColumn,
  type HoldersSettlement,
  type PredictionHolder,
  type UseTopHoldersResult,
} from "@sigla/prediction";
import { HOLDER_FETCH_LIMIT, HOLDER_ROWS_COLLAPSED } from "@sigla/prediction/shell";

import { HoldersPanel } from "./HoldersPanel";

beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

afterEach(cleanup);

function holder(overrides: Partial<PredictionHolder> = {}): PredictionHolder {
  return {
    proxyWallet: "0x7a3f0000000000000000000000000000000e21c1",
    displayName: { kind: "handle", value: "whale-one" },
    avatarUrl: null,
    shares: new BigNumber("1400"),
    ...overrides,
  };
}

/** 一列 `count` 行，名字带列前缀（`up-0` / `down-0`…）⇒ 两列的行数能分开数。 */
function rows(prefix: string, count: number): PredictionHolder[] {
  return Array.from({ length: count }, (_, index) =>
    holder({
      proxyWallet: `0x${prefix}${index}`,
      displayName: { kind: "handle", value: `${prefix}-${index}` },
    }),
  );
}

const printed = (prefix: string) => screen.queryAllByText(new RegExp(`^${prefix}-\\d+$`));

const showMore = () => screen.queryByRole("button", { name: "Show more" });

function column(overrides: Partial<HolderColumn> = {}): HolderColumn {
  return {
    tokenId: "t-yes",
    label: "Yes",
    sideIndex: 0,
    isYesNo: true,
    holders: [holder()],
    ...overrides,
  };
}

function holdersResult(
  columns: readonly [HolderColumn, HolderColumn],
  overrides: Partial<UseTopHoldersResult> = {},
): UseTopHoldersResult {
  return { columns, isLoading: false, isError: false, refetch: vi.fn(), ...overrides };
}

function renderPanel(
  columns: readonly [HolderColumn, HolderColumn],
  legLabel: string | null = null,
  overrides: Partial<UseTopHoldersResult> = {},
  settlement: HoldersSettlement = { kind: "live" },
) {
  const ui: ReactNode = (
    <I18nProvider i18n={i18n}>
      <HoldersPanel
        holders={holdersResult(columns, overrides)}
        legLabel={legLabel}
        settlement={settlement}
      />
    </I18nProvider>
  );
  return render(ui);
}

describe("HoldersPanel", () => {
  it("列头 = `<label> holders` + 恒显示的 `SHARES`（label 原样印，不译）", () => {
    renderPanel([
      column({ label: "Lakers", holders: [] }),
      column({ tokenId: "t-no", label: "Celtics", sideIndex: 1, holders: [] }),
    ]);

    // 队全称原样进列头——`<label> holders` 整串不进 catalog，只有模板进。
    expect(screen.getByText("Lakers holders")).toBeTruthy();
    expect(screen.getByText("Celtics holders")).toBeTruthy();
    // 官网 `hidden lg:block` 窄屏隐藏，稿无响应式隐藏 ⇒ 两列各一份、恒在。
    expect(screen.getAllByText("SHARES")).toHaveLength(2);
  });

  it("🔴 tone 走 `sideIndex` 不按 label 猜色——label 与侧名反着写也不影响上色", () => {
    // 反证：把两列的 label 互换（`No` 落在 sideIndex 0 上）。按名字猜色的实现在这里必然标反。
    // isYesNo 家族走恒定结果色（ADR-0139 §10 / SIGLA-804）。
    renderPanel([
      column({ label: "No", sideIndex: 0, holders: [holder({ shares: new BigNumber("11") })] }),
      column({
        tokenId: "t-no",
        label: "Yes",
        sideIndex: 1,
        holders: [holder({ proxyWallet: "0xbb", shares: new BigNumber("22") })],
      }),
    ]);

    expect(screen.getByText("11").className).toContain("text-outcome-yes");
    expect(screen.getByText("22").className).toContain("text-outcome-no");
  });

  it("Up/Down（isYesNo: false）走跟随冷暖轴的涨跌色，与 Yes/No 恒定色分槽", () => {
    renderPanel([
      column({
        label: "Up",
        sideIndex: 0,
        isYesNo: false,
        holders: [holder({ shares: new BigNumber("11") })],
      }),
      column({
        tokenId: "t-no",
        label: "Down",
        sideIndex: 1,
        isYesNo: false,
        holders: [holder({ proxyWallet: "0xbb", shares: new BigNumber("22") })],
      }),
    ]);

    expect(screen.getByText("11").className).toContain("text-long");
    expect(screen.getByText("22").className).toContain("text-short");
  });

  it("折叠态每列至多 `HOLDER_ROWS_COLLAPSED` 行，超出 ⇒ 出面板级 `Show more`", () => {
    renderPanel([
      column({ holders: rows("up", HOLDER_ROWS_COLLAPSED + 2) }),
      column({ tokenId: "t-no", holders: [] }),
    ]);

    expect(printed("up")).toHaveLength(HOLDER_ROWS_COLLAPSED);
    expect(screen.queryByText(`up-${HOLDER_ROWS_COLLAPSED}`)).toBeNull();
    // 一颗、面板级——不是每列一颗。
    expect(screen.getAllByRole("button", { name: "Show more" })).toHaveLength(1);
  });

  it("点 `Show more` ⇒ 展到尽头、按钮**消失**（不可折回，同兄弟 tab 的 `Load more`）", () => {
    renderPanel([
      column({ holders: rows("up", HOLDER_ROWS_COLLAPSED + 2) }),
      column({ tokenId: "t-no", holders: [] }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Show more" }));

    expect(printed("up")).toHaveLength(HOLDER_ROWS_COLLAPSED + 2);
    expect(showMore()).toBeNull();
  });

  it("🔴 两列都 ≤ `HOLDER_ROWS_COLLAPSED` ⇒ **不出按钮**（没有可揭示的行）", () => {
    renderPanel([
      column({ holders: rows("up", HOLDER_ROWS_COLLAPSED) }),
      column({ tokenId: "t-no", sideIndex: 1, holders: rows("down", 3) }),
    ]);

    expect(showMore()).toBeNull();
  });

  it("🔴 两列不等长不收：`[50, 18]` 展开后各印各的，栅格不塌", () => {
    // 实测常态（`btc-updown-5m-1785979500` ⇒ `[Up 50, Down 18]`）：对齐到短列会丢真数据，
    // 补空行占位会编造不存在的行——两者在这条用例上都必红。
    renderPanel([
      column({ label: "Up", holders: rows("up", HOLDER_FETCH_LIMIT) }),
      column({ tokenId: "t-no", label: "Down", sideIndex: 1, holders: rows("down", 18) }),
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Show more" }));

    expect(printed("up")).toHaveLength(HOLDER_FETCH_LIMIT);
    expect(printed("down")).toHaveLength(18);
    // 栅格不塌：两列列头照在，且**仍是两列栅格**（jsdom 量不了布局，只能盯这条类；改成单列堆叠必红）。
    expect(screen.getByText("Up holders")).toBeTruthy();
    expect(screen.getByText("Down holders")).toBeTruthy();
    expect(screen.getAllByText("SHARES")).toHaveLength(2);
    expect(screen.getByTestId("prediction-holders").querySelector(".grid-cols-2")).toBeTruthy();
  });

  it("份额千分位 + 取整 `ROUND_HALF_UP` + 不缩写（照官网实测）", () => {
    renderPanel([
      column({
        holders: [
          holder({ proxyWallet: "0xa", shares: new BigNumber("1062123.9948") }),
          holder({ proxyWallet: "0xb", shares: new BigNumber("146.607058") }),
        ],
      }),
      column({ tokenId: "t-no", holders: [] }),
    ]);

    // 缩写成 `1.1M` / 向下取成 `146` 都会在这里红。
    expect(screen.getByText("1,062,124")).toBeTruthy();
    expect(screen.getByText("147")).toBeTruthy();
  });

  it("名字格单行 `truncate`——**不是** comments 那条 `break-all`", () => {
    // 实测存在的机器串形态：`displayUsernamePublic: true` 且 name 是 56 字符零空格的占位串。
    const machineHandle = "0x92dE3f8a1b0000000000000000000000000000ab-1777726296666";
    renderPanel([
      column({ holders: [holder({ displayName: { kind: "handle", value: machineHandle } })] }),
      column({ tokenId: "t-no", holders: [] }),
    ]);

    const cell = screen.getByText(machineHandle);
    expect(cell.className).toContain("truncate");
    // 定高表格行：`break-all` 会把这一行撑成 4~5 行、打乱同排两列的行高。
    expect(cell.className).not.toContain("break-all");
  });

  it("显示名走四档判别式：address 档截地址、anon 档出文案", () => {
    renderPanel([
      column({
        holders: [
          holder({
            proxyWallet: "0xa",
            displayName: { kind: "address", value: "0x7a3f0000000000000000000000000000000e21c1" },
          }),
          holder({ proxyWallet: "0xb", displayName: { kind: "anon" } }),
        ],
      }),
      column({ tokenId: "t-no", holders: [] }),
    ]);

    expect(screen.getByText("0x7a3f…21c1")).toBeTruthy();
    expect(screen.getByText("Anon")).toBeTruthy();
  });

  it("multi 面印当前腿的名字；其余形态整行不渲（不留空槽）", () => {
    const columns: readonly [HolderColumn, HolderColumn] = [
      column({ holders: [] }),
      column({ tokenId: "t-no", sideIndex: 1, label: "No", holders: [] }),
    ];

    const { rerender } = renderPanel(columns, "Zohran Mamdani");
    expect(screen.getByText("Zohran Mamdani")).toBeTruthy();

    rerender(
      <I18nProvider i18n={i18n}>
        <HoldersPanel
          holders={holdersResult(columns)}
          legLabel={null}
          settlement={{ kind: "live" }}
        />
      </I18nProvider>,
    );
    expect(screen.queryByText("Zohran Mamdani")).toBeNull();
  });

  it("加载 = 两列各 `HOLDER_ROWS_COLLAPSED` 行骨架（行数与初印同源，否则落地会跳一次高度）", () => {
    renderPanel([column({ holders: [] }), column({ tokenId: "t-no", holders: [] })], null, {
      isLoading: true,
    });

    const skeletons = screen.getAllByTestId("prediction-holders-skeleton");
    expect(skeletons).toHaveLength(2);
    for (const columnSkeleton of skeletons) {
      expect(columnSkeleton.children).toHaveLength(HOLDER_ROWS_COLLAPSED);
    }
    // 骨架期**不出空态文案**：还没查完与「查了个空」是两件事。
    expect(screen.queryByText("There are no holders.")).toBeNull();
  });

  it("🔴 空是**列级不是面板级**：空列列头照渲、栅格不塌，有数据那列照印", () => {
    renderPanel([
      column({
        label: "Up",
        holders: [holder({ displayName: { kind: "handle", value: "kept" } })],
      }),
      column({ tokenId: "t-no", label: "Down", sideIndex: 1, holders: [] }),
    ]);

    // 面板级空态会把「一列空一列有」（结束几十分钟后的 updown 面）整个吞掉——这两条一起才挡得住。
    expect(screen.getByText("kept")).toBeTruthy();
    expect(screen.getByText("Down holders")).toBeTruthy();
    expect(screen.getAllByText("SHARES")).toHaveLength(2);
    // 官网原文，**句点在串内**；只有空的那一列出这一行。
    expect(screen.getAllByText("There are no holders.")).toHaveLength(1);
  });

  it("🔴 失败是**整面板级**、判据是**裸 `isError`**（列表非空也照出），且 `Retry` 真触发 refetch", () => {
    const refetch = vi.fn();
    // 手上有数据仍出失败态：`&& 列表为空` 是 comments 那条复合判据，本面单发拉够 ⇒ 没有适用面。
    renderPanel([column(), column({ tokenId: "t-no", sideIndex: 1 })], null, {
      isError: true,
      refetch,
    });

    expect(screen.getByTestId("prediction-holders-error")).toBeTruthy();
    expect(screen.getByText("Couldn't load holders.")).toBeTruthy();
    // 一发请求覆盖两列 ⇒ 没有「只有一列失败」这种态：两列的列头一并让位。
    expect(screen.queryByText("Yes holders")).toBeNull();
    expect(screen.queryByText("whale-one")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("🔴 失败态与空态**长得不一样**——5xx 与「没人持仓」不能渲成同一个样", () => {
    const { unmount } = renderPanel([
      column({ holders: [] }),
      column({ tokenId: "t-no", holders: [] }),
    ]);
    const emptyText = screen.getAllByTestId("prediction-holders-empty")[0]?.textContent;
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    unmount();

    renderPanel([column({ holders: [] }), column({ tokenId: "t-no", holders: [] })], null, {
      isError: true,
    });
    expect(screen.queryByTestId("prediction-holders-empty")).toBeNull();
    expect(screen.getByTestId("prediction-holders-error").textContent).not.toBe(emptyText);
  });

  it("🔴 settled 且赢家列空 ⇒ 出 `No unredeemed holders.` 且**赢家那列**列头带 ✓", () => {
    // 结束几十分钟后的实态：赢家 redeem 后掉出榜（列空），输家永久留榜（列满）。
    // 🔴 赢家**放第二列**：写成「第 0 列打 ✓」的实现在这里必红（放第一列的话那种实现恰好也绿）。
    renderPanel(
      [
        column({ tokenId: "t-up", label: "Up" }),
        column({ tokenId: "t-down", label: "Down", sideIndex: 1, holders: [] }),
      ],
      null,
      {},
      { kind: "settled", winnerTokenId: "t-down" },
    );

    // live 那句是官网原文、说的是「没人持仓」；settled 这句只陈述榜单口径（榜本就是未赎回者）。
    expect(screen.getByText("No unredeemed holders.")).toBeTruthy();
    expect(screen.queryByText("There are no holders.")).toBeNull();
    // 榜照渲：输家那列一行不少（衰减快照是真数据，不隐不淡化）。
    expect(screen.getByText("whale-one")).toBeTruthy();
    // ✓ 比 tokenId 不看 label / 不看列位置：只有 `t-down` 那列带。
    const marks = screen.getAllByTestId("prediction-holders-winner");
    expect(marks).toHaveLength(1);
    expect(marks[0]?.parentElement?.textContent).toContain("Down holders");
    // 注解是**面板级**：放列头会印两遍。
    expect(
      screen.getAllByText("Resolved — winners disappear from this list as they redeem."),
    ).toHaveLength(1);
  });

  it("🔴 `winnerTokenId: null`（平局 / 50-50 裁决）⇒ 两列都不带 ✓，但注解照出", () => {
    renderPanel(
      [column({ tokenId: "t-yes" }), column({ tokenId: "t-no", label: "No", sideIndex: 1 })],
      null,
      {},
      { kind: "settled", winnerTokenId: null },
    );

    expect(screen.queryByTestId("prediction-holders-winner")).toBeNull();
    expect(screen.getByTestId("prediction-holders-settled-note")).toBeTruthy();
  });

  it("live ⇒ 无注解、无 ✓，空列仍是官网原文（结算是装饰，不动 live 口径）", () => {
    renderPanel([column({ holders: [] }), column({ tokenId: "t-no", sideIndex: 1 })]);

    expect(screen.queryByTestId("prediction-holders-settled-note")).toBeNull();
    expect(screen.queryByTestId("prediction-holders-winner")).toBeNull();
    expect(screen.getByText("There are no holders.")).toBeTruthy();
  });

  it("🔴 头像加载失败 ⇒ `<img>` **消失**、换首字母色块（换回 Radix `Avatar` 这条会红）", () => {
    renderPanel([
      column({
        holders: [
          holder({ avatarUrl: "https://polymarket-upload.example/broken.png" }),
          holder({
            proxyWallet: "0xnoavatar",
            displayName: { kind: "handle", value: "zoe" },
            avatarUrl: null,
          }),
        ],
      }),
      column({ tokenId: "t-no", holders: [] }),
    ]);

    // 缺 URL 那行本来就是色块。
    expect(screen.getAllByTestId("prediction-holder-avatar-fallback")).toHaveLength(1);
    const image = screen.getByTestId("prediction-holder-avatar");

    fireEvent.error(image);

    expect(screen.queryByTestId("prediction-holder-avatar")).toBeNull();
    expect(screen.getAllByTestId("prediction-holder-avatar-fallback")).toHaveLength(2);
    expect(screen.getByText("W")).toBeTruthy();
  });
});
