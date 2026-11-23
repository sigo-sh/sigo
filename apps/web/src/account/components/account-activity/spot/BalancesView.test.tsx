// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AccountAbstractionMode } from "@sigla/account";
import { createTradingWriteAction } from "@sigla/account/testing";
import type {
  LendingWriteBlocker,
  LendingWriteReceipt,
  SubmitLendingRepayInput,
} from "@sigla/lending";
import { LendingAccountState } from "@sigla/lending/testing";
import { ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS } from "@sigla/portfolio/testing";
import { SpotBalance, SpotMarket } from "@sigla/spot/testing";
import { BALANCE_MASK, setHideBalances } from "@sigla/trade-settings";

import { lendingReceipt } from "@/account/components/lending/lendingActions.fixture";
import { platformRuntime } from "@/boot/platformRuntime";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import { ForeignAccountScope } from "../../../balance-privacy/ForeignAccountScope";
import { BalancesView } from "./BalancesView";
import { tokenLookupFor } from "./balancesViewTokens.fixture";
import { render } from "./spotRuntimeScope.fixture";

// Repay 弹窗的回执呈现（toast + 授权 effect）不在本视图的断言范围：换成替身，免挂 AccountContext。
vi.mock(
  "@/account/components/account-activity/useOrderReceiptPresenter",
  async () =>
    (await import("@/account/components/lending/lendingActions.fixture")).receiptPresenterModule,
);

/** 宿主给的有效排序 = 表默认（USDC Value 降序）；点列头回调本文件不断言。 */
const DEFAULT_SORTING = {
  ordering: ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.balances,
  onOrderingChange: () => undefined,
};

const address = "0x0000000000000000000000000000000000000001" as const;
const PURR_TOKEN_ID = "0xc4bf3f870c0e9465323c0b6ed28096c2";
const HYPE_TOKEN_ID = "0x7317beb7cceed72ef0b346074cc8e7ab";
const originalNetwork = platformRuntime.network.getCurrentNetwork();

const hypeMarket = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: HYPE_TOKEN_ID,
  isCanonical: false,
  isStrict: false,
});

interface SpotDataOverrides {
  readonly hypeTotal?: string;
  readonly contracts?: Readonly<Partial<Record<string, string>>>;
  readonly balances?: ReadonlyArray<SpotBalance>;
  readonly getMarkPx?: (balance: SpotBalance) => string | null;
  readonly hasUsdcMarket?: (balance: SpotBalance) => boolean;
  readonly usdcMarket?: (balance: SpotBalance) => SpotMarket | undefined;
}

function createSpotData({
  hypeTotal = "2.66741599",
  contracts = {},
  balances,
  getMarkPx = (balance: SpotBalance) => (balance.coin === "USDC" ? "1" : "10"),
  hasUsdcMarket = () => false,
  usdcMarket,
}: SpotDataOverrides = {}) {
  const rows = balances ?? [
    new SpotBalance({
      coin: "HYPE",
      token: 150,
      total: hypeTotal,
      hold: "0.00000001",
      entryNtl: "0",
    }),
    new SpotBalance({
      coin: "PURR",
      token: 1,
      total: "3.9972",
      hold: "0.00001",
      entryNtl: "0",
    }),
    new SpotBalance({
      coin: "USDC",
      token: 0,
      total: "577.31113019",
      hold: "41.495647",
      entryNtl: "0",
    }),
  ];

  return {
    balances: rows,
    getMarkPx,
    tokens: tokenLookupFor(rows, {
      weiDecimals: (balance) => (balance.coin === "PURR" ? 5 : 8),
      contract: (balance) => contracts[balance.coin] ?? null,
      hasUsdcMarket,
      ...(usdcMarket === undefined ? {} : { usdcMarket }),
    }),
  };
}

function getRenderedCoins(): string[] {
  return screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0]?.textContent ?? "");
}

