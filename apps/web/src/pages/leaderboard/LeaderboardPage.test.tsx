import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { bindLeaderboardPreferenceStorage, leaderboardRuntimeSlot } from "@sigla/leaderboard";
import {
  createTestLeaderboardRuntime,
  LeaderboardRow,
  type TestLeaderboardRuntime,
} from "@sigla/leaderboard/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { LeaderboardPage } from "./LeaderboardPage";

/** stats 源：`data` 未给 = 读永远在路上；`isError` = 榜单读失败。改源后 `refreshSource()` 模拟 stats 更新。 */
let source: { readonly data?: readonly LeaderboardRow[]; readonly isError?: boolean } = {};
let runtime: TestLeaderboardRuntime;
let queryClient: QueryClient;

function serve(next: typeof source): void {
  source = next;
}

/** 读口 Promise 落定 + React Query 的 setTimeout(0) 批量通知各让一拍。 */
async function settle(): Promise<void> {
  for (let tick = 0; tick < 2; tick += 1) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
}

async function refreshSource(): Promise<void> {
  await act(async () => {
    await queryClient.refetchQueries();
  });
  await settle();
}
// 导航动作只需拿到地址；测试不装 router 上下文。
vi.mock("@/platform/routing/useOpenTrader", () => ({
  useOpenTrader: () => vi.fn(),
  useTraderHref: () => (address: string) => `/en-US/traders/${address}`,
}));

Element.prototype.hasPointerCapture = vi.fn(() => false);
Element.prototype.setPointerCapture = vi.fn();
Element.prototype.releasePointerCapture = vi.fn();
Element.prototype.scrollIntoView = vi.fn();

let viewportWidth = 1200;
const viewportListeners = new Set<() => void>();
window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: query === "(max-width: 1000px)" && viewportWidth <= 1000,
  media: query,
  onchange: null,
  addEventListener: (_: string, listener: () => void) => viewportListeners.add(listener),
  removeEventListener: (_: string, listener: () => void) => viewportListeners.delete(listener),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));
beforeAll(() => {
  i18n.load("en-US", {});
  i18n.activate("en-US");
});

afterEach(() => vi.restoreAllMocks());

/** 真 `useLeaderboard` 跑在 fake leaderboard runtime 上（每次挂载一份新 query 缓存，同新会话）。 */
async function renderPage(node: ReactNode) {
  runtime = createTestLeaderboardRuntime(
    source.isError === true
      ? { error: new Error("Leaderboard data is unavailable") }
      : { rows: () => source.data },
  );
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(leaderboardRuntimeSlot, runtime),
        ]}
      >
        <I18nProvider i18n={i18n}>
          <TooltipProvider>{node}</TooltipProvider>
        </I18nProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  await settle();
  return result;
}

function row(overrides: Partial<Omit<LeaderboardRow, "traderLabel">> = {}): LeaderboardRow {
  const performance = {
    pnl: new BigNumber("-158909.44"),
    roi: new BigNumber("-0.8036"),
    volume: new BigNumber("32623625.55"),
  };
  return new LeaderboardRow({
    sourceIndex: 0,
    address: "0x499300000000000000000000000000000000f291",
    displayName: "Lao Gan Ma",
    accountValue: new BigNumber("10024765365.65"),
    performances: { day: performance, week: performance, month: performance, allTime: performance },
    ...overrides,
  });
}

function rows(count: number): readonly LeaderboardRow[] {
  return Array.from({ length: count }, (_, index) =>
    row({
      sourceIndex: index,
      address: asAddress(`0x${String(index + 1).padStart(40, "0")}`),
      displayName: `Trader ${index + 1}`,
    }),
  );
}

