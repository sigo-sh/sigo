// @vitest-environment jsdom
import { useState, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import {
  outcomeRuntimeSlot,
  type OutcomeBrowseMarket,
  type OutcomePosition,
  type OutcomePositionMarketKey,
  type OutcomeQuestion,
} from "@sigla/outcome";
import { outcomePositionsTableOf } from "@sigla/outcome/shell";
import {
  buildOutcomeMarket,
  createTestOutcomeRuntime,
  filterOutcomePositions,
  OutcomeBalance,
  projectOutcomePositions,
} from "@sigla/outcome/testing";
import type {
  AccountActivityOutcomesPreferences,
  AccountActivityPreferenceTables,
} from "@sigla/portfolio";
import {
  DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  OUTCOME_SORT_COLUMNS,
} from "@sigla/portfolio/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { BALANCE_MASK, setHideBalances } from "@sigla/trade-settings";

import {
  act,
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { OutcomesView } from "./OutcomesView";

const MASTER = asAddress("0x1111111111111111111111111111111111111111");
const AGENT = asAddress("0x2222222222222222222222222222222222222222");

const mocks = vi.hoisted(() => ({
  /** 签名者的 exchange 写口替身：平仓（全部 / 行内 Market）都落到 `order`，这里记录真提交。 */
  order: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  present: vi.fn(),
}));

/** HL IOC 卖单成交回包。 */
const FILLED = {
  status: "ok",
  response: {
    type: "order",
    data: { statuses: [{ filled: { totalSz: "1", avgPx: "0.5", oid: 1 } }] },
  },
};

/** exchange.order 第 n 次调用里的那一笔订单（`orders[0]`）。 */
function submittedOrder(call = 0): { a: number; b: boolean; s: string } {
  const [action] = mocks.order.mock.calls[call] as [
    { orders: [{ a: number; b: boolean; s: string }] },
  ];
  return action.orders[0];
}

/** 写动作走真 hook：fake outcome runtime + 平台 runtime + 账户会话（未决写尝试账本按会话取）+ 真写门。 */
function Providers({ children }: { readonly children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
        ]}
      >
        <TestAccountProvider account={MASTER} agent={AGENT} signer={signer}>
          <TradingWriteIntentProvider renderExplainer={() => null}>
            {children}
          </TradingWriteIntentProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

function render(ui: ReactElement) {
  return renderWithI18n(<Providers>{ui}</Providers>);
}

let positions: ReadonlyArray<OutcomePosition> = [];
let isLoading = false;
let isError = false;

/**
 * 持仓数据与筛选偏好都已上提到宿主（SIGLA-1452）：`OutcomesView` 纯吃 props，不再自己订阅 /
 * 自己开偏好 state。这里用一个本地持有偏好的壳模拟宿主（`AccountActivityView`），让点击筛选器
 * 之类的交互测试仍能验证「点了之后表真的变了」。
 */
function Harness({
  activeMarketKey,
  initialPreferences = DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.outcomes,
}: {
  readonly activeMarketKey?: OutcomePositionMarketKey | undefined;
  readonly initialPreferences?: AccountActivityOutcomesPreferences;
}): ReactNode {
  const [preferences, setPreferences] = useState(initialPreferences);
  const updateTable = <K extends keyof AccountActivityPreferenceTables>(
    table: K,
    patch: Partial<AccountActivityPreferenceTables[K]>,
  ): void => {
    if (table !== "outcomes") return;
    setPreferences((current) => ({
      ...current,
      ...(patch as Partial<AccountActivityOutcomesPreferences>),
    }));
  };
  // 镜像 AccountActivityView 的接线：可见行只算一遍，Harness 既不是宿主也不是表，
  // 但要站在宿主的位置替它把这一步做了，否则测的就不是真实接线（SIGLA-1452 code review）。
  // Market 过滤值的「无活跃语境自愈」走内核读模型（与 OutcomesView 同一份）。
  const { effectiveMarket } = outcomePositionsTableOf({
    positions,
    visibleRows: positions,
    market: preferences.market,
    activeMarketKey,
  });
  const visibleRows = filterOutcomePositions(positions, {
    side: preferences.side,
    market: effectiveMarket,
    activeMarketKey,
  });
  return (
    <OutcomesView
      positions={positions}
      visibleRows={visibleRows}
      isLoading={isLoading}
      isError={isError}
      activeMarketKey={activeMarketKey}
      preferences={preferences}
      updateTable={updateTable}
    />
  );
}

// 镜像 PositionsView.test.tsx 的同款 Market 单元格导航 mock（SIGLA-1448）。
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    params,
    children,
    to: _to,
    ...rest
  }: {
    readonly to: string;
    readonly params: { readonly locale: string; readonly _splat: string };
    readonly children: ReactNode;
  }) => (
    <a href={`/${params.locale}/trade/${params._splat}`} {...rest}>
      {children}
    </a>
  ),
}));