function createBalance(coin: string, token: number, total: string, entryNtl = "0"): SpotBalance {
  return new SpotBalance({ coin, token, total, hold: "0", entryNtl });
}

function createRepayData({
  accountMode = "unifiedAccount",
  debt = "2",
  isLoading = false,
  isError = false,
  refetchFails = false,
  guard = vi.fn(() => true),
  guardAllows = true,
  lastReceipt,
  refreshBlocked = false,
}: {
  readonly accountMode?: AccountAbstractionMode;
  readonly debt?: string;
  readonly isLoading?: boolean;
  readonly isError?: boolean;
  readonly refetchFails?: boolean;
  readonly lastReceipt?: LendingWriteReceipt;
  readonly refreshBlocked?: boolean;
  readonly guard?: () => boolean;
  /** 门放不放行（与 `guard` 的返回值保持一致，供动作折出 disabled）。 */
  readonly guardAllows?: boolean;
} = {}) {
  const refetch = vi.fn(() => {
    if (refetchFails) return Promise.resolve({ data: undefined, isError: true });
    return Promise.resolve({
      data: new LendingAccountState([
        {
          token: 0,
          supplyBasis: "0",
          supplyValue: "0",
          borrowBasis: debt,
          borrowValue: debt,
        },
      ]),
      isError: false,
    });
  });
  const submit = vi.fn((_input: SubmitLendingRepayInput) =>
    Promise.resolve(lendingReceipt("lending.repaid")),
  );
  const release = vi.fn();
  const retryRefresh = vi.fn(() => Promise.resolve(true));
  const accountState = {
    data: new LendingAccountState([
      {
        token: 0,
        supplyBasis: "0",
        supplyValue: "0",
        borrowBasis: debt,
        borrowValue: debt,
      },
    ]),
    isLoading,
    isFetching: false,
    isError,
    refetch,
  };
  const actions = Object.assign(
    ({ command }: { readonly command: SubmitLendingRepayInput | undefined }) =>
      createTradingWriteAction<LendingWriteReceipt, LendingWriteBlocker>({
        gateKind: guardAllows ? "Ready" : "NeedsEnableTrading",
        guard,
        captureReadiness: undefined,
        verdict:
          command !== undefined
            ? { canRun: true, run: () => submit(command) }
            : { canRun: false, reason: "invalidIntent", unavailable: true },
        isPending: false,
      }),
    {
      available: true,
      isPending: false,
      lastReceipt,
      refreshBlocked,
      retryRefresh,
      reset: vi.fn(),
      release,
    },
  );
  const entry = createTradingWriteAction<void, LendingWriteBlocker>({
    gateKind: guardAllows ? "Ready" : "NeedsEnableTrading",
    guard,
    captureReadiness: undefined,
    verdict: { canRun: true, run: async () => undefined },
    isPending: false,
  });
  return {
    data: { address, accountMode, accountState, actions, entry },
    refetch,
    submit,
    release,
    retryRefresh,
  };
}

afterEach(() => {
  cleanup();
  platformRuntime.network.switchNetwork(originalNetwork);
  Reflect.deleteProperty(document, "execCommand");
});