describe("LeaderboardPage", () => {
  beforeEach(() => {
    viewportWidth = 1200;
    viewportListeners.clear();
    vi.clearAllMocks();
    localStorage.clear();
    source = {};
    bindLeaderboardPreferenceStorage(globalThis.localStorage);
  });

  it("loading 可被视觉和辅助技术区分且不伪装为空榜", async () => {
    serve({});
    await renderPage(<LeaderboardPage />);
    expect(screen.getByRole("status", { name: "Loading leaderboard" })).not.toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("error 显示 retry 并复用 query owner refetch", async () => {
    serve({ isError: true });
    await renderPage(<LeaderboardPage />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByRole("alert")).not.toBeNull();
    await settle();
    expect(runtime.statsCalls).toHaveLength(2);
  });

  it("成功态渲染六列、Trader 昵称与地址回退、同色金融文本和逐字脚注", async () => {
    const fallbackRow = row({
      sourceIndex: 1,
      address: "0x18480bc9d5a09ce58c651d7a71be177abf8f5a8d",
      displayName: null,
    });
    serve({ data: [row(), fallbackRow] });
    await renderPage(<LeaderboardPage />);
    expect(screen.getAllByRole("columnheader")).toHaveLength(6);
    expect(screen.getByText("Lao Gan Ma")).not.toBeNull();
    expect(screen.getByText("0x1848...5a8d")).not.toBeNull();
    expect(screen.getAllByText("-$158,909.44")).toHaveLength(2);
    expect(screen.getAllByText("-80.36%")).toHaveLength(2);
    expect(
      screen.getByText(/Excludes accounts with less than 100k USDC account value/).textContent,
    ).toBe(
      "Excludes accounts with less than 100k USDC account value and less than 10M USDC trading volume. ROI = PNL / max(100, starting account value + maximum net deposits) for the time window.",
    );
  });

  it("displayName 仅作为文本渲染", async () => {
    const unsafeMarkup = '<img src="x" onerror="alert(1)">';
    serve({ data: [row({ displayName: unsafeMarkup })] });

    await renderPage(<LeaderboardPage />);

    expect(screen.getByText(unsafeMarkup)).not.toBeNull();
    expect(document.querySelector("img")).toBeNull();
  });

  it("按地址/displayName 不区分大小写包含匹配、保留全局 Rank，并在无结果时静默显示 1-0 of 0", async () => {
    const target = row({
      sourceIndex: 2,
      address: "0x18480bc9d5a09ce58c651d7a71be177abf8f5a8d",
      displayName: null,
    });
    serve({
      data: [
        row({ sourceIndex: 0, address: "0x1111000000000000000000000000000000000000" }),
        row({ sourceIndex: 1, address: "0x2222000000000000000000000000000000000000" }),
        target,
      ],
    });
    await renderPage(<LeaderboardPage />);

    const search = screen.getByPlaceholderText("Search by wallet address...");

    // 大写前缀命中（SIGLA-1348：原实现区分大小写，官方不区分）
    fireEvent.change(search, { target: { value: "0x1848" } });
    const targetRow = screen.getByRole("row", {
      name: "Open trader 0x1848...5a8d",
    });
    expect(within(targetRow).getAllByRole("cell")[0]?.textContent).toBe("3");
    expect(screen.getByText("1-1 of 1")).not.toBeNull();

    // 地址中段命中（原实现只做前缀，官方是包含匹配）
    fireEvent.change(search, { target: { value: "0bc9d5a09ce58c651d7a" } });
    expect(screen.getByText("1-1 of 1")).not.toBeNull();

    // displayName 片段命中（原实现完全不搜 displayName）
    fireEvent.change(search, { target: { value: "lao gan" } });
    expect(screen.getByText("1-2 of 2")).not.toBeNull();

    fireEvent.change(search, { target: { value: "0xdeadbeef" } });
    expect(screen.getByRole("table")).not.toBeNull();
    expect(screen.getByText("1-0 of 0")).not.toBeNull();
    expect(screen.queryByText(/No results|No matching traders/i)).toBeNull();
  });

  it("分页推进全局 Rank、改变 page size 回首页且不触发 stats refetch", async () => {
    const user = userEvent.setup();
    serve({ data: rows(53) });
    await renderPage(<LeaderboardPage />);

    expect(screen.getByText("1-10 of 53")).not.toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(11);

    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("11-20 of 53")).not.toBeNull();
    expect(within(screen.getAllByRole("row")[1]!).getAllByRole("cell")[0]?.textContent).toBe("11");

    await user.click(screen.getByRole("button", { name: "Previous page" }));
    expect(screen.getByText("1-10 of 53")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Next page" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "0x0" } });
    expect(screen.getByText("1-10 of 53")).not.toBeNull();

    await user.click(screen.getByRole("combobox", { name: "Rows per page:" }));
    await user.click(screen.getByRole("option", { name: "25" }));
    expect(screen.getByText("1-25 of 53")).not.toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(26);

    await user.click(screen.getByRole("button", { name: "Next page" }));
    await user.click(screen.getByRole("combobox", { name: "Rows per page:" }));
    await user.click(screen.getByRole("option", { name: "50" }));
    expect(screen.getByText("1-50 of 53")).not.toBeNull();

    await user.click(screen.getByRole("combobox", { name: "Rows per page:" }));
    await user.click(screen.getByRole("option", { name: "5" }));
    expect(screen.getByText("1-5 of 53")).not.toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(6);

    await user.click(screen.getByRole("button", { name: "Next page" }));
    await user.click(screen.getByRole("button", { name: "Account Value" }));
    expect(screen.getByText("1-5 of 53")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Next page" }));
    await user.click(screen.getByRole("radio", { name: "24h" }));
    expect(screen.getByText("1-5 of 53")).not.toBeNull();
    expect(runtime.statsCalls).toHaveLength(1);
  });

  it("source rows 变小时夹取唯一页索引，随后增长也不跳回旧的越界页", async () => {
    const user = userEvent.setup();
    serve({ data: rows(25) });
    await renderPage(<LeaderboardPage />);

    await user.click(screen.getByRole("button", { name: "Next page" }));
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("21-25 of 25")).not.toBeNull();

    serve({ data: rows(12) });
    await refreshSource();
    expect(screen.getByText("11-12 of 12")).not.toBeNull();

    serve({ data: rows(35) });
    await refreshSource();
    expect(screen.getByText("11-20 of 35")).not.toBeNull();
  });

  it.each([
    ["Account Value", "accountValue"],
    ["PNL (30D)", "pnl"],
    ["ROI (30D)", "roi"],
    ["Volume (30D)", "volume"],
  ] as const)("%s 两次激活依次切为升序、降序并同步 aria 与图标", async (label, key) => {
    const user = userEvent.setup();
    serve({ data: [row()] });
    await renderPage(<LeaderboardPage />);
    const button = screen.getByRole("button", { name: label });
    const header = screen.getByRole("columnheader", { name: label });

    await user.click(button);
    expect(header.getAttribute("aria-sort")).toBe("ascending");
    expect(button.querySelector("svg")?.getAttribute("data-sort-direction")).toBe("asc");

    await user.click(button);
    expect(header.getAttribute("aria-sort")).toBe("descending");
    expect(button.querySelector("svg")?.getAttribute("data-sort-direction")).toBe("desc");
    expect(
      JSON.parse(localStorage.getItem("sigla.leaderboard.ordering.v1") ?? "null"),
    ).toMatchObject({
      key,
      direction: "desc",
    });
  });

  it("默认 PNL 降序；新列连点三次升降切换、重算 Rank 并持久恢复", async () => {
    const user = userEvent.setup();
    serve({
      data: [
        row({
          sourceIndex: 0,
          address: "0x1111000000000000000000000000000000000000",
          accountValue: new BigNumber("10"),
        }),
        row({
          sourceIndex: 1,
          address: "0x2222000000000000000000000000000000000000",
          accountValue: new BigNumber("1"),
        }),
        row({
          sourceIndex: 2,
          address: "0x3333000000000000000000000000000000000000",
          accountValue: new BigNumber("5"),
        }),
      ],
    });
    const firstRender = await renderPage(<LeaderboardPage />);
    const accountValue = screen.getByRole("button", { name: "Account Value" });

    await user.click(accountValue);
    expect(
      screen
        .getAllByRole("row")
        .slice(1)
        .map((tableRow) => tableRow.firstElementChild?.textContent),
    ).toEqual(["3", "2", "1"]);
    expect(
      screen.getByRole("columnheader", { name: "Account Value" }).getAttribute("aria-sort"),
    ).toBe("ascending");

    await user.click(accountValue);
    expect(
      screen
        .getAllByRole("row")
        .slice(1)
        .map((tableRow) => tableRow.firstElementChild?.textContent),
    ).toEqual(["1", "2", "3"]);

    await user.click(accountValue);
    expect(
      screen.getByRole("columnheader", { name: "Account Value" }).getAttribute("aria-sort"),
    ).toBe("ascending");
    expect(JSON.parse(localStorage.getItem("sigla.leaderboard.ordering.v1") ?? "null")).toEqual({
      version: 1,
      key: "accountValue",
      direction: "asc",
    });

    firstRender.unmount();
    await renderPage(<LeaderboardPage />);
    expect(
      screen.getByRole("columnheader", { name: "Account Value" }).getAttribute("aria-sort"),
    ).toBe("ascending");
  });

  it("默认 30D，pointer 切换四档时更新列头与对应指标并持久化窗口", async () => {
    const user = userEvent.setup();
    const currentUrl = window.location.href;
    const performance = (pnl: string) => ({
      pnl: new BigNumber(pnl),
      roi: new BigNumber(pnl).dividedBy(100),
      volume: new BigNumber(pnl).multipliedBy(10),
    });
    serve({
      data: [
        row({
          performances: {
            day: performance("1"),
            week: performance("2"),
            month: performance("3"),
            allTime: performance("4"),
          },
        }),
      ],
    });
    await renderPage(<LeaderboardPage />);

    expect(screen.getByRole("radio", { name: "30D" }).getAttribute("data-state")).toBe("on");
    expect(screen.getByRole("button", { name: "PNL (30D)" })).not.toBeNull();
    expect(screen.getByRole("cell", { name: "$3.00" })).not.toBeNull();

    for (const [label, pnl, value] of [
      ["24h", "$1.00", "day"],
      ["7D", "$2.00", "week"],
      ["30D", "$3.00", "month"],
      ["All-time", "$4.00", "allTime"],
    ] as const) {
      await user.click(screen.getByRole("radio", { name: label }));
      expect(screen.getByRole("button", { name: `PNL (${label})` })).not.toBeNull();
      expect(screen.getByRole("cell", { name: pnl })).not.toBeNull();
      expect(localStorage.getItem("sigla.leaderboard.window.v1")).toBe(value);
    }

    expect(window.location.href).toBe(currentUrl);
  });

  it("预置窗口偏好后首屏列头为 7D", async () => {
    localStorage.setItem("sigla.leaderboard.window.v1", "week");
    serve({ data: [row()] });
    await renderPage(<LeaderboardPage />);

    expect(screen.getByRole("button", { name: "PNL (7D)" })).not.toBeNull();
  });

  it("键盘切窗保留 PNL 降序并按新窗口重排、重算 Rank", async () => {
    const user = userEvent.setup();
    const performance = (pnl: string) => ({
      pnl: new BigNumber(pnl),
      roi: new BigNumber(pnl).dividedBy(100),
      volume: new BigNumber(pnl).multipliedBy(10),
    });
    const first = row({
      sourceIndex: 0,
      address: "0x1111000000000000000000000000000000000000",
      displayName: "First Trader",
      performances: {
        day: performance("9"),
        week: performance("2"),
        month: performance("3"),
        allTime: performance("4"),
      },
    });
    const second = row({
      sourceIndex: 1,
      address: "0x2222000000000000000000000000000000000000",
      displayName: "Second Trader",
      performances: {
        day: performance("5"),
        week: performance("6"),
        month: performance("7"),
        allTime: performance("8"),
      },
    });
    serve({ data: [first, second] });
    await renderPage(<LeaderboardPage />);

    const traderOrder = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((tableRow) => within(tableRow).getAllByRole("cell")[1]?.textContent);
    expect(traderOrder()).toEqual(["Second Trader", "First Trader"]);

    const selector = screen.getByRole("radio", { name: "24h" });
    await user.click(selector);

    expect(document.activeElement).toBe(selector);
    expect(selector.getAttribute("data-state")).toBe("on");
    expect(traderOrder()).toEqual(["First Trader", "Second Trader"]);
    expect(
      screen
        .getAllByRole("row")
        .slice(1)
        .map((tableRow) => tableRow.firstElementChild?.textContent),
    ).toEqual(["1", "2"]);
    expect(screen.getByRole("columnheader", { name: "PNL (24h)" }).getAttribute("aria-sort")).toBe(
      "descending",
    );
  });

  it("新会话恢复窗口与排序偏好", async () => {
    const user = userEvent.setup();
    serve({ data: [row()] });
    const firstVisit = await renderPage(<LeaderboardPage />);

    await user.click(screen.getByRole("button", { name: "Account Value" }));
    await user.click(screen.getByRole("radio", { name: "7D" }));
    expect(screen.getByRole("button", { name: "PNL (7D)" })).not.toBeNull();

    firstVisit.unmount();
    bindLeaderboardPreferenceStorage(globalThis.localStorage);
    await renderPage(<LeaderboardPage />);

    expect(screen.getByRole("radio", { name: "7D" }).getAttribute("data-state")).toBe("on");
    expect(
      screen.getByRole("columnheader", { name: "Account Value" }).getAttribute("aria-sort"),
    ).toBe("ascending");
  });

  it("1001→1000→1001 保留搜索/页码/窗口/排序，小屏下拉覆盖四键的升降序", async () => {
    const user = userEvent.setup();
    serve({ data: rows(25) });
    await renderPage(<LeaderboardPage />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Trader" } });
    await user.click(screen.getByRole("radio", { name: "7D" }));
    await user.click(screen.getByRole("button", { name: "Account Value" }));
    await user.click(screen.getByRole("button", { name: "Next page" }));
    const resize = (width: number) =>
      act(() => {
        viewportWidth = width;
        viewportListeners.forEach((listener) => listener());
      });
    resize(1000);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("11-20 of 25")).not.toBeNull();
    expect(screen.getByRole("searchbox").getAttribute("value")).toBe("Trader");
    expect(screen.getByRole("combobox", { name: "Sort" }).textContent).toContain(
      "Account Value: Ascending",
    );
    expect(screen.getAllByText("PNL (7D)")).toHaveLength(10);
    resize(1001);
    expect(screen.getByText("11-20 of 25")).not.toBeNull();
    expect(
      screen.getByRole("columnheader", { name: "Account Value" }).getAttribute("aria-sort"),
    ).toBe("ascending");
    resize(1000);
    for (const [label, key] of [
      ["Account Value", "accountValue"],
      ["PNL (7D)", "pnl"],
      ["ROI (7D)", "roi"],
      ["Volume (7D)", "volume"],
    ] as const) {
      for (const [directionLabel, direction] of [
        ["Descending", "desc"],
        ["Ascending", "asc"],
      ] as const) {
        await user.click(screen.getByRole("combobox", { name: "Sort" }));
        expect(screen.getAllByRole("option")).toHaveLength(8);
        await user.click(screen.getByRole("option", { name: `${label}: ${directionLabel}` }));
        expect(
          JSON.parse(localStorage.getItem("sigla.leaderboard.ordering.v1") ?? "null"),
        ).toMatchObject({ key, direction });
        expect(screen.getByText("1-10 of 25")).not.toBeNull();
      }
    }
  });
});
