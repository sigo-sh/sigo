// @vitest-environment jsdom
/**
 * vault 详情底部 = 共享账户活动表的只读视角（SIGLA-983）：Balances / Positions / Open Orders / TWAP /
 * Trade History / Funding History / Order History 吃 Vault Account State（Parent Vault 合并全部
 * Component Vault，SIGLA-985 / 986 / 987）；vault 专属的 Deposits and Withdrawals（只读 vault 自身账本）/
 * Depositors 追加在其后（SIGLA-988）。
 * 真 vault 读 hook 跑在 fake vaults runtime 上（ADR-0323 §5：按地址摆账户快照 / 活动行，读口打 spy 断言取数时机）。
 * 不摆 AccountContext：vault 页碰任何登录态 / 写意图 hook 都会抛错——那就是只读回归。
 */
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket } from "@sigla/perps/testing";
import {
  ACCOUNT_ACTIVITY_PREFERENCES_KEY,
  DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
} from "@sigla/portfolio/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";
import {
  vaultsRuntimeSlot,
  type VaultDetail,
  type VaultFill,
  type VaultFunding,
  type VaultHistoricalOrder,
  type VaultOpenOrder,
} from "@sigla/vaults";
import {
  createTestVaultsRuntime,
  type TestVaultsRuntime,
  type TestVaultsRuntimeOptions,
} from "@sigla/vaults/testing";

import { act, cleanup, render, screen, within } from "@/platform/i18n/renderWithI18n.fixture";

import { VaultDetailTables } from "./VaultDetailTables";

// Market 单元格的切市场入口需要路由；本文件只验表内容，换成空桩。
vi.mock("@/account/components/account-activity/useSelectActivityMarket", () => ({
  useSelectActivityMarket: () => () => undefined,
}));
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

window.matchMedia = vi.fn().mockImplementation((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  addListener: vi.fn(),
  removeListener: vi.fn(),
  dispatchEvent: vi.fn(),
}));

const VAULT_ADDRESS = "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303" as Address;
const COMPONENT = "0x010461c14e146ac35fe42271bdc1134ee31c703a" as Address;

const btcMarket = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});
const ethMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

/**
 * HLP 形状的账户快照：持仓腿都落在 vault 自身地址上，component 空仓——Parent Vault 投影出合并行（强平价恒
 * null，Margin = 快照仓位价值 / 杠杆）+ USDC (Perps)。`ethLiquidation` 只在普通 vault（单地址）里生效。
 */
/** 账户态快照摆设（`accountSnapshots` 的成功值形，排除 Error / "pending"）。 */
type AccountSnapshots = Extract<
  NonNullable<TestVaultsRuntimeOptions["accountSnapshots"]>,
  readonly unknown[]
>;

function hlpSnapshots(
  options: {
    readonly addresses?: readonly Address[];
    readonly ethLiquidation?: string | null;
  } = {},
): AccountSnapshots {
  const [own, ...components] = options.addresses ?? [VAULT_ADDRESS, COMPONENT];
  const zero = { allTime: "0", sinceOpen: "0", sinceChange: "0" };
  return [
    {
      address: own ?? VAULT_ADDRESS,
      perp: {
        accountValue: "81210503.325432003",
        positions: [
          {
            coin: "ETH",
            signedSize: "-0.5463",
            entryPrice: "2708.6766",
            positionValue: "1492.10919",
            leverage: 20,
            marginMode: "cross",
            liquidationPrice: options.ethLiquidation ?? null,
            marginUsed: "74.6054595",
            cumFunding: { allTime: "-320850.365221", sinceOpen: "-21.917238", sinceChange: "0" },
          },
          {
            coin: "BTC",
            signedSize: "0.2",
            entryPrice: "85000",
            positionValue: "20200",
            leverage: 20,
            marginMode: "cross",
            liquidationPrice: null,
            marginUsed: "1010",
            cumFunding: zero,
          },
        ],
      },
      spot: [],
    },
    ...components.map((address) => ({
      address,
      perp: { accountValue: "0", positions: [] },
      spot: [],
    })),
  ];
}