describe("BalancesView", () => {
  it.each(["asset", "totalBalance", "availableBalance", "usdcValue", "pnl", "contract"])(
    "%s 使用原始值支持升序与降序",
    (column) => {
      const low = createBalance("ALPHA", 1, "1", "0.5");
      const high = createBalance("ZULU", 2, "2", "1");
      const spotData = createSpotData({
        balances: [high, low],
        getMarkPx: (balance: SpotBalance) => (balance.coin === "ALPHA" ? "1" : "2"),
        contracts: { ALPHA: "0x1", ZULU: "0x2" },
      });
      const ascending = render(
        <BalancesView
          hideSmall={false}
          address={address}
          spotData={spotData}
          ordering={{ column, direction: "asc" }}
          onOrderingChange={vi.fn()}
        />,
      );
      expect(getRenderedCoins()).toEqual(["ALPHA", "ZULU"]);
      ascending.unmount();

      render(
        <BalancesView
          hideSmall={false}
          address={address}
          spotData={spotData}
          ordering={{ column, direction: "desc" }}
          onOrderingChange={vi.fn()}
        />,
      );
      expect(getRenderedCoins()).toEqual(["ZULU", "ALPHA"]);
    },
  );

  it("默认按 USDC Value 数值降序渲染余额，且表头把它亮成当前排序列", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
      />,
    );

    expect(getRenderedCoins()).toEqual(["USDC", "PURR", "HYPE"]);
    expect(screen.getByRole("columnheader", { name: "USDC Value" }).getAttribute("aria-sort")).toBe(
      "descending",
    );
  });

  it("无法估值的余额排在已估值余额后并保持相对顺序", () => {
    const spotData = createSpotData({
      balances: [
        createBalance("UNKNOWN_A", 2, "10"),
        createBalance("HYPE", 150, "2"),
        createBalance("UNKNOWN_B", 3, "20"),
        createBalance("USDC", 0, "100"),
      ],
      getMarkPx: (balance: SpotBalance) => (balance.coin === "HYPE" ? "10" : null),
    });

    render(
      <BalancesView {...DEFAULT_SORTING} hideSmall={false} address={address} spotData={spotData} />,
    );

    expect(getRenderedCoins()).toEqual(["USDC", "HYPE", "UNKNOWN_A", "UNKNOWN_B"]);
  });

  it("相同 USDC Value 的余额保持输入相对顺序", () => {
    const spotData = createSpotData({
      balances: [
        createBalance("PURR", 1, "2"),
        createBalance("HYPE", 150, "2"),
        createBalance("USDC", 0, "100"),
      ],
    });

    render(
      <BalancesView {...DEFAULT_SORTING} hideSmall={false} address={address} spotData={spotData} />,
    );

    expect(getRenderedCoins()).toEqual(["USDC", "PURR", "HYPE"]);
  });

  it("Hide Small Balances 过滤后保持剩余余额降序", () => {
    const spotData = createSpotData({
      balances: [
        createBalance("HYPE", 150, "2"),
        createBalance("DUST", 2, "0.05"),
        createBalance("PURR", 1, "4"),
        createBalance("USDC", 0, "100"),
      ],
    });

    render(<BalancesView {...DEFAULT_SORTING} hideSmall address={address} spotData={spotData} />);

    expect(getRenderedCoins()).toEqual(["USDC", "PURR", "HYPE"]);
  });

  it("使用父组件传入的余额数据渲染数量和单位", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
      />,
    );

    expect(screen.getByText("2.66741599 HYPE")).toBeTruthy();
    expect(screen.getByText("2.66741598 HYPE")).toBeTruthy();
    expect(screen.getByText("3.99720 PURR")).toBeTruthy();
    expect(screen.getByText("3.99719 PURR")).toBeTruthy();
    expect(screen.getByText("577.31113019 USDC")).toBeTruthy();
    expect(screen.getByText("535.81548319 USDC")).toBeTruthy();
  });

  // SIGLA-1021：testnet TZERO 余额行按官方显示 `USDT`（资产名、数量单位、Asset 排序），L1 名不上屏。
  it("资产名与数量单位用 Spot Token Display Name，不渲染 L1 名", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData({
          balances: [
            new SpotBalance({
              coin: "TZERO",
              token: 1204,
              displayName: "USDT",
              total: "5",
              hold: "1",
              entryNtl: "5",
            }),
          ],
        })}
      />,
    );

    expect(getRenderedCoins()).toEqual(["USDT"]);
    expect(screen.getByText("5.00000000 USDT")).toBeTruthy();
    expect(screen.queryByText(/TZERO/)).toBeNull();
  });

  // SIGLA-703：SIGLA-203 R2 记录的「Sigla 把 available 口径同时当 Total/Value，少展示约 25.55 USDC」
  // 是**读源**造成的（当时读 HTTP `webData2`，它是陈旧缓存且 `hold` 恒 0），公式一直取毛余额。
  // 本例锁的是**展示口径**（Total/Value 取毛、Available 取 total−hold），不是读源——读源由 SIGLA-702 的
  // feed 测试锁。fixture 的 total/hold 由 R2 官方三格反推（634.53736719 − 608.94411219 = 25.593255）。
  it("Total 与 USDC Value 用毛余额，hold 非零时不回落到 available", () => {
    const spotData = createSpotData({
      balances: [
        new SpotBalance({
          coin: "USDC",
          token: 0,
          total: "634.53736719",
          hold: "25.593255",
          entryNtl: "0",
        }),
      ],
    });

    render(
      <BalancesView {...DEFAULT_SORTING} hideSmall={false} address={address} spotData={spotData} />,
    );

    expect(screen.getByText("634.53736719 USDC")).toBeTruthy();
    expect(screen.getByText("608.94411219 USDC")).toBeTruthy();
    expect(screen.getByText("$634.53")).toBeTruthy();
  });

  it("PNL 金额按 half-up 两位且负号在货币符号前，ROE 按 half-up 一位", () => {
    const spotData = createSpotData({
      balances: [
        createBalance("HYPE", 150, "6.736", "181.915"),
        createBalance("PURR", 1, "0.9995", "10"),
      ],
      getMarkPx: () => "10",
    });

    render(
      <BalancesView {...DEFAULT_SORTING} hideSmall={false} address={address} spotData={spotData} />,
    );

    expect(screen.getByText("-$114.56 (-63.0%)")).toBeTruthy();
    expect(screen.getByText("-$0.01 (-0.1%)")).toBeTruthy();
  });

  it("正 PNL 的 ROE% 带 `+`，与 Positions 表同口径（SIGLA-1288）", () => {
    const spotData = createSpotData({
      balances: [createBalance("HYPE", 150, "20", "100")],
      getMarkPx: () => "10",
    });

    render(
      <BalancesView {...DEFAULT_SORTING} hideSmall={false} address={address} spotData={spotData} />,
    );

    expect(screen.getByText("+$100.00 (+100.0%)")).toBeTruthy();
  });

  it("有效 spot PNL 提供可访问分享入口并冻结该行卡面", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const spotData = createSpotData({
      balances: [
        createBalance("HYPE", 150, "2.767416", "188.74221216"),
        createBalance("USDC", 0, "100"),
      ],
      getMarkPx: (target: SpotBalance) => (target.coin === "HYPE" ? "26.7" : "1"),
      hasUsdcMarket: (target: SpotBalance) => target.coin === "HYPE",
      usdcMarket: (target: SpotBalance) => (target.coin === "HYPE" ? hypeMarket : undefined),
    });

    const rendered = render(
      <QueryClientProvider client={queryClient}>
        <BalancesView
          {...DEFAULT_SORTING}
          hideSmall={false}
          address={address}
          spotData={spotData}
        />
      </QueryClientProvider>,
    );

    const share = screen.getByRole("button", { name: "HYPE/USDC: Share spot performance" });
    expect(share.getAttribute("type")).toBe("button");
    expect(within(screen.getByRole("row", { name: /^USDC / })).queryByRole("button")).toBeNull();
    fireEvent.click(share);

    const dialog = screen.getByTestId("position-share-dialog");
    expect(within(dialog).getByText("Share Spot Performance")).toBeTruthy();
    expect(within(dialog).getByText("HYPE/USDC")).toBeTruthy();
    expect(within(dialog).getByText("SPOT")).toBeTruthy();
    expect(within(dialog).getByText("-60.9%")).toBeTruthy();
    expect(within(dialog).getByText("68.202")).toBeTruthy();
    expect(within(dialog).getByText("26.700")).toBeTruthy();
    rendered.rerender(
      <QueryClientProvider client={queryClient}>
        <BalancesView
          {...DEFAULT_SORTING}
          hideSmall={false}
          address={address}
          spotData={{ ...spotData, getMarkPx: () => "50" }}
        />
      </QueryClientProvider>,
    );
    expect(within(dialog).getByText("26.700")).toBeTruthy();
    expect(within(dialog).queryByText("50.000")).toBeNull();
  });

  it("表头使用官方的 PNL 大写，首列按官方叫 Asset", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
      />,
    );

    expect(screen.getByRole("columnheader", { name: "PNL (ROE %)" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Asset" })).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Coin" })).toBeNull();
  });

  it("列序对齐官方：… | PNL (ROE %) | Send | Transfer | Repay | Contract", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
      />,
    );

    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Asset",
      "Total Balance",
      "Available Balance",
      "USDC Value",
      "PNL (ROE %)",
      "Send",
      "Transfer",
      "Repay",
      "Contract",
    ]);
  });

  it("隐藏小额后无余额时，空态文案带出过滤门槛", () => {
    const spotData = createSpotData({ balances: [createBalance("DUST", 2, "0.05")] });

    render(<BalancesView {...DEFAULT_SORTING} hideSmall address={address} spotData={spotData} />);

    expect(screen.getByTestId("balances-empty").textContent).toBe("No balances above $1");
  });

  it("USDC 的 PNL 单元格留空，非 USDC 行情缺失仍显示缺失态", () => {
    const spotData = createSpotData({
      balances: [createBalance("USDC", 0, "100"), createBalance("UNKNOWN", 2, "10", "25")],
      getMarkPx: () => null,
    });

    render(
      <BalancesView {...DEFAULT_SORTING} hideSmall={false} address={address} spotData={spotData} />,
    );

    const usdcPnlCell = within(screen.getByRole("row", { name: /^USDC / })).getAllByRole("cell")[4];
    const unknownPnlCell = within(screen.getByRole("row", { name: /^UNKNOWN / })).getAllByRole(
      "cell",
    )[4];
    expect(usdcPnlCell?.textContent).toBe("");
    expect(unknownPnlCell?.textContent).toBe("--");
  });

  it("保留 Hide Small Balances 的表格过滤", () => {
    const spotData = createSpotData({ hypeTotal: "0.05" });

    render(<BalancesView {...DEFAULT_SORTING} hideSmall address={address} spotData={spotData} />);

    expect(screen.queryByText("0.050000 HYPE")).toBeNull();
    expect(screen.getByText("577.31113019 USDC")).toBeTruthy();
  });

  it("Contract 用缩写展示，并链接到当前网络的 HL token explorer", () => {
    platformRuntime.network.switchNetwork("testnet");
    const spotData = createSpotData({
      contracts: { HYPE: HYPE_TOKEN_ID, PURR: PURR_TOKEN_ID },
    });

    render(
      <BalancesView {...DEFAULT_SORTING} hideSmall={false} address={address} spotData={spotData} />,
    );

    expect(screen.getByText("0xc4bf...96c2").getAttribute("title")).toBe(PURR_TOKEN_ID);
    expect(screen.getByText("0x7317...e7ab").getAttribute("title")).toBe(HYPE_TOKEN_ID);
    const purrRow = screen.getByRole("row", { name: /^PURR / });
    const link = within(purrRow).getByRole("link", { name: "View on explorer" });
    expect(link.getAttribute("href")).toBe(
      `https://app.hyperliquid-testnet.xyz/explorer/token/${PURR_TOKEN_ID}`,
    );
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("Contract 复制按钮复制完整 tokenId", () => {
    let copiedText: string | null = null;
    Object.defineProperty(document, "execCommand", {
      configurable: true,
      value: () => {
        copiedText = document.getSelection()?.toString() ?? null;
        return true;
      },
    });
    const spotData = createSpotData({ contracts: { PURR: PURR_TOKEN_ID } });

    render(
      <BalancesView {...DEFAULT_SORTING} hideSmall={false} address={address} spotData={spotData} />,
    );
    const purrRow = screen.getByRole("row", { name: /^PURR / });
    fireEvent.click(within(purrRow).getByRole("button", { name: "Copy contract" }));

    expect(copiedText).toBe(PURR_TOKEN_ID);
  });

  it("USDC 是 native：即使元数据带 tokenId，Contract 也留空（对齐官方）", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData({ contracts: { USDC: "0x6d1e7cde53ba9467b783cb7c530ce054" } })}
      />,
    );

    const usdcRow = screen.getByRole("row", { name: /^USDC / });
    expect(within(usdcRow).getAllByRole("cell")[8]?.textContent).toBe("");
    expect(within(usdcRow).queryByRole("button", { name: "Copy contract" })).toBeNull();
  });

  it("Contract 缺失时不渲染 explorer 和复制操作", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
      />,
    );

    const usdcRow = screen.getByRole("row", { name: /^USDC / });
    expect(within(usdcRow).getAllByRole("cell")[8]?.textContent).toBe("");
    expect(within(usdcRow).queryByRole("link", { name: "View on explorer" })).toBeNull();
    expect(within(usdcRow).queryByRole("button", { name: "Copy contract" })).toBeNull();
  });

  it.each<AccountAbstractionMode>(["disabled", "unifiedAccount", "portfolioMargin"])(
    "%s 始终渲染 Repay 列且正债务行可偿还（PM 打开卖币还款弹窗，SIGLA-1003）",
    (accountMode) => {
      const repay = createRepayData({ accountMode });
      render(
        <BalancesView
          {...DEFAULT_SORTING}
          hideSmall={false}
          address={address}
          spotData={createSpotData()}
          repayData={repay.data}
        />,
      );

      expect(screen.getByRole("columnheader", { name: "Repay" })).toBeTruthy();
      const usdcRow = screen.getByRole("row", { name: /^USDC / });
      expect(within(usdcRow).getByRole("button", { name: "Repay USDC" })).toBeTruthy();
    },
  );

  it.each([
    { debt: "0", isLoading: false, label: "zero" },
    { debt: "2", isLoading: true, label: "loading" },
  ])("$label 借款态不暴露 Repay 操作", ({ debt, isLoading }) => {
    const repay = createRepayData({ debt, isLoading });
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
        repayData={repay.data}
      />,
    );

    expect(screen.queryByRole("button", { name: "Repay USDC" })).toBeNull();
  });

  it("借款读取失败显式展示 Retry 且不暴露 Repay 操作", () => {
    const repay = createRepayData({ isError: true });
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
        repayData={repay.data}
      />,
    );

    expect(screen.queryByRole("button", { name: "Repay USDC" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(repay.refetch).toHaveBeenCalledOnce();
  });

  it("未通过 Trading gate 时只触发既有门控，不打开或保存 Repay 意图", () => {
    const guard = vi.fn(() => false);
    const repay = createRepayData({ guard });
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
        repayData={repay.data}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Repay USDC" }));
    expect(guard).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("repay-dialog")).toBeNull();
    expect(repay.submit).not.toHaveBeenCalled();
  });

  it("通过 Trading gate 后刷新最新债务并按 token index 打开真实 Repay surface", async () => {
    const repay = createRepayData();
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
        repayData={repay.data}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Repay USDC" }));
    await waitFor(() => expect(repay.release).toHaveBeenCalledOnce());
    expect(repay.refetch).toHaveBeenCalledOnce();
    expect(screen.getByTestId("repay-dialog")).toBeTruthy();
    // 与 Earn 同一 Repay 弹窗：信息行 Total Borrowed 按 weiDecimals 补齐。
    expect(screen.getByTestId("repay-total-borrowed").textContent).toBe("2.00000000 USDC");
  });

  it("偿还成功清零债务后展示已确认的 0，而不是读不到需重试", async () => {
    const eligible = createRepayData();
    const rendered = render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
        repayData={eligible.data}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Repay USDC" }));
    await waitFor(() => expect(screen.getByTestId("repay-dialog")).toBeTruthy());

    const cleared = createRepayData({ debt: "0", lastReceipt: lendingReceipt("lending.repaid") });
    rendered.rerender(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
        repayData={cleared.data}
      />,
    );

    expect(screen.getByTestId("repay-total-borrowed").textContent).toBe("0.00000000 USDC");
    expect(screen.getByTestId("repay-confirm").hasAttribute("disabled")).toBe(true);
  });

  it("打开前的权威债务刷新失败时不进入 Repay surface", async () => {
    const repay = createRepayData({ refetchFails: true });
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
        repayData={repay.data}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Repay USDC" }));
    await waitFor(() => expect(repay.refetch).toHaveBeenCalledOnce());
    expect(repay.release).not.toHaveBeenCalled();
    expect(screen.queryByTestId("repay-dialog")).toBeNull();
  });

  it("还款受理但写后回读失败：Repay 入口收起，Retry 走 retryRefresh（不是普通 refetch）", async () => {
    const repay = createRepayData({
      lastReceipt: lendingReceipt("lending.refreshFailed"),
      refreshBlocked: true,
    });
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={createSpotData()}
        repayData={repay.data}
      />,
    );

    expect(screen.queryByRole("button", { name: "Repay USDC" })).toBeNull();
    fireEvent.click(
      within(screen.getByTestId("repay-state-error")).getByRole("button", { name: "Retry" }),
    );
    await waitFor(() => expect(repay.retryRefresh).toHaveBeenCalledOnce());
    expect(repay.refetch).not.toHaveBeenCalled();
  });
});