// 唯一写口替身：agent 签名路径不在本测试职责内，平仓的真提交落到 exchange.order。
// 会话 / 写门 / 入口动作都是**真的**（`TestAccountProvider` Ready + 真 `TradingWriteIntentProvider`）。
const signer = createTestTradingSigner({
  accountAddress: MASTER,
  agentAddress: AGENT,
  exchange: { order: mocks.order },
});

// 回执呈现（toast）由 outcomeCloseFeedbackText.test.ts（文案）验；这里只证接线把回执交给呈现。
vi.mock("./useOutcomeCloseReceiptPresenter", () => ({
  useOutcomeCloseReceiptPresenter: () => ({ present: mocks.present }),
}));

// Convert 对话框自身行为已在 OutcomeConvertDialog.test.tsx 验过；这里只证「每行有没有这个入口」，
// 桩成一个可定位的按钮，避免要为每一行搭 AccountContext / useOutcomeBalances 全链路。
vi.mock("./OutcomeConvertDialog", () => ({
  OutcomeConvertDialog: () => <button data-testid="outcome-convert-trigger">Convert</button>,
}));

// Limit 对话框自身行为（价格裁决 / 提示 / 提交）已在 OutcomeCloseLimitDialog.test.tsx 验过；这里
// 只证「每行有没有这个入口」（SIGLA-1454）。
vi.mock("./OutcomeCloseLimitDialog", () => ({
  OutcomeCloseLimitDialog: () => (
    <button data-testid="outcome-position-limit-close-trigger">Limit</button>
  ),
}));

const question: OutcomeQuestion = {
  questionId: 4,
  identity: { kind: "question", questionId: 4 },
  fallbackOutcomeId: 9999,
  name: "Will BTC finish above the target?",
  category: "crypto",
  subCategory: undefined,
  icon: undefined,
  settlementDetails: { kind: "unavailable", title: "Will BTC finish above the target?" },
  searchKeywords: [],
  openInterest: new BigNumber(0),
  firstYesCoin: "#1230",
  slots: [
    {
      outcomeId: 123,
      name: "BTC target",
      yesCoin: "#1230",
      yesChance: undefined,
      noChance: undefined,
      volume24h: new BigNumber(0),
      noVolume24h: new BigNumber(0),
      yesMarkPx: "0.62",
      noMarkPx: "0.38",
      yesOrderMidPx: "0.62",
      noOrderMidPx: "0.38",
      quoteToken: "USDC",
      sides: [
        { binarySide: 0, side: "yes", token: 1230, label: "Yes" },
        { binarySide: 1, side: "no", token: 1231, label: "No" },
      ],
    },
  ],
};

const standalone: OutcomeBrowseMarket = {
  identity: { kind: "standalone", outcomeId: 7177 },
  outcomeId: 7177,
  name: "BTC touches 77,500 by Nov 1 at 8:00 AM",
  category: "crypto",
  subCategory: undefined,
  icon: undefined,
  settlementDetails: {
    kind: "unavailable",
    title: "BTC touches 77,500 by Nov 1 at 8:00 AM",
  },
  searchKeywords: [],
  openInterest: new BigNumber(0),
  firstYesCoin: "#71770",
  slots: [
    {
      outcomeId: 7177,
      name: "BTC touches 77,500 by Nov 1 at 8:00 AM",
      yesCoin: "#71770",
      yesChance: undefined,
      noChance: undefined,
      volume24h: new BigNumber(0),
      noVolume24h: new BigNumber(0),
      yesMarkPx: "0.12",
      noMarkPx: "0.88",
      yesOrderMidPx: "0.12",
      noOrderMidPx: "0.88",
      quoteToken: "USDC",
      sides: [
        { binarySide: 0, side: "yes", token: 71770, label: "Yes" },
        { binarySide: 1, side: "no", token: 71771, label: "No" },
      ],
      sideSlugs: [
        "btc-touches-77500-by-nov-1-at-800-am",
        "btc-touches-77500-by-nov-1-at-800-am-no",
      ],
    },
  ],
};

