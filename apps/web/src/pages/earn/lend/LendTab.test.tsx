import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, vi } from "vitest";

import {
  TradingWriteIntentAdapterProvider,
  type AccountAbstractionMode,
  type TradingGateKind,
} from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { lendingRuntimeSlot } from "@sigla/lending";
import {
  createTestLendingRuntime,
  LendingAccountState,
  LendingReserve,
} from "@sigla/lending/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot, type SpotMarketFields, type SpotTokenMetadata } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { platformRuntime } from "@/boot/platformRuntime";
import { act, cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { LendTab } from "./LendTab";

/**
 * 账户读口数据源（真 `@sigla/account` hook 经 `TestAccountProvider` 读它们，不再替换 hook）：
 * - `masterAddress` → 会话 master（`undefined` = 未连接）；
 * - `accountMode` → HL `userAbstraction` 读替身（`data: undefined` = 读永不落地，模式未知）；
 * - `tradingWriteIntent` → 真 `TradingWriteIntentAdapterProvider` 的门态与 guard。
 */
const mocks = vi.hoisted(() => ({
  masterAddress: vi.fn(),
  accountMode: vi.fn(),
  tradingWriteIntent: vi.fn(),
  dialogSession: vi.fn(),
  withdrawDialogSession: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ locale: "en-US" }),
  Link: ({
    params,
    children,
  }: {
    readonly params: { readonly locale: string; readonly _splat: string };
    readonly children: ReactNode;
  }) => <a href={`/${params.locale}/trade/${params._splat}`}>{children}</a>,
}));
vi.mock("./dialogs/EarnSupplyDialogSession", () => ({
  EarnSupplyDialogSession: (props: {
    readonly selection: { readonly selectedToken: number };
    readonly capability: { readonly refreshSpotBalances: () => Promise<void> };
    readonly callbacks: { readonly onSuccess: () => void };
  }) => {
    mocks.dialogSession(props);
    return <div data-testid="supply-dialog-session" data-token={props.selection.selectedToken} />;
  },
}));
vi.mock("./dialogs/EarnBorrowDialogSession", () => ({
  EarnBorrowDialogSession: (props: { readonly selection: { readonly selectedToken: number } }) => (
    <div data-testid="borrow-dialog-session" data-token={props.selection.selectedToken} />
  ),
}));
vi.mock("./dialogs/EarnRepayDialogSession", () => ({
  EarnRepayDialogSession: (props: { readonly selection: { readonly selectedToken: number } }) => (
    <div data-testid="repay-dialog-session" data-token={props.selection.selectedToken} />
  ),
}));
vi.mock("@/account", () => ({
  PortfolioMarginRepayDialog: (props: { readonly debtToken: number }) => (
    <div data-testid="pm-repay-dialog" data-token={props.debtToken} />
  ),
  useMaskBalances: () => false,
}));
vi.mock("./dialogs/EarnWithdrawDialogSession", () => ({
  EarnWithdrawDialogSession: (props: {
    readonly selection: { readonly selectedToken: number };
    readonly callbacks: { readonly onSuccess: () => void };
  }) => {
    mocks.withdrawDialogSession(props);
    return <div data-testid="withdraw-dialog-session" data-token={props.selection.selectedToken} />;
  },
}));

const reserve = new LendingReserve({
  token: 0,
  supplyYearlyRate: "0.001",
  borrowYearlyRate: "0.05",
  oraclePx: "1",
  ltv: "0",
  totalSupplied: "1000",
  totalBorrowed: "100",
});
const collateralReserve = new LendingReserve({
  token: 1,
  supplyYearlyRate: "0",
  borrowYearlyRate: "0",
  oraclePx: "2",
  ltv: "0.5",
  totalSupplied: "2",
  totalBorrowed: "0",
});
/** HYPE/USDC 现货：Earn 行跳转经 spot 读模型在 markets 里求规范定位串。 */
const HYPE_USDC: SpotMarketFields = {
  name: "HYPE",
  tokenIdx: 1,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x0d01dc56dcaaca66ad901c959b4011ec",
  isCanonical: false,
  isStrict: true,
};