describe("BalancesView Hide Balances（ADR-0137 / SIGLA-1036）", () => {
  afterEach(() => {
    cleanup();
    act(() => setHideBalances(false));
  });

  const spotData = () =>
    createSpotData({
      balances: [createBalance("HYPE", 150, "6.736", "181.915")],
      getMarkPx: () => "10",
    });
  const perpUsdcBalance = {
    total: new BigNumber("100.5"),
    available: new BigNumber("80.25"),
  };
  const moneyCells = (row: HTMLElement): string[] =>
    within(row)
      .getAllByRole("cell")
      .slice(1, 5)
      .map((cell) => cell.textContent ?? "");

  it("开：Total / Available / USDC Value / PNL (ROE %) 全打码，PNL 去涨跌色、不给分享入口；Asset 照出", () => {
    act(() => setHideBalances(true));
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={spotData()}
      />,
    );
    const row = screen.getAllByRole("row")[1]!;
    expect(within(row).getAllByRole("cell")[0]!.textContent).toBe("HYPE");
    expect(moneyCells(row)).toEqual([BALANCE_MASK, BALANCE_MASK, BALANCE_MASK, BALANCE_MASK]);
    expect(row.innerHTML).not.toMatch(/text-(long|short)/);
    expect(screen.queryByTestId("spot-share")).toBeNull();
  });

  it("关：金额原样", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={spotData()}
      />,
    );
    expect(screen.queryByText(BALANCE_MASK)).toBeNull();
    expect(screen.getByText("-$114.56 (-63.0%)")).toBeTruthy();
  });

  it("USDC (Perps) 行同样打码；ForeignAccountScope（vault 只读视角）内不遮", () => {
    act(() => setHideBalances(true));
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        readOnly
        hideSmall={false}
        address={address}
        perpUsdcBalance={perpUsdcBalance}
        spotData={createSpotData({ balances: [] })}
      />,
    );
    expect(moneyCells(screen.getAllByRole("row")[1]!).slice(0, 3)).toEqual([
      BALANCE_MASK,
      BALANCE_MASK,
      BALANCE_MASK,
    ]);
    cleanup();

    render(
      <ForeignAccountScope>
        <BalancesView
          {...DEFAULT_SORTING}
          readOnly
          hideSmall={false}
          address={address}
          perpUsdcBalance={perpUsdcBalance}
          spotData={createSpotData({ balances: [] })}
        />
      </ForeignAccountScope>,
    );
    expect(screen.queryByText(BALANCE_MASK)).toBeNull();
  });
});