vi.mock("@sigla/uikit/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useHideBalances: () => false,
}));
/** 一份行情 ctx：只摆标记价（其余字段零值）。 */
function markCtx(markPx: string) {
  return {
    dayNtlVlm: "0",
    funding: "0",
    openInterest: "0",
    prevDayPx: markPx,
    markPx,
    midPx: markPx,
    oraclePx: markPx,
    premium: null,
  };
}

/** perps 市场 / 行情读走真 hook（fake perps runtime）：BTC / ETH 两个主 DEX 市场，标记价与 mid ETH 2730、BTC 90000。 */
const PERPS_SEED = {
  markets: [btcMarket, ethMarket],
  assetCtxs: { BTC: markCtx("90000"), ETH: markCtx("2730") },
  mids: { BTC: "90000", ETH: "2730" },
};

function vaultOrder(oid: number, timestamp: number): VaultOpenOrder {
  return {
    address: COMPONENT,
    oid,
    coin: "BTC",
    side: "sell",
    limitPx: "91000",
    sz: "0.1",
    origSz: "0.1",
    timestamp,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPx: "0.0",
    tif: "Alo",
    isPositionTpsl: false,
    attachedTpslLegs: [],
  };
}

const SECOND_COMPONENT = "0x31ca8395cf837de08b24da3f660e77761dfb974b";
const SAME_TX = `0x${"c".repeat(64)}`;

function vaultFill(address: string, tid: number, timestamp: number, hash: string): VaultFill {
  return {
    address: address as VaultFill["address"],
    oid: tid,
    tid,
    coin: "ETH",
    side: tid % 2 === 0 ? "sell" : "buy",
    px: "2700",
    sz: "0.5",
    timestamp,
    crossed: false,
    dir: tid % 2 === 0 ? "Close Long" : "Open Long",
    fee: "0",
    closedPnl: "1.5",
    hash,
  };
}

function vaultFunding(address: string, szi: string): VaultFunding {
  return {
    address: address as VaultFunding["address"],
    time: 1_791_169_200_006,
    coin: "ETH",
    usdc: szi.startsWith("-") ? "0.2357" : "-0.6702",
    szi,
    fundingRate: "0.0000125",
  };
}

let runtime: TestVaultsRuntime;

/** 读口 spy：断言「选中才取数」与「只重取失败的那张」。 */
function spies() {
  return {
    accountState: vi.spyOn(runtime.accountState, "read"),
    subscribe: vi.spyOn(runtime.accountActivity, "subscribe"),
    orderHistory: vi.spyOn(runtime.accountActivity, "readOrderHistory"),
    twapHistory: vi.spyOn(runtime.accountActivity, "readTwapHistory"),
    fills: vi.spyOn(runtime.accountActivity, "readFills"),
    fundings: vi.spyOn(runtime.accountActivity, "readFundingHistory"),
    ledger: vi.spyOn(runtime.accountActivity, "readLedgerUpdates"),
  };
}

/** HTTP 首帧 / WS 首帧是异步的：让它们落定。 */
async function settle(): Promise<void> {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}

/** spot 读模型（市场 / 估值价 / token 反查）走真 hook + 空 fake runtime：vault 现货余额为空，不依赖元数据。 */
async function renderTables(vaultDetail: VaultDetail) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
          bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime(PERPS_SEED)),
          bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
          bindRuntime(vaultsRuntimeSlot, runtime),
        ]}
      >
        <VaultDetailTables detail={vaultDetail} />
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  await settle();
  return result;
}

const detail: VaultDetail = {
  id: VAULT_ADDRESS,
  name: "Hyperliquidity Provider (HLP)",
  symbol: "HLP",
  kind: "protocol",
  status: "open",
  leader: "0x0000000000000000000000000000000000000002",
  description: "",
  aprPct: "0",
  tvlUsd: "1000",
  yourDepositUsd: "0",
  ageDays: 1,
  snapshot: {},
  portfolio: [],
  followerState: null,
  followers: [],
  leaderFractionPct: "0",
  leaderCommissionPct: "0",
  maxDistributableUsd: "0",
  maxWithdrawableUsd: "0",
  allowDeposits: true,
  alwaysCloseOnWithdraw: false,
  relationship: "parent",
  parentVaultAddress: null,
  componentVaultAddresses: [COMPONENT],
};