/** 行渲染顺序（`bodyRowProps` 把 token 烤进 `<tr id>`，SIGLA-1451 排序断言据此读行序）。 */
function outcomeRowIds(): string[] {
  return screen
    .getAllByRole("row")
    .map((row) => row.id)
    .filter((id) => id.startsWith("outcome-position-"));
}

beforeEach(() => {
  positions = [];
  isLoading = false;
  isError = false;
  mocks.order.mockReset().mockResolvedValue(FILLED);
  mocks.present.mockReset();
  localStorage.clear();
});

afterEach(cleanup);

describe("account activity OutcomesView", () => {
  beforeAll(() => {
    // cmdk（Market 过滤器）选中项滚动入视口；jsdom 无此 API（镜像 AccountActivityFilters.test.tsx）。
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("空账户仍显示两个过滤器、8 列表头与空态", () => {
    render(<Harness activeMarketKey={undefined} />);

    expect(screen.getByRole("button", { name: "Side: All" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Market: All" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader")).toHaveLength(8);
    expect((screen.getByTestId("outcomes-close-all") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("No outcomes yet")).toBeTruthy();
  });

  it("首屏 loading 与 query error 不误报为空账户", () => {
    isLoading = true;
    const loading = render(<Harness activeMarketKey={undefined} />);
    expect(screen.getByTestId("outcomes-loading")).toBeTruthy();
    expect(screen.queryByTestId("outcomes-empty")).toBeNull();
    loading.unmount();

    isLoading = false;
    isError = true;
    render(<Harness activeMarketKey={undefined} />);
    expect(screen.getByTestId("outcomes-error")).toBeTruthy();
    expect(screen.queryByTestId("outcomes-empty")).toBeNull();
  });

  it("Position Value 向下取整 2 位并带 quoteToken（9.879 → 9.87 USDC，SIGLA-1449）；entryNtl=0 时 PNL 官方口径强制归零", () => {
    // markPx 0.6586 × 15 = 9.879 → 向下取整 9.87（HALF_UP 会是 9.88，刻意区分两种舍位）。
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+1230",
          token: 1230,
          total: "15",
          hold: "0",
          entryNotional: "0",
        }),
      ],
      [{ ...question, slots: [{ ...question.slots[0]!, yesMarkPx: "0.6586" }] }],
    );
    render(<Harness activeMarketKey={undefined} />);

    expect(screen.getByText("9.87 USDC")).toBeTruthy();
    expect(screen.getByText("+$0.00 (+0.0%)")).toBeTruthy();
  });

  it("PNL (ROE %) 走镜像门 HALF_UP、带 $ 符号与千分位、正值着色 text-long", () => {
    // markPx 0.62 × 2005 = 1243.1；PNL = 1243.1 − 8.505 = 1234.595 → 半位向上 1,234.60；
    // ROE = 1234.595 / 8.505 × 100 ≈ 14516.1%（entryNtl 刻意取小值放大 ROE，只验证格式不验证业务量级）。
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+1230",
          token: 1230,
          total: "2005",
          hold: "0",
          entryNotional: "8.505",
        }),
      ],
      [question],
    );
    render(<Harness activeMarketKey={undefined} />);

    expect(screen.getByText("1,243.10 USDC")).toBeTruthy();
    const pnlCell = screen.getByText("+$1,234.60 (+14,516.1%)");
    expect(pnlCell).toBeTruthy();
    expect(pnlCell.className).toContain("text-long");
  });

  it("Hide Balances 开：Position Value / PNL 打码（含涨跌色），Size / 价格不遮（SIGLA-1036）", () => {
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+1230",
          token: 1230,
          total: "2005",
          hold: "0",
          entryNotional: "8.505",
        }),
      ],
      [question],
    );
    act(() => setHideBalances(true));
    try {
      render(<Harness activeMarketKey={undefined} />);
      expect(screen.queryByText("1,243.10 USDC")).toBeNull();
      expect(screen.getAllByText(BALANCE_MASK)).toHaveLength(2);
      expect(
        screen
          .getAllByText(BALANCE_MASK)
          .every((node) => !/text-(long|short)/.test(node.className)),
      ).toBe(true);
      // Size 列与 side 合并展示（`2005 Yes`，SIGLA-1448），不再是裸数字节点。
      expect(screen.getAllByText("2005 Yes").length).toBeGreaterThan(0);
    } finally {
      act(() => setHideBalances(false));
    }
  });

  it("确认取消不会提交订单", async () => {
    const user = userEvent.setup();
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+1230",
          token: 1230,
          total: "20",
          hold: "2",
          entryNotional: "8",
        }),
      ],
      [question],
    );
    render(<Harness activeMarketKey={undefined} />);

    await user.click(screen.getByTestId("outcomes-close-all"));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(mocks.order).not.toHaveBeenCalled();
  });

  it("Close All 只提交当前 Side/Market 过滤后可见且可卖的 rows", async () => {
    const user = userEvent.setup();
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+1230",
          token: 1230,
          total: "20",
          hold: "2",
          entryNotional: "8",
        }),
        new OutcomeBalance({
          coin: "+1231",
          token: 1231,
          total: "30",
          hold: "0",
          entryNotional: "18",
        }),
      ],
      [question],
    );
    render(<Harness activeMarketKey={undefined} />);

    await user.click(screen.getByRole("button", { name: "Side: All" }));
    await user.click(screen.getByRole("menuitem", { name: "No" }));
    await user.click(screen.getByTestId("outcomes-close-all"));
    await user.click(screen.getByTestId("outcomes-close-all-confirm"));

    // 真提交：只有 No 腿（30 份全可卖）进了 exchange.order，市价卖出。
    await waitFor(() => expect(mocks.order).toHaveBeenCalledTimes(1));
    expect(submittedOrder()).toMatchObject({
      a: buildOutcomeMarket(question, question.slots[0]!).assetIdFor("no"),
      b: false,
      s: "30",
    });
  });

  it("standalone outcome 持仓：Market 名可点跳 side slug、Size 带 side 且按 side 着色（SIGLA-1448）", () => {
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+71770",
          token: 71770,
          total: "2",
          hold: "0",
          entryNotional: "0.2",
        }),
      ],
      [standalone],
    );
    render(<Harness activeMarketKey={undefined} />);

    const marketLink = screen.getByRole("link", {
      name: "BTC touches 77,500 by Nov 1 at 8:00 AM",
    });
    expect(marketLink.getAttribute("href")).toBe(
      "/en-US/trade/btc-touches-77500-by-nov-1-at-800-am",
    );
    expect(marketLink.className).toContain("text-long");
    expect(screen.getByText("2 Yes").className).toContain("text-long");
  });

  it("question 的 fallback 腿产出 Fallback-Yes 行：不可点击、Size 真实、四个数值列留空（SIGLA-1450）", () => {
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+99990",
          token: 99990,
          total: "2",
          hold: "0.5",
          entryNotional: "1",
        }),
      ],
      [question],
    );
    render(<Harness activeMarketKey={undefined} />);

    // Market 列不带 side（镜像其余行 market/side 两列分工），纯文本、无 link、不可点击；
    // Size 列带 side 的字面文案。
    expect(screen.queryByRole("link", { name: "Fallback" })).toBeNull();
    expect(screen.getByText("Fallback")).toBeTruthy();
    expect(screen.getByText("2 Fallback-Yes")).toBeTruthy();
    expect(screen.getByText("1.5")).toBeTruthy(); // Available Size = total − hold，真实值
    expect(screen.getAllByText("--")).toHaveLength(4); // Position Value / Entry / Mark / PNL
  });

  it("可平行：Close 列每行有 Limit + Market + Convert 入口（SIGLA-1453/1454）", () => {
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+71770",
          token: 71770,
          total: "20",
          hold: "2",
          entryNotional: "8",
        }),
      ],
      [standalone],
    );
    render(<Harness activeMarketKey={undefined} />);

    expect(screen.getByTestId("outcome-position-limit-close-trigger")).toBeTruthy();
    expect(screen.getByTestId("outcome-position-market-close")).toBeTruthy();
    expect(screen.getByTestId("outcome-convert-trigger")).toBeTruthy();
  });

  it("Market 平仓不可提交时禁用并 hover 给出原因（低于最小下单额，SIGLA-1453 AC 遗留）", async () => {
    positions = projectOutcomePositions(
      [
        // 2 × orderMid 0.12 = 0.24 < 最小下单额
        new OutcomeBalance({
          coin: "+71770",
          token: 71770,
          total: "2",
          hold: "0",
          entryNotional: "0.2",
        }),
      ],
      [standalone],
    );
    render(<Harness activeMarketKey={undefined} />);

    const marketClose = screen.getByTestId("outcome-position-market-close") as HTMLButtonElement;
    expect(marketClose.disabled).toBe(true);
    await userEvent.hover(marketClose.parentElement!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Order value is below the minimum",
    );
  });

  it("fallback 行：Close 列无 Limit / Market / Convert（父票 story 29，SIGLA-1453/1454）", () => {
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+99990",
          token: 99990,
          total: "2",
          hold: "0.5",
          entryNotional: "1",
        }),
      ],
      [question],
    );
    render(<Harness activeMarketKey={undefined} />);

    expect(screen.queryByTestId("outcome-position-limit-close-trigger")).toBeNull();
    expect(screen.queryByTestId("outcome-position-market-close")).toBeNull();
    expect(screen.queryByTestId("outcome-convert-trigger")).toBeNull();
  });

  it("点击 Market → 确认框 → 取消不提交（SIGLA-1453）", async () => {
    const user = userEvent.setup();
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+71770",
          token: 71770,
          total: "20",
          hold: "2",
          entryNotional: "8",
        }),
      ],
      [standalone],
    );
    render(<Harness activeMarketKey={undefined} />);

    await user.click(screen.getByTestId("outcome-position-market-close"));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(mocks.order).not.toHaveBeenCalled();
  });

  it("点击 Market → 确认框 → 确认只提交该行单元素计划（SIGLA-1453）", async () => {
    const user = userEvent.setup();
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+71770",
          token: 71770,
          total: "20",
          hold: "2",
          entryNotional: "8",
        }),
      ],
      [standalone],
    );
    render(<Harness activeMarketKey={undefined} />);

    await user.click(screen.getByTestId("outcome-position-market-close"));
    expect(screen.getByTestId("outcome-close-market-dialog")).toBeTruthy();
    await user.click(screen.getByTestId("outcome-close-market-confirm"));

    // 只提交该行单元素计划：Yes 腿 availableSize 18 份市价卖出。
    await waitFor(() => expect(mocks.order).toHaveBeenCalledTimes(1));
    expect(submittedOrder()).toMatchObject({
      a: buildOutcomeMarket(standalone, standalone.slots[0]!).assetIdFor("yes"),
      b: false,
      s: "18",
    });
    // 内核回执原样交给呈现；受理即关确认框。
    await waitFor(() =>
      expect(mocks.present).toHaveBeenCalledWith(expect.objectContaining({ status: "accepted" })),
    );
    await waitFor(() => expect(screen.queryByTestId("outcome-close-market-dialog")).toBeNull());
  });

  it("缺省按 Position Value 降序排行；除 Close All 外每列头可排序（SIGLA-1451）", () => {
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+1230",
          token: 1230,
          total: "100",
          hold: "0",
          entryNotional: "10",
        }),
        new OutcomeBalance({
          coin: "+1231",
          token: 1231,
          total: "100",
          hold: "0",
          entryNotional: "10",
        }),
      ],
      [question],
    );
    render(<Harness activeMarketKey={undefined} />);

    // positionValue：Yes 0.62×100=62，No 0.38×100=38 → 降序 Yes 在前。
    expect(outcomeRowIds()).toEqual(["outcome-position-1230", "outcome-position-1231"]);
    expect(screen.getByTestId("sort-positionValue").closest("th")?.getAttribute("aria-sort")).toBe(
      "descending",
    );
    for (const column of OUTCOME_SORT_COLUMNS) {
      expect(screen.getByTestId(`sort-${column}`)).toBeTruthy();
    }
    expect(screen.getByTestId("outcomes-close-all").closest("th")?.getAttribute("aria-sort")).toBe(
      null,
    );
  });

  it("点列头排序两态循环；偏好由宿主持有，带着已持久化的 ordering 重新挂载不回落默认（SIGLA-1451 / SIGLA-1452）", () => {
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+1230",
          token: 1230,
          total: "100",
          hold: "0",
          entryNotional: "10",
        }),
        new OutcomeBalance({
          coin: "+1231",
          token: 1231,
          total: "100",
          hold: "0",
          entryNotional: "10",
        }),
      ],
      [question],
    );
    const first = render(<Harness activeMarketKey={undefined} />);

    // 换列（Position Value → Market）从升序起；Market 按名称排序，同名问题下两行名次不变，
    // 用 Position Value 本身的两态验证换向更直接：先点一次仍是同列，降 → 升。
    fireEvent.click(screen.getByTestId("sort-positionValue"));
    expect(screen.getByTestId("sort-positionValue").closest("th")?.getAttribute("aria-sort")).toBe(
      "ascending",
    );
    expect(outcomeRowIds()).toEqual(["outcome-position-1231", "outcome-position-1230"]);
    first.unmount();

    // 排序持久化不是本表自己的职责（已上提到宿主 account-activity 偏好，SIGLA-1452）：这里直接
    // 带着「假装已持久化」的 ordering 重新挂载，断言表只认传入的 preferences，不回落默认。
    render(
      <Harness
        activeMarketKey={undefined}
        initialPreferences={{
          side: "all",
          market: "all",
          ordering: { column: "positionValue", direction: "asc" },
        }}
      />,
    );
    expect(screen.getByTestId("sort-positionValue").closest("th")?.getAttribute("aria-sort")).toBe(
      "ascending",
    );
    expect(outcomeRowIds()).toEqual(["outcome-position-1231", "outcome-position-1230"]);
  });

  it("outcomeMeta 中已不存在的 outcome 余额（下架 / 已结算）不渲染行（SIGLA-1448 story 14）", () => {
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+9990",
          token: 9990,
          total: "2",
          hold: "0",
          entryNotional: "1",
        }),
      ],
      [question],
    );
    render(<Harness activeMarketKey={undefined} />);

    expect(positions).toEqual([]);
    expect(screen.getByText("No outcomes yet")).toBeTruthy();
  });

  it("无活跃市场语境（非 outcome 交易页 / Portfolio）时 Market 过滤器不提供 Active 选项（SIGLA-1452）", async () => {
    const user = userEvent.setup();
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+1230",
          token: 1230,
          total: "20",
          hold: "0",
          entryNotional: "8",
        }),
      ],
      [question],
    );
    render(<Harness activeMarketKey={undefined} />);

    await user.click(screen.getByRole("button", { name: "Market: All" }));
    expect(screen.queryByTestId("outcome-market-active")).toBeNull();
  });

  it("当前交易页正看着同一 outcome 时，Market 过滤器 Active 命中该 outcome 两侧（SIGLA-1452 story 22）", async () => {
    const user = userEvent.setup();
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+1230",
          token: 1230,
          total: "20",
          hold: "0",
          entryNotional: "8",
        }),
        new OutcomeBalance({
          coin: "+1231",
          token: 1231,
          total: "30",
          hold: "0",
          entryNotional: "18",
        }),
      ],
      [question],
    );
    const activeMarketKey = positions[0]?.marketKey;
    if (activeMarketKey === undefined) throw new Error("expected projected market key");
    render(<Harness activeMarketKey={activeMarketKey} />);

    await user.click(screen.getByRole("button", { name: "Market: All" }));
    await user.click(screen.getByTestId("outcome-market-active"));

    expect(outcomeRowIds()).toEqual(["outcome-position-1230", "outcome-position-1231"]);
  });

  it("当前交易页在看别的市场时，Market 过滤器 Active 把本表筛空（SIGLA-1452 story 22）", async () => {
    const user = userEvent.setup();
    positions = projectOutcomePositions(
      [
        new OutcomeBalance({
          coin: "+71770",
          token: 71770,
          total: "2",
          hold: "0",
          entryNotional: "0.2",
        }),
      ],
      [standalone],
    );
    render(<Harness activeMarketKey="market:question:4" />);

    await user.click(screen.getByRole("button", { name: "Market: All" }));
    await user.click(screen.getByTestId("outcome-market-active"));

    expect(screen.getByText("No outcomes yet")).toBeTruthy();
  });
});