function spotToken(index: number, name: string, szDecimals: number, weiDecimals: number) {
  return {
    index,
    name,
    displayName: name,
    tokenId: `0x${String(index).padStart(32, "0")}`,
    szDecimals,
    weiDecimals,
    evmContract: null,
    isHyperEvmNative: false,
  } satisfies SpotTokenMetadata;
}

const USDC_TOKEN = spotToken(0, "USDC", 8, 8);
const twoTokenSpotTokens = [USDC_TOKEN, spotToken(1, "HYPE", 2, 5)];

/** spot 读口数据源：真 spot hook 经 fake spot runtime 读它（不再替换 hook）。 */
const spot = {
  tokens: [USDC_TOKEN] as ReadonlyArray<SpotTokenMetadata>,
};

function query<T>(
  data: T | undefined,
  options?: { readonly isError?: boolean; readonly isLoading?: boolean },
) {
  return {
    data,
    isError: options?.isError ?? false,
    isLoading: options?.isLoading ?? false,
    refetch: vi.fn(),
  };
}

function supplyTable() {
  return within(screen.getByRole("region", { name: "Supply" }));
}

function borrowTable() {
  return within(screen.getByRole("region", { name: "Borrow" }));
}

/**
 * Lending 读口数据源：真 `useLendingReserves` / `useLendingAccountState` 经假 Lending runtime 读它们
 * （不再替换 hook）。改了数据源后 `refreshLending()` 让同 key 查询回读。
 */
const lending = {
  reserves: (): Promise<ReadonlyArray<LendingReserve>> => Promise.resolve([reserve]),
  account: (_address: Address): Promise<LendingAccountState> =>
    Promise.resolve(new LendingAccountState([])),
};
let queryClient: QueryClient;

function setReserves(reserves: ReadonlyArray<LendingReserve>) {
  lending.reserves = () => Promise.resolve(reserves);
}

function setAccount(state: LendingAccountState) {
  lending.account = () => Promise.resolve(state);
}

/** 让 React Query 的读回与通知落地（通知经 setTimeout 批量派发）。 */
/** 等 lending 读 + fake spot runtime 的元数据 / 余额读与合帧落地（后者跨若干宏任务）。 */
async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));
  }
}

async function refreshLending() {
  await act(() => queryClient.invalidateQueries());
  await settle();
}

function page() {
  const runtime = createTestLendingRuntime({
    reserves: () => lending.reserves(),
    accountState: (address) => lending.account(address),
  });
  const spotRuntime = createTestSpotRuntime({
    markets: [HYPE_USDC],
    tokens: spot.tokens,
    balances: [
      { coin: "USDC", token: 0, total: "5", hold: "0", entryNtl: "0" },
      { coin: "HYPE", token: 1, total: "3", hold: "0", entryNtl: "0" },
    ],
  });
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(lendingRuntimeSlot, runtime),
          bindRuntime(platformRuntimeSlot, platformRuntime),
          bindRuntime(spotRuntimeSlot, spotRuntime),
        ]}
      >
        <TestAccountProvider
          account={mocks.masterAddress() ?? null}
          platform={platformRuntime}
          accountMode={{
            info: {
              userAbstraction: () => {
                const mode = (mocks.accountMode() as ReturnType<typeof query>).data;
                return mode === undefined
                  ? new Promise<AccountAbstractionMode>(() => undefined)
                  : Promise.resolve(mode as AccountAbstractionMode);
              },
            },
          }}
        >
          <TradingWriteIntentAdapterProvider
            {...(mocks.tradingWriteIntent() as {
              readonly gateKind: TradingGateKind;
              readonly guard: () => boolean;
            })}
            requestEnableTrading={vi.fn()}
            connect={vi.fn()}
          >
            <TooltipProvider>
              <LendTab />
            </TooltipProvider>
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

async function renderPage() {
  const view = render(page());
  await settle();
  return {
    ...view,
    rerender: async () => {
      view.rerender(page());
      await settle();
    },
  };
}