/** 摆 fake runtime（缺省 = HLP 形状账户快照、各流水为空），返回读口 spy。 */
function setState(options: TestVaultsRuntimeOptions = {}) {
  runtime = createTestVaultsRuntime({ accountSnapshots: hlpSnapshots(), ...options });
  return spies();
}

/** 与交易页共用的 tab 偏好 key（SIGLA-1307，`panel/useAccountActivityTab.ts`）。 */
const TAB_STORAGE_KEY = "sigla-account-activity-tab-v1";

function activePanel(): HTMLElement {
  return screen.getByRole("tabpanel");
}

/** 表头排序按钮与 Market 切市场导航（读操作，SIGLA-1245）之外的任何按钮都算写入口。 */
function nonSortButtons(container: HTMLElement): HTMLElement[] {
  return within(container)
    .queryAllByRole("button")
    .filter((button) => !button.dataset["testid"]?.startsWith("sort-"))
    .filter((button) => !button.getAttribute("aria-label")?.startsWith("Switch to "));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
});

describe("VaultDetailTables", () => {
  beforeAll(() => {
    // cmdk 选中项滚动入视口；jsdom 无此 API
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("用 vault 详情（含 Component Vault）取 Vault Account State；默认 Positions，计数与行同源", async () => {
    const read = setState();

    await renderTables(detail);

    expect(read.accountState).toHaveBeenCalledWith([VAULT_ADDRESS, COMPONENT]);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Balances (1)",
      "Positions (2)",
      "Open Orders",
      "TWAP",
      "Trade History",
      "Funding History",
      "Order History",
      "Deposits and Withdrawals",
      "Depositors (0)",
    ]);
    expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Positions (2)");
    expect(within(activePanel()).getAllByTestId("pos-coin")).toHaveLength(2);
  });

  it("账户真没有数据时的空态文案对齐官方实测（SIGLA-1309），与交易页默认文案不同", async () => {
    const user = userEvent.setup();
    setState({
      accountSnapshots: hlpSnapshots().map((snapshot) => ({
        ...snapshot,
        perp: snapshot.perp && { ...snapshot.perp, positions: [] },
      })),
    });

    await renderTables(detail);

    expect(within(activePanel()).getByTestId("positions-empty").textContent).toBe(
      "No open positions yet",
    );

    await user.click(screen.getByRole("tab", { name: "Funding History" }));
    expect(within(activePanel()).getByTestId("funding-empty").textContent).toBe(
      "No funding distributions yet",
    );

    await user.click(screen.getByRole("tab", { name: "Order History" }));
    expect(within(activePanel()).getByTestId("ohist-empty").textContent).toBe(
      "No order history yet",
    );
  });

  it("Positions：官方列、缺省按 Position Value 降序、合并行强平价印 N/A、无任何写入口", async () => {
    setState();

    await renderTables(detail);

    const panel = activePanel();
    expect(
      within(panel)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([
      "Market",
      "Size",
      "Position Value",
      "Entry Price",
      "Mark Price",
      "PNL (ROE %)",
      "Liq. Price",
      "Margin",
      "Funding",
    ]);
    // BTC 0.2 × 90,000 = 18,000 > ETH 0.5463 × 2,730 = 1,491
    expect(
      within(panel)
        .getAllByTestId("pos-coin")
        .map((cell) => cell.textContent?.slice(0, 3)),
    ).toEqual(["BTC", "ETH"]);
    expect(
      within(panel)
        .getAllByTestId("pos-liq")
        .map((cell) => cell.textContent),
    ).toEqual(["N/A", "N/A"]);
    // ETH Funding = −Σ sinceOpen = $21.92（收为正，官方口径不加 `+`）
    expect(within(panel).getAllByTestId("pos-funding")[1]?.textContent).toBe("$21.92");
    expect(within(panel).getAllByTestId("pos-size")[1]?.textContent).toBe("0.5463ETH");
    expect(nonSortButtons(panel)).toEqual([]);
    expect(screen.getByTestId("account-activity-positions-side")).toBeTruthy();
    expect(screen.getByTestId("account-activity-positions-market")).toBeTruthy();
  });

  it("Market 下拉不提供 Active（vault 没有当前市场，选了只会把表筛空）", async () => {
    const user = userEvent.setup();
    setState();

    await renderTables(detail);
    await user.click(screen.getByTestId("account-activity-positions-market"));

    expect(screen.getByTestId("account-activity-positions-market-all")).toBeTruthy();
    expect(screen.queryByTestId("account-activity-positions-market-active")).toBeNull();
    expect(screen.getByTestId("account-activity-positions-market-market:perp:BTC")).toBeTruthy();
  });

  it("普通 vault（单地址）：强平价印 HL liquidationPx，HL 给 null 的印 N/A（SIGLA-994）", async () => {
    setState({
      accountSnapshots: hlpSnapshots({
        addresses: [VAULT_ADDRESS],
        ethLiquidation: "643.0657365718",
      }),
    });

    await renderTables({ ...detail, componentVaultAddresses: [] });

    // 缺省按 Position Value 降序（BTC 在前）；强平价以自身量级定小数位（SIGLA-1306），
    // 不随 mark（2,730）的位数被舍掉有效位——643.0657365718 自身 5 sig figs → 643.07
    expect(
      within(activePanel())
        .getAllByTestId("pos-liq")
        .map((cell) => cell.textContent),
    ).toEqual(["N/A", "643.07"]);
  });

  it("Balances：USDC (Perps) 行 = Σ accountValue，右侧只有 Asset 筛选", async () => {
    const user = userEvent.setup();
    setState();

    await renderTables(detail);
    await user.click(screen.getByRole("tab", { name: "Balances (1)" }));

    const panel = activePanel();
    expect(within(panel).getByText("USDC (Perps)")).toBeTruthy();
    expect(within(panel).getByText("81,210,503.33 USDC")).toBeTruthy();
    expect(within(panel).getByText("81,209,418.72 USDC")).toBeTruthy();
    expect(screen.getByTestId("account-activity-balances-asset")).toBeTruthy();
    expect(screen.queryByTestId("hide-small-balances")).toBeNull();
    expect(nonSortButtons(panel)).toEqual([]);
  });

  it("读取失败给出重试入口，不把失败伪装成空仓", async () => {
    const user = userEvent.setup();
    const read = setState({ accountSnapshots: new Error("clearinghouseState unavailable") });

    await renderTables(detail);

    expect(screen.getByTestId("vault-account-state-error")).toBeTruthy();
    expect(read.accountState).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await settle();
    expect(read.accountState).toHaveBeenCalledTimes(2);
  });

  it("Trade History：选中才取数、Aggregate 默认开；合并两个 component 同一 tx 的两腿，官方列，Time 链 explorer，无写入口", async () => {
    const user = userEvent.setup();
    const rows = [
      vaultFill(COMPONENT, 11, 3_000, SAME_TX),
      vaultFill(SECOND_COMPONENT, 22, 3_000, SAME_TX),
      vaultFill(COMPONENT, 13, 1_000, `0x${"0".repeat(64)}`),
    ];
    // 两个 component 的成交摆在被观察的地址上（行自带各自的 component 地址）。
    const read = setState({ activity: { fills: { [COMPONENT]: rows } } });

    await renderTables(detail);
    expect(read.fills).not.toHaveBeenCalled();
    await user.click(screen.getByRole("tab", { name: "Trade History" }));
    await settle();

    expect(read.fills).toHaveBeenLastCalledWith([VAULT_ADDRESS, COMPONENT], true);
    const panel = activePanel();
    expect(
      within(panel)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Time", "Market", "Direction", "Price", "Size", "Trade Value", "Fee", "Closed PNL"]);
    expect(within(panel).getAllByRole("row")).toHaveLength(4);
    const links = within(panel).getAllByRole("link");
    const txLinks = links
      .filter((link) => link.textContent !== "Export More")
      .map((link) => link.getAttribute("href"));
    expect(txLinks).toHaveLength(2);
    expect(txLinks.every((href) => href?.endsWith(`/tx/${SAME_TX}`))).toBe(true);
    for (const control of ["type", "side", "role", "market"]) {
      expect(screen.getByTestId(`account-activity-trade-history-${control}`)).toBeTruthy();
    }
    const aggregate = screen.getByTestId("account-activity-trade-history-aggregate");
    expect(aggregate.getAttribute("aria-checked")).toBe("true");
    // 底部：Export as CSV + Export More（link），无 View All（vault 没有对应 Portfolio 全量页）。
    expect(nonSortButtons(panel).map((button) => button.textContent)).toEqual(["Export as CSV"]);
    expect(links.map((link) => link.textContent)).toContain("Export More");
    expect(screen.queryByRole("link", { name: "View All" })).toBeNull();

    await user.click(aggregate);
    await settle();
    expect(read.fills).toHaveBeenLastCalledWith([VAULT_ADDRESS, COMPONENT], false);
  });

  it("Funding History：选中才取数；同刻同币两个 component 各一行（不轧差），官方列，右侧 Side / Market", async () => {
    const user = userEvent.setup();
    const rows = [vaultFunding(COMPONENT, "75047"), vaultFunding(SECOND_COMPONENT, "-64342")];
    const read = setState({ activity: { fundings: { [COMPONENT]: rows } } });

    await renderTables(detail);
    expect(read.fundings).not.toHaveBeenCalled();
    await user.click(screen.getByRole("tab", { name: "Funding History" }));
    await settle();

    expect(read.fundings).toHaveBeenCalledOnce();
    const panel = activePanel();
    expect(
      within(panel)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Time", "Market", "Size", "Side", "Payment", "Rate"]);
    const bodyRows = within(panel).getAllByRole("row").slice(1);
    expect(bodyRows.map((row) => within(row).getAllByRole("cell")[3]?.textContent)).toEqual([
      "Long",
      "Short",
    ]);
    expect(screen.getByTestId("account-activity-funding-history-side")).toBeTruthy();
    expect(screen.getByTestId("account-activity-funding-history-market")).toBeTruthy();
    expect(screen.queryByTestId("account-activity-trade-history-aggregate")).toBeNull();
    // 唯一的非排序按钮是底部 Export as CSV（Funding History 无 Export More / View All）。
    expect(nonSortButtons(panel).map((button) => button.textContent)).toEqual(["Export as CSV"]);
    expect(screen.queryByRole("link", { name: "Export More" })).toBeNull();
    expect(screen.queryByRole("link", { name: "View All" })).toBeNull();
  });

  it("Open Orders：合并挂单走共享只读表，HL 截断时计数 (n+)，右侧 Type / Side / Market，无任何写入口", async () => {
    const user = userEvent.setup();
    const read = setState({
      activity: {
        openOrders: {
          [COMPONENT]: {
            orders: [vaultOrder(2, 2_000), vaultOrder(1, 1_000)],
            isTruncated: true,
          },
        },
      },
    });

    await renderTables(detail);
    expect(read.subscribe).toHaveBeenCalledWith(
      "openOrders",
      [VAULT_ADDRESS, COMPONENT],
      expect.any(Function),
    );
    await user.click(screen.getByRole("tab", { name: "Open Orders (2+)" }));

    const panel = activePanel();
    expect(
      within(panel)
        .getAllByTestId("order-coin")
        .map((cell) => cell.textContent),
    ).toEqual(["BTC", "BTC"]);
    expect(within(panel).getAllByTestId("order-side")[0]?.textContent).toBe("Short");
    expect(screen.getByTestId("account-activity-open-orders-type")).toBeTruthy();
    expect(screen.getByTestId("account-activity-open-orders-side")).toBeTruthy();
    expect(screen.getByTestId("account-activity-open-orders-market")).toBeTruthy();
    expect(nonSortButtons(panel)).toEqual([]);
  });

  it("Order History：选中才取数，合并行全部展示（不截 30），带 Order ID 与 Trigger Conditions", async () => {
    const user = userEvent.setup();
    const rows: VaultHistoricalOrder[] = Array.from({ length: 35 }, (_, index) => ({
      address: COMPONENT,
      order: vaultOrder(100 + index, 5_000 - index),
      status: "canceled",
      statusTimestamp: 5_000 - index,
    }));
    const read = setState({ activity: { orderHistory: { [COMPONENT]: rows } } });

    await renderTables(detail);
    expect(read.orderHistory).not.toHaveBeenCalled();
    await user.click(screen.getByRole("tab", { name: "Order History" }));
    await settle();

    expect(read.orderHistory).toHaveBeenCalledOnce();
    const panel = activePanel();
    expect(within(panel).getAllByRole("row")).toHaveLength(36);
    expect(within(panel).getByText("100")).toBeTruthy();
    expect(within(panel).getAllByTestId("account-ohist-trigger")[0]?.textContent).toBe("N/A");
    expect(screen.getByTestId("account-activity-order-history-type")).toBeTruthy();
    expect(nonSortButtons(panel)).toEqual([]);
  });

  it("TWAP：Active / History / Fill History 子 tab，空态，右侧 Type / Side / Market，无 Terminate", async () => {
    const user = userEvent.setup();
    const read = setState();

    await renderTables(detail);
    await user.click(screen.getByRole("tab", { name: "TWAP" }));
    await settle();

    // 停在 Active 子表：History / Fill History 都不拉（vault 读把两张绑在同一个开关上）。
    expect(read.twapHistory).not.toHaveBeenCalled();
    expect(screen.getByTestId("twap-active-empty")).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Terminate" })).toBeNull();
    expect(screen.getByTestId("account-activity-twap-type")).toBeTruthy();
    expect(screen.getByTestId("account-activity-twap-side")).toBeTruthy();
    expect(screen.getByTestId("account-activity-twap-market")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "History" }));
    await settle();
    expect(read.twapHistory).toHaveBeenCalledOnce();
    expect(screen.getByTestId("twap-hist-empty")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "Fill History" }));
    await settle();
    expect(screen.getByTestId("twap-fill-empty")).toBeTruthy();
  });

  it("流水读失败同样给出重试入口，只重取失败的那张", async () => {
    const user = userEvent.setup();
    const read = setState({
      activity: { orderHistory: new Error("historicalOrders unavailable") },
    });

    await renderTables(detail);
    await user.click(screen.getByRole("tab", { name: "Order History" }));
    await settle();
    expect(read.orderHistory).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await settle();

    expect(read.orderHistory).toHaveBeenCalledTimes(2);
    expect(read.accountState).toHaveBeenCalledOnce();
  });

  it("Deposits and Withdrawals：选中才取数、读失败进顶部重试条；Depositors 计数与行同源；两 tab 都无右侧控件", async () => {
    const user = userEvent.setup();
    const read = setState({ activity: { ledgerUpdates: new Error("ledger unavailable") } });
    const followers = Array.from({ length: 100 }, (_, index) => ({
      user: `0x${String(index).padStart(40, "0")}`,
      vaultEquityUsd: String(index),
      pnlUsd: "0",
      allTimePnlUsd: "0",
      daysFollowing: 1,
      vaultEntryTime: 1,
      lockupUntil: 1,
    }));

    await renderTables({ ...detail, followers });
    const controlsSlot = () => document.querySelector('[data-slot="tabs-list-extra"]');
    // 对照：默认的 Positions 挂着 Side / Market。
    expect(controlsSlot()).not.toBeNull();
    expect(read.ledger).not.toHaveBeenCalled();
    await user.click(screen.getByRole("tab", { name: "Deposits and Withdrawals" }));
    await settle();

    expect(read.ledger).toHaveBeenCalledWith(VAULT_ADDRESS);
    expect(controlsSlot()).toBeNull();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await settle();
    expect(read.ledger).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole("tab", { name: "Depositors (100+)" }));
    const panel = activePanel();
    expect(within(panel).getAllByRole("row").slice(1)).toHaveLength(100);
    expect(within(panel).getAllByRole("cell")[1]?.textContent).toBe("$99.00");
    expect(controlsSlot()).toBeNull();
    expect(nonSortButtons(panel)).toEqual([]);
  });

  describe("tab / 排序偏好与交易页共用；筛选与 Aggregate 维持会话内（SIGLA-1307）", () => {
    it("切换的标准 tab 持久化，reload 式重挂载仍停在该 tab（与交易页同一个浏览器 key）", async () => {
      const user = userEvent.setup();
      setState();

      const { unmount } = await renderTables(detail);
      await user.click(screen.getByRole("tab", { name: "Trade History" }));
      expect(localStorage.getItem(TAB_STORAGE_KEY)).toBe("tradeHistory");
      unmount();

      await renderTables(detail);
      expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Trade History");
    });

    it("交易页写入的 Outcomes/Chase 对 vault 页回落 Positions，且不改写该偏好", async () => {
      localStorage.setItem(TAB_STORAGE_KEY, "outcomes");
      setState();

      await renderTables(detail);

      expect(screen.getByRole("tab", { selected: true }).textContent).toBe("Positions (2)");
      // 合法但 vault 没配置的 tab：不修复存储，留给交易页继续读。
      expect(localStorage.getItem(TAB_STORAGE_KEY)).toBe("outcomes");
    });

    it("vault 专属 tab（Deposits and Withdrawals）选中不写 tab 偏好", async () => {
      const user = userEvent.setup();
      setState();

      await renderTables(detail);
      await user.click(screen.getByRole("tab", { name: "Deposits and Withdrawals" }));

      expect(localStorage.getItem(TAB_STORAGE_KEY)).toBeNull();
    });

    it("排序跟交易页共用存储；筛选不继承交易页存的值，改排序也不覆盖交易页存的筛选；Aggregate 维持 vault 自己默认开", async () => {
      const user = userEvent.setup();
      localStorage.setItem(
        ACCOUNT_ACTIVITY_PREFERENCES_KEY,
        JSON.stringify({
          version: 1,
          tables: {
            ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables,
            positions: {
              side: "buy",
              market: "all",
              ordering: { column: "size", direction: "asc" },
            },
            tradeHistory: {
              ...DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES.tables.tradeHistory,
              aggregate: false,
            },
          },
        }),
      );
      setState();

      await renderTables(detail);
      const panel = activePanel();
      // ordering 从存储叠上来：按 Size 升序（BTC 0.2 < ETH 0.5463），不是默认的 Position Value 降序。
      expect(
        within(panel)
          .getAllByTestId("pos-coin")
          .map((cell) => cell.textContent?.slice(0, 3)),
      ).toEqual(["BTC", "ETH"]);
      // 筛选不继承交易页存的 side=buy：会话内仍是 All，两条仓位都在。
      expect(within(panel).getAllByTestId("pos-coin")).toHaveLength(2);

      await user.click(screen.getByTestId("sort-market"));
      const storedAfterSort = JSON.parse(
        localStorage.getItem(ACCOUNT_ACTIVITY_PREFERENCES_KEY) ?? "null",
      ) as { tables: { positions: unknown } };
      // 只 patch ordering；交易页存的 side / market 原样不变，没被 vault 的会话内筛选覆盖。
      expect(storedAfterSort.tables.positions).toEqual({
        side: "buy",
        market: "all",
        ordering: { column: "market", direction: "asc" },
      });

      await user.click(screen.getByRole("tab", { name: "Trade History" }));
      expect(
        screen.getByTestId("account-activity-trade-history-aggregate").getAttribute("aria-checked"),
      ).toBe("true");
      // vault 会话内的 Aggregate（默认开）没有写回存储，交易页存的 false 原样不变。
      const storedAfterAggregateView = JSON.parse(
        localStorage.getItem(ACCOUNT_ACTIVITY_PREFERENCES_KEY) ?? "null",
      ) as { tables: { tradeHistory: { aggregate: unknown } } };
      expect(storedAfterAggregateView.tables.tradeHistory.aggregate).toBe(false);
    });
  });
});