describe("BalancesView USDC 钉首 / Available 说明 / 排序", () => {
  const mixed = () =>
    createSpotData({
      balances: [
        createBalance("ALPHA", 2, "5"),
        createBalance("USDC", 0, "1"),
        createBalance("ZULU", 3, "9"),
      ],
      getMarkPx: (balance: SpotBalance) => (balance.coin === "USDC" ? "1" : "10"),
    });
  const perpUsdcBalance = { total: new BigNumber("7"), available: new BigNumber("3") };

  it.each([
    ["totalBalance", "asc"],
    ["totalBalance", "desc"],
    ["asset", "asc"],
  ] as const)("%s %s 排序下 USDC 恒在首行，其余照常排序", (column, direction) => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={mixed()}
        ordering={{ column, direction }}
      />,
    );

    const coins = getRenderedCoins();
    expect(coins[0]).toBe("USDC");
    const expectedRest =
      column === "totalBalance" && direction === "desc" ? ["ZULU", "ALPHA"] : ["ALPHA", "ZULU"];
    expect(coins.slice(1)).toEqual(expectedRest);
  });

  it("USDC (Perps) 在 spot USDC 之前，两者都在其余行之前", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={mixed()}
        perpUsdcBalance={perpUsdcBalance}
        ordering={{ column: "totalBalance", direction: "asc" }}
      />,
    );

    expect(getRenderedCoins()).toEqual(["USDC (Perps)", "USDC", "ALPHA", "ZULU"]);
  });

  it("spot USDC 行 Available 悬停出官方说明，隐私模式下值被遮", async () => {
    const view = render(
      <BalancesView {...DEFAULT_SORTING} hideSmall={false} address={address} spotData={mixed()} />,
    );
    const trigger = screen.getAllByText("1.00000000 USDC")[1]!;
    fireEvent.pointerMove(trigger);
    fireEvent.pointerEnter(trigger);
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain(
      "1.00000000 USDC is available to withdraw or transfer. Some perps may have a larger available to trade amount, which can be seen in the order form for that asset.",
    );
    view.unmount();

    act(() => setHideBalances(true));
    try {
      render(
        <BalancesView
          {...DEFAULT_SORTING}
          hideSmall={false}
          address={address}
          spotData={mixed()}
        />,
      );
      const row = screen.getByRole("row", { name: /^USDC / });
      const masked = within(row).getAllByText(BALANCE_MASK)[1]!;
      fireEvent.pointerMove(masked);
      fireEvent.pointerEnter(masked);
      const maskedTip = await screen.findByRole("tooltip");
      expect(maskedTip.textContent).not.toContain("1.00000000");
    } finally {
      act(() => setHideBalances(false));
    }
  });

  it("非 USDC 行与 USDC (Perps) 行 Available 不挂说明", () => {
    render(
      <BalancesView
        {...DEFAULT_SORTING}
        hideSmall={false}
        address={address}
        spotData={mixed()}
        perpUsdcBalance={perpUsdcBalance}
      />,
    );

    const alphaRow = screen.getByRole("row", { name: /^ALPHA / });
    expect(
      within(alphaRow).getAllByText("5.00000000 ALPHA")[1]!.closest("[data-state]"),
    ).toBeNull();
  });
});