const originalNetwork = platformRuntime.network.getCurrentNetwork();

describe("LendTab", () => {
  beforeEach(() => {
    platformRuntime.network.switchNetwork("testnet");
    mocks.dialogSession.mockClear();
    mocks.withdrawDialogSession.mockClear();
    mocks.masterAddress.mockReturnValue("0x1111111111111111111111111111111111111111");
    mocks.accountMode.mockReturnValue(query("default"));
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    setReserves([reserve]);
    setAccount(
      new LendingAccountState([
        {
          token: 0,
          supplyBasis: "10",
          supplyValue: "10.00570775",
          borrowBasis: "0",
          borrowValue: "0",
        },
      ]),
    );
    spot.tokens = [USDC_TOKEN];
    mocks.tradingWriteIntent.mockReturnValue({
      gateKind: "Ready",
      guard: vi.fn(() => true),
    });
  });

  afterEach(() => {
    cleanup();
    platformRuntime.network.switchNetwork(originalNetwork);
  });

  it("展示页头说明、账户汇总、九列 Supply 表与八列 Borrow 表", async () => {
    await renderPage();
    expect(
      screen
        .getAllByTestId("earn-summary-item")
        .map((item) => within(item).getByTestId("earn-summary-label").textContent),
    ).toEqual(["Your Health Factor", "Your Total Supplied", "Your Total Borrowed"]);
    expect(screen.getByTestId("earn-summary-total-supplied-desktop").textContent).toBe("$10.01");
    expect(screen.getByTestId("earn-page-explanation").textContent).toContain(
      "Supply quote assets like USDC or USDT to earn interest",
    );
    expect(supplyTable().getAllByRole("columnheader")).toHaveLength(9);
    expect(
      borrowTable()
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual([
      "Asset",
      "LTV",
      "APY",
      "Oracle Price",
      "Your Borrowed",
      "Your Interest Owed",
      "Total Borrowed",
      "Action",
    ]);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Supply and Borrow",
      "Interest",
      "Earn Action History",
    ]);
  });

  it("显示 non-null health factor，但不添加自造风险颜色", async () => {
    setAccount(
      new LendingAccountState(
        [{ token: 0, supplyBasis: "0", supplyValue: "0", borrowBasis: "1", borrowValue: "1" }],
        "1.23456",
      ),
    );
    await renderPage();
    const healthFactor = screen.getByTestId("earn-summary-health-factor");
    expect(healthFactor.textContent).toBe("123.46%");
    expect(healthFactor.className).not.toMatch(/text-(?:long|short)/);
  });

  it("Health Factor 标签提供协议口径说明", async () => {
    await renderPage();
    await userEvent.hover(screen.getByRole("button", { name: "Your Health Factor" }));
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Account Value weighted by LTV / Borrowed Amount. If this number is below 100%, the account cannot borrow more.",
    );
  });

  it("无 read identity 时公共表仍显示，用户列保持占位", async () => {
    mocks.masterAddress.mockReturnValue(undefined);
    mocks.accountMode.mockReturnValue(query(undefined));
    await renderPage();
    expect(supplyTable().getByRole("row", { name: /USDC/ }).textContent).toContain("--");
    expect(screen.getByTestId("earn-summary-total-supplied-desktop").textContent).toBe("--");
  });

  it("reserve 失败显示可重试错误态", async () => {
    const reserves = vi.fn(() => Promise.reject(new Error("reserves unavailable")));
    lending.reserves = reserves;
    await renderPage();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    // 首读 + Retry 回读各一次。
    expect(reserves).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert").textContent).toContain("Supply assets are unavailable");
  });

  it("user-state 失败保留公共表并独立重试，不显示上一账户值", async () => {
    const account = vi.fn(() => Promise.reject(new Error("user state unavailable")));
    lending.account = account;
    await renderPage();
    expect(supplyTable().getByRole("row", { name: /USDC/ }).textContent).toContain("--");
    await userEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));
    // 首读 + Retry 回读各一次。
    expect(account).toHaveBeenCalledTimes(2);
  });

  it("address switch 过渡立即清除上一账户金额", async () => {
    const view = await renderPage();
    expect(supplyTable().getByRole("row", { name: /USDC/ }).textContent).toContain("10.00 USDC");

    mocks.masterAddress.mockReturnValue("0x2222222222222222222222222222222222222222");
    // 新身份的账户读还在途（永不落地）。
    lending.account = () => new Promise<LendingAccountState>(() => undefined);
    await view.rerender();

    expect(supplyTable().getByRole("row", { name: /USDC/ }).textContent).not.toContain(
      "10.00 USDC",
    );
    expect(supplyTable().getByRole("row", { name: /USDC/ }).textContent).toContain("--");
  });

  it("非 PM 账户同样列出全部 reserve（ADR-0165），资格由行内置灰表达", async () => {
    setReserves([reserve, collateralReserve]);
    spot.tokens = twoTokenSpotTokens;
    await renderPage();
    expect(screen.getAllByTestId("lending-asset").map((cell) => cell.textContent)).toEqual([
      "HYPE",
      "USDC",
    ]);
    expect((screen.getByTestId("supply-action-1") as HTMLButtonElement).disabled).toBe(false);
    // HYPE 无供给 ⇒ 行内 Withdraw 置灰
    expect((screen.getByTestId("withdraw-action-1") as HTMLButtonElement).disabled).toBe(true);
  });

  it("PM 模式隐藏利息列，手动 Supply / Withdraw 按官方禁用", async () => {
    mocks.accountMode.mockReturnValue(query("portfolioMargin"));
    setReserves([reserve, collateralReserve]);
    spot.tokens = twoTokenSpotTokens;
    await renderPage();
    expect(screen.getAllByTestId("lending-asset").map((cell) => cell.textContent)).toEqual([
      "HYPE",
      "USDC",
    ]);
    expect(supplyTable().getAllByRole("columnheader")).toHaveLength(8);
    expect(borrowTable().queryByRole("columnheader", { name: /Your Interest Owed/ })).toBeNull();
    expect(screen.getByTestId("earn-page-explanation").textContent).toContain(
      "Supplying and borrowing happen automatically on Portfolio Margin mode.",
    );
    expect((screen.getByTestId("earn-global-supply") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("supply-action-0") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("withdraw-action-0") as HTMLButtonElement).disabled).toBe(true);
  });

  it("global 默认 USDC，row Supply 按 numeric token 预选同一 dialog", async () => {
    setReserves([reserve, collateralReserve]);
    spot.tokens = twoTokenSpotTokens;
    const view = await renderPage();

    await userEvent.click(screen.getByTestId("earn-global-supply"));
    expect(screen.getByTestId("supply-dialog-session").dataset["token"]).toBe("0");

    await view.rerender();
    await userEvent.click(screen.getByTestId("supply-action-1"));
    expect(screen.getByTestId("supply-dialog-session").dataset["token"]).toBe("1");
  });

  it("row Withdraw 按 numeric token 预选独立 dialog", async () => {
    await renderPage();

    await userEvent.click(screen.getByTestId("withdraw-action-0"));
    expect(screen.getByTestId("withdraw-dialog-session").dataset["token"]).toBe("0");
    expect(screen.queryByTestId("supply-dialog-session")).toBeNull();
  });

  it("write gate 未 Ready 零打开动作", async () => {
    const guard = vi.fn(() => false);
    mocks.tradingWriteIntent.mockReturnValue({
      gateKind: "Resolving",
      guard,
    });
    await renderPage();
    expect((screen.getByTestId("earn-global-supply") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("supply-action-0") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("withdraw-action-0") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId("supply-dialog-session")).toBeNull();
    expect(guard).not.toHaveBeenCalled();
  });

  it("unified account 与官方一致，Supply / Withdraw 入口可用", async () => {
    mocks.accountMode.mockReturnValue(query("unifiedAccount"));
    await renderPage();
    expect((screen.getByTestId("earn-global-supply") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId("supply-action-0") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId("withdraw-action-0") as HTMLButtonElement).disabled).toBe(false);

    await userEvent.click(screen.getByTestId("supply-action-0"));
    expect(screen.getByTestId("supply-dialog-session").dataset["token"]).toBe("0");
  });

  it("账户模式未知时零打开动作", async () => {
    const guard = vi.fn(() => false);
    mocks.accountMode.mockReturnValue(query(undefined));
    mocks.tradingWriteIntent.mockReturnValue({
      gateKind: "Ready",
      guard,
    });
    await renderPage();
    expect((screen.getByTestId("earn-global-supply") as HTMLButtonElement).disabled).toBe(true);
    expect(guard).not.toHaveBeenCalled();
  });

  it("Enable Trading 完成后不自动回放旧 Supply intent", async () => {
    const guard = vi.fn(() => false);
    mocks.tradingWriteIntent.mockReturnValue({
      gateKind: "NeedsEnableTrading",
      guard,
    });
    const view = await renderPage();
    await userEvent.click(screen.getByTestId("earn-global-supply"));
    expect(guard).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("supply-dialog-session")).toBeNull();

    mocks.tradingWriteIntent.mockReturnValue({
      gateKind: "Ready",
      guard: vi.fn(() => true),
    });
    await view.rerender();
    expect(screen.queryByTestId("supply-dialog-session")).toBeNull();
  });

  it("address 切换丢弃旧 session completion，不关闭新身份的 dialog", async () => {
    const view = await renderPage();
    await userEvent.click(screen.getByTestId("earn-global-supply"));
    const oldSession = mocks.dialogSession.mock.lastCall?.[0] as {
      callbacks: { onSuccess: () => void };
    };

    mocks.masterAddress.mockReturnValue("0x2222222222222222222222222222222222222222");
    await view.rerender();
    expect(screen.queryByTestId("supply-dialog-session")).toBeNull();

    await userEvent.click(screen.getByTestId("earn-global-supply"));
    act(() => oldSession.callbacks.onSuccess());
    expect(screen.getByTestId("supply-dialog-session")).toBeTruthy();
  });

  it("页头 Withdraw 预选第一个有供给的 token；无供给时禁用并给官方原因", async () => {
    const view = await renderPage();
    await userEvent.click(screen.getByTestId("earn-global-withdraw"));
    expect(screen.getByTestId("withdraw-dialog-session").dataset["token"]).toBe("0");

    setAccount(new LendingAccountState([]));
    await refreshLending();
    await view.rerender();
    const withdraw = screen.getByTestId("earn-global-withdraw") as HTMLButtonElement;
    expect(withdraw.disabled).toBe(true);
    await userEvent.hover(withdraw.parentElement!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "You have no supplied assets to withdraw.",
    );
  });

  it("页头 Borrow 无抵押供给时禁用并给官方原因", async () => {
    await renderPage();
    const borrow = screen.getByTestId("earn-global-borrow") as HTMLButtonElement;
    expect(borrow.disabled).toBe(true);
    await userEvent.hover(borrow.parentElement!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Supply a supported collateral asset to borrow.",
    );
  });

  it("有抵押供给 + 借款：页头与行内 Borrow / Repay 按 numeric token 打开对应弹窗", async () => {
    setReserves([reserve, collateralReserve]);
    spot.tokens = twoTokenSpotTokens;
    setAccount(
      new LendingAccountState([
        { token: 1, supplyBasis: "1", supplyValue: "1", borrowBasis: "0", borrowValue: "0" },
        { token: 0, supplyBasis: "0", supplyValue: "0", borrowBasis: "0.5", borrowValue: "0.5" },
      ]),
    );
    await renderPage();

    await userEvent.click(screen.getByTestId("earn-global-borrow"));
    expect(screen.getByTestId("borrow-dialog-session").dataset["token"]).toBe("0");
    await userEvent.click(screen.getByTestId("earn-global-repay"));
    expect(screen.getByTestId("repay-dialog-session").dataset["token"]).toBe("0");
    await userEvent.click(borrowTable().getByTestId("borrow-action-0"));
    expect(screen.getByTestId("borrow-dialog-session").dataset["token"]).toBe("0");
    await userEvent.click(borrowTable().getByTestId("repay-action-0"));
    expect(screen.getByTestId("repay-dialog-session").dataset["token"]).toBe("0");
  });

  it("PM 账户有借款：页头与行内 Repay 打开卖币还款弹窗（SIGLA-1003），不打开 borrowLend 弹窗", async () => {
    mocks.accountMode.mockReturnValue(query("portfolioMargin"));
    setAccount(
      new LendingAccountState([
        { token: 0, supplyBasis: "0", supplyValue: "0", borrowBasis: "0.5", borrowValue: "0.5" },
      ]),
    );
    await renderPage();
    await userEvent.click(screen.getByTestId("earn-global-repay"));
    expect(screen.getByTestId("pm-repay-dialog").dataset["token"]).toBe("0");
    await userEvent.click(borrowTable().getByTestId("repay-action-0"));
    expect(screen.getByTestId("pm-repay-dialog").dataset["token"]).toBe("0");
    expect(screen.queryByTestId("repay-dialog-session")).toBeNull();
  });

  it("mainnet 借款闸关闭：有抵押也禁用 Borrow 并说明原因，Repay 不受影响", async () => {
    platformRuntime.network.switchNetwork("mainnet");
    setReserves([reserve, collateralReserve]);
    spot.tokens = twoTokenSpotTokens;
    setAccount(
      new LendingAccountState([
        { token: 1, supplyBasis: "1", supplyValue: "1", borrowBasis: "0", borrowValue: "0" },
        { token: 0, supplyBasis: "0", supplyValue: "0", borrowBasis: "0.5", borrowValue: "0.5" },
      ]),
    );
    await renderPage();

    const borrow = screen.getByTestId("earn-global-borrow") as HTMLButtonElement;
    expect(borrow.disabled).toBe(true);
    expect((borrowTable().getByTestId("borrow-action-0") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("earn-global-repay") as HTMLButtonElement).disabled).toBe(false);
    await userEvent.hover(borrow.parentElement!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Borrowing is not available on this network yet.",
    );
  });

  it("页头 Repay 无借款时禁用并给官方原因", async () => {
    await renderPage();
    const repay = screen.getByTestId("earn-global-repay") as HTMLButtonElement;
    expect(repay.disabled).toBe(true);
    await userEvent.hover(repay.parentElement!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "You have no borrows to repay.",
    );
  });

  it("PM 下页头 Supply / Borrow 禁用原因走 PM 文案", async () => {
    mocks.accountMode.mockReturnValue(query("portfolioMargin"));
    await renderPage();
    await userEvent.hover(screen.getByTestId("earn-global-supply").parentElement!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "When portfolio margin is enabled, users automatically earn interest on assets not used for trading. Manual supplying and withdrawing is disabled.",
    );
  });

  it("PM 下页头 Borrow 原因为借款自动化", async () => {
    mocks.accountMode.mockReturnValue(query("portfolioMargin"));
    await renderPage();
    await userEvent.hover(screen.getByTestId("earn-global-borrow").parentElement!);
    expect((await screen.findByRole("tooltip")).textContent).toContain(
      "Borrowing is automated in Portfolio Margin mode.",
    );
  });

  it("资产名经 spot 目录解析 BASE/USDC coin 跳交易页，USDC 不可点", async () => {
    setReserves([reserve, collateralReserve]);
    spot.tokens = twoTokenSpotTokens;
    await renderPage();
    const hype = supplyTable().getByRole("row", { name: /HYPE/ });
    expect(within(hype).getByRole("link", { name: "HYPE" }).getAttribute("href")).toBe(
      "/en-US/trade/HYPE/USDC",
    );
    const usdc = supplyTable().getByRole("row", { name: /USDC/ });
    expect(within(usdc).queryByRole("link")).toBeNull();
  });
});
