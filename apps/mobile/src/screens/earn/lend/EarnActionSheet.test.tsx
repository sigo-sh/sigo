// Explore › Earn 写动作 sheet（SIGLA-1048）：以 sheet 宿主视角断言门禁、校验、反馈三态与会话失效。
//
// `@sigla/lending` 全走真身：读 hook 经假 Lending runtime（`@sigla/lending/testing`）读 reserves / 账户，
// 表格投影 / 候选项 / 会话失效 / 金额模型 / 数量格式化 / 写动作工厂 / 回执分类与写后回读都是生产实现。
// 只替换边界：Trading Write Intent 门（kind + guard 由测试控制）与 TradingSigner 的 exchange 写口
// （`borrowLend` 替身决定受理 / 拒单 / 结果不明，实签归 SIGLA-1058）。
// 反馈走真身 `useWriteReceiptPresenter`（sheet 面）+ `WriteResultRow`，toast 通道（notify）是替身。
// `@sigla/spot` 同样全走真身：余额 / 元数据 / mid 经 fake spot runtime 读，PM 卖币还款的报价 / 下单 / 回执分类
// 是生产实现，exchange 的 `order` 写口是替身（`mocks.exchangeOrder` 决定成交 / 零成交）。
// 费率读（`useUserFees`）走真 hook + 空摆设的 fake perps runtime：未摆 userFees ⇒ 费率读无数据，同生产未到时。
import { act, createElement, type ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider, type TradingGateKind } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import {
  lendingRuntimeSlot,
  type EarnActionCandidates,
  type EarnActionSelection,
} from "@sigla/lending";
import {
  createTestLendingRuntime,
  LendingAccountState,
  LendingReserve,
  resetLendingRefreshGates,
} from "@sigla/lending/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { L1ActionError, type Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot, type SpotBalanceFields } from "@sigla/spot";
import { createTestSpotRuntime, SpotMarket } from "@sigla/spot/testing";
import { setHideBalances } from "@sigla/trade-settings";

import { TransDefaultComponent } from "../../../platform/i18n/transDefaultComponent";
import {
  amount,
  deferred,
  disabled,
  find,
  get,
  press,
  text,
  textContent,
  type,
} from "../../../testing/sheetTestQueries";
import { EarnActionSheet, useEarnActionSheetGuard } from "./EarnActionSheet";

/** 候选全空：任何发起时的选择都判失效。 */
const emptyCandidates: EarnActionCandidates = {
  supply: [],
  withdraw: [],
  borrow: [],
  repay: [],
  portfolioMarginRepay: [],
};

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  address: "0x00000000000000000000000000000000000000aa" as string | undefined,
  mode: "default" as "default" | "portfolioMargin",
  usdcBorrow: "0",
  spotBalances: [] as SpotBalanceFields[],
  gate: "Ready" as string,
  guard: vi.fn(() => true),
  /** TradingSigner 的 exchange 写口替身：resolve = 受理，`L1ActionError("rejected")` = 拒单，其余抛错 = 结果不明。 */
  borrowLend: vi.fn(),
  /** 账户读失败（写后权威回读失败 ⇒ `lending.refreshFailed`）。 */
  accountReadFails: false,
  readAccount: vi.fn(),
  notify: vi.fn(),
  onExit: vi.fn(),
  /** HYPE reserve 下线（候选里没有它）。 */
  hypeDelisted: false,
  /** TradingSigner 的 exchange `order` 写口替身（PM 卖币还款的 IOC 市价单）。 */
  exchangeOrder: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ navigate: vi.fn() }) }));
vi.mock("../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../platform/haptics/haptics", () => ({
  hapticError: vi.fn(),
  hapticImpact: vi.fn(),
  hapticSuccess: vi.fn(),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ mutedForeground: "#888" }),
}));
vi.mock("../../../platform/auth/AuthGate", () => ({ useAuthedAddress: () => mocks.address }));
vi.mock("../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/primitives/card/Card")),
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../ui/patterns/state-panel/StatePanel")),
  ...(await vi.importActual("../../../ui/foundation/toneClass")),
  Spinner: "Spinner",
  Callout: ({
    children,
    action,
    testID,
  }: {
    children?: ReactNode;
    action?: { label: string; onPress: () => void; testID?: string };
    testID?: string;
  }) =>
    createElement(
      "View",
      { testID },
      createElement("Text", { testID: `${testID ?? ""}-text` }, children),
      action === undefined
        ? null
        : createElement("Button", { testID: action.testID, onPress: action.onPress }, action.label),
    ),
  // PM 还款经 mobile 写回执 presenter（sheet 面）：无原生 sheet 在场 ⇒ 立即露面。
  isSheetOpen: () => false,
  subscribeSheetIdle: () => () => undefined,
  Button: ({ children, ...rest }: { children?: ReactNode }) =>
    createElement("Button", rest, children),
  Coin: "Coin",
  Chip: ({ children, ...rest }: { children?: ReactNode }) => createElement("Chip", rest, children),
  Row: ({ label, value, ...rest }: { label: ReactNode; value: ReactNode; testID?: string }) =>
    createElement("Row", rest, label, ":", value),
  // 右附件（单位 + MAX）照真身渲染成子节点，MAX 才点得到。
  Field: ({ right, ...rest }: { right?: ReactNode }) => createElement("Field", rest, right),
  SheetHeader: ({ title, titleTestID }: { title: ReactNode; titleTestID?: string }) =>
    createElement("Text", { testID: titleTestID }, title),
  PercentSlider: "PercentSlider",
}));

const USDC = 0;
const HYPE = 150;
/** HYPE/USDC 现货盘：PM 卖币还款的卖出路由（卖 HYPE 换 USDC）。 */
const HYPE_USDC = new SpotMarket({
  name: "HYPE",
  tokenIdx: HYPE,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: USDC,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: true,
});
const SPOT_TOKENS = [
  {
    index: USDC,
    name: "USDC",
    displayName: "USDC",
    tokenId: "0x6d1e7cde53ba9467b783cb7c530ce054",
    szDecimals: 8,
    weiDecimals: 8,
    evmContract: null,
    isHyperEvmNative: false,
  },
  {
    index: HYPE,
    name: "HYPE",
    displayName: "HYPE",
    tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
    szDecimals: 2,
    weiDecimals: 8,
    evmContract: null,
    isHyperEvmNative: true,
  },
];

/** 假 spot runtime：余额按 `mocks` 现读；PM 下 USDC 行带 `borrowed`（PM 借款 = spot 余额行的债）；HYPE mid 25。 */
function spotRuntime() {
  const pmDebt = mocks.mode === "portfolioMargin" && mocks.usdcBorrow !== "0";
  return createTestSpotRuntime({
    markets: [HYPE_USDC],
    tokens: SPOT_TOKENS,
    balances: mocks.spotBalances.map((row) =>
      pmDebt && row.token === USDC ? { ...row, borrowed: mocks.usdcBorrow } : row,
    ),
    frames: [{ method: "allMids", data: { mids: { "@107": "25" } } }],
  });
}
const ADDRESS = "0x00000000000000000000000000000000000000aa";
const AGENT = "0x00000000000000000000000000000000000000cc";

/** 账户会话 = ADDRESS + AGENT；TradingSigner 的 exchange 写口是替身（`borrowLend` / `order`）。 */
function signer() {
  return createTestTradingSigner({
    accountAddress: ADDRESS as Address,
    agentAddress: AGENT as Address,
    exchange: { borrowLend: mocks.borrowLend, order: mocks.exchangeOrder },
  });
}
/** 真 `useAccountMode` 读 HL `userAbstraction` 替身：按 `mocks.mode` 现读。 */
const accountMode = { info: { userAbstraction: () => Promise.resolve(mocks.mode) } };

function reserves(): LendingReserve[] {
  const all = [
    new LendingReserve({
      token: HYPE,
      supplyYearlyRate: "0.1",
      borrowYearlyRate: "0",
      oraclePx: "40",
      ltv: "0.65",
      totalSupplied: "1000",
      totalBorrowed: "0",
    }),
    new LendingReserve({
      token: USDC,
      supplyYearlyRate: "0.05",
      borrowYearlyRate: "0.08",
      oraclePx: "1",
      ltv: "0",
      totalSupplied: "5000",
      totalBorrowed: "2000",
    }),
  ];
  return mocks.hypeDelisted ? all.filter((reserve) => reserve.token !== HYPE) : all;
}

function account(): LendingAccountState {
  return new LendingAccountState([
    { token: HYPE, supplyBasis: "1", supplyValue: "1", borrowBasis: "0", borrowValue: "0" },
    {
      token: USDC,
      supplyBasis: "100",
      supplyValue: "100",
      borrowBasis: mocks.usdcBorrow,
      borrowValue: mocks.usdcBorrow,
    },
  ]);
}

/** 假 Lending runtime：reserves / 账户按 `mocks` 现读（账户读可被拨成失败，摆写后回读失败）。 */
const lendingRuntime = createTestLendingRuntime({
  reserves: () => reserves(),
  accountState: () => {
    mocks.readAccount();
    return mocks.accountReadFails
      ? Promise.reject(new Error("borrowLendUserState failed"))
      : account();
  },
});
const platform = createTestPlatformRuntime();
let queryClient = new QueryClient();

function Host({ initial }: { readonly initial: EarnActionSelection }) {
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(lendingRuntimeSlot, lendingRuntime),
          bindRuntime(platformRuntimeSlot, platform),
          bindRuntime(spotRuntimeSlot, spotRuntime()),
          bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime()),
        ]}
      >
        <TestAccountProvider
          platform={platform}
          account={ADDRESS as Address}
          agent={AGENT as Address}
          signer={signer()}
          accountMode={accountMode}
        >
          <TradingWriteIntentAdapterProvider
            gateKind={mocks.gate as TradingGateKind}
            guard={mocks.guard}
            requestEnableTrading={() => undefined}
            connect={() => undefined}
          >
            <I18nProvider i18n={i18n} defaultComponent={TransDefaultComponent}>
              <EarnActionSheet initial={initial} onExit={mocks.onExit} />
            </I18nProvider>
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 让 React Query 读回 / 写动作提交链（签名 → 分类 → 写后回读 → 回执）在 act 内落地。 */
async function settle() {
  for (let i = 0; i < 5; i += 1) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  }
}

async function render(initial: Partial<EarnActionSelection> = {}): Promise<Root> {
  const renderer = createRoot({ textComponentTypes: ["Text", "Button", "Chip", "Row"] });
  const selection: EarnActionSelection = {
    kind: "supply",
    token: USDC,
    address: ADDRESS,
    ...initial,
  };
  await act(async () => renderer.render(<Host initial={selection} />));
  await settle();
  // spot 账户 feed 经 rAF 合帧落进展示 store（~16ms），余额 / mid 到齐再开始断言。
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 40)));
  return renderer;
}

/** 点确认并等提交链落地。 */
async function confirm(renderer: Root, testID: string) {
  await press(renderer, testID);
  await settle();
}

function balance(token: number, coin: string, available: string): SpotBalanceFields {
  return { coin, token, total: available, hold: "0", entryNtl: "0" };
}

describe("Explore › Earn 写动作 sheet（SIGLA-1048）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    resetLendingRefreshGates();
    mocks.accountReadFails = false;
    mocks.borrowLend.mockResolvedValue(undefined);
    i18n.load("en-US", {});
    i18n.activate("en-US");
    mocks.address = ADDRESS;
    mocks.mode = "default";
    mocks.usdcBorrow = "0";
    setHideBalances(false);
    mocks.gate = "Ready";
    mocks.guard.mockReturnValue(true);
    mocks.spotBalances = [balance(USDC, "USDC", "250"), balance(HYPE, "HYPE", "3")];
    mocks.hypeDelisted = false;
  });

  it("Supply：按 Supply to Earn / Supply to Borrow 分组选资产，标题随角色走", async () => {
    const renderer = await render();

    expect(text(renderer, "earn-supply-title")).toBe("Supply to Earn");
    expect(textContent(get(renderer, "earn-supply-group-quote"))).toContain("Supply to Earn");
    expect(textContent(get(renderer, "earn-supply-group-collateral"))).toContain(
      "Supply to Borrow",
    );
    expect(text(renderer, "earn-supply-available")).toContain("250.00000000 USDC");

    await press(renderer, `earn-supply-asset-${String(HYPE)}`);
    expect(text(renderer, "earn-supply-title")).toBe("Supply to Borrow");
    expect(text(renderer, "earn-supply-available")).toContain("3.00000000 HYPE");
    await act(async () => renderer.unmount());
  });

  it("换到的 token 下线：回落到发起时的 token，表单重挂、不带走为别的 token 输的量", async () => {
    const renderer = await render();
    await press(renderer, `earn-supply-asset-${String(HYPE)}`);
    await type(renderer, "earn-supply-amount", "2");
    expect(amount(renderer, "earn-supply-amount")).toBe("2");

    mocks.hypeDelisted = true;
    // reserves 权威回读（下线后）落进同一缓存。
    await act(() => queryClient.invalidateQueries());
    await act(async () =>
      renderer.render(<Host initial={{ kind: "supply", token: USDC, address: ADDRESS }} />),
    );
    await settle();
    expect(text(renderer, "earn-supply-title")).toBe("Supply to Earn");
    expect(text(renderer, "earn-supply-available")).toContain("250.00000000 USDC");
    expect(amount(renderer, "earn-supply-amount")).toBe("");
    expect(mocks.onExit).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("Supply 校验：超 Spot available 置灰为 Insufficient Funds；超精度的键入被拒；MAX 提交 full", async () => {
    const renderer = await render();

    expect(disabled(renderer, "earn-supply-confirm")).toBe(true);
    await type(renderer, "earn-supply-amount", "300");
    expect(text(renderer, "earn-supply-confirm")).toBe("Insufficient Funds");
    expect(disabled(renderer, "earn-supply-confirm")).toBe(true);

    await type(renderer, "earn-supply-amount", "1.123456789");
    expect(amount(renderer, "earn-supply-amount")).toBe("300");

    await press(renderer, "earn-supply-max");
    // SIGLA-1377：MAX 回填补零到 weiDecimals（USDC 8 位），与 Available 标签精度对齐。
    expect(amount(renderer, "earn-supply-amount")).toBe("250.00000000");
    expect(text(renderer, "earn-supply-confirm")).toBe("Confirm");
    await confirm(renderer, "earn-supply-confirm");
    // MAX 提交 full ⇒ 协议 `amount: null`（由协议精确取尽）。
    expect(mocks.borrowLend).toHaveBeenCalledWith({
      operation: "supply",
      token: USDC,
      amount: null,
    });
    await act(async () => renderer.unmount());
  });

  it("受理：提交中确认键 loading 禁点 → 受理关 sheet 并 toast", async () => {
    const pending = deferred<void>();
    mocks.borrowLend.mockReturnValue(pending.promise);
    const renderer = await render();

    await type(renderer, "earn-supply-amount", "10");
    await confirm(renderer, "earn-supply-confirm");
    expect(mocks.onExit).not.toHaveBeenCalled();

    await act(async () => pending.resolve());
    await settle();
    expect(mocks.onExit).toHaveBeenCalledWith({ kind: "done" });
    expect(mocks.notify).toHaveBeenCalledWith("Supplied USDC", "success");
    await act(async () => renderer.unmount());
  });

  it("被拒：sheet 不关、输入保留、拒单原因落 sheet 内结果行，可原地重试", async () => {
    mocks.borrowLend.mockRejectedValueOnce(
      new L1ActionError("rejected", "Insufficient balance or limits exceeded"),
    );
    const renderer = await render();

    await type(renderer, "earn-supply-amount", "10");
    await confirm(renderer, "earn-supply-confirm");
    expect(mocks.onExit).not.toHaveBeenCalled();
    expect(amount(renderer, "earn-supply-amount")).toBe("10");
    expect(text(renderer, "earn-supply-feedback-error")).toBe(
      "Insufficient balance for this action.",
    );

    await confirm(renderer, "earn-supply-confirm");
    expect(mocks.borrowLend).toHaveBeenCalledTimes(2);
    expect(mocks.onExit).toHaveBeenCalledWith({ kind: "done" });
    await act(async () => renderer.unmount());
  });

  it("结果不明：warning 结果行、不关 sheet；回读失败的受理照常关 sheet 并提示余额可能过期", async () => {
    // 请求已发出但没拿到确定 ack（传输层抛错）⇒ 结果不明。
    mocks.borrowLend.mockRejectedValueOnce(new Error("Failed to fetch"));
    let renderer = await render();
    await type(renderer, "earn-supply-amount", "10");
    await confirm(renderer, "earn-supply-confirm");
    expect(mocks.onExit).not.toHaveBeenCalled();
    expect(text(renderer, "earn-supply-feedback-warning")).toBe(
      "Supply status is unknown. Check authoritative balances.",
    );
    await act(async () => renderer.unmount());

    // 受理，但写后权威回读（账户状态）失败 ⇒ lending.refreshFailed。
    renderer = await render();
    await type(renderer, "earn-supply-amount", "10");
    mocks.accountReadFails = true;
    await confirm(renderer, "earn-supply-confirm");
    expect(mocks.onExit).toHaveBeenCalledWith({ kind: "done" });
    expect(mocks.notify).toHaveBeenCalledWith(
      "Supplied USDC. Balances could not be refreshed and may be out of date.",
      "warning",
    );
    await act(async () => renderer.unmount());
  });

  it("账户级回读挡板（上一笔受理后回读失败，重开 sheet 仍在）：确认锁住，Retry 走 retryRefresh", async () => {
    // 上一张 sheet：受理但写后回读失败 ⇒ 关 sheet，账户被挡板挡住。
    const first = await render();
    await type(first, "earn-supply-amount", "10");
    mocks.accountReadFails = true;
    await confirm(first, "earn-supply-confirm");
    expect(mocks.onExit).toHaveBeenCalledWith({ kind: "done" });
    await act(async () => first.unmount());
    expect(mocks.borrowLend).toHaveBeenCalledTimes(1);

    // 重开：挡板仍在，确认锁住；Retry 重做权威回读（成功即解挡板）。
    const renderer = await render();
    expect(text(renderer, "earn-supply-refresh-blocked-text")).toBe(
      "Balances could not be refreshed and may be out of date.",
    );
    await type(renderer, "earn-supply-amount", "10");
    expect(disabled(renderer, "earn-supply-confirm")).toBe(true);
    mocks.accountReadFails = false;
    mocks.readAccount.mockClear();
    await confirm(renderer, "earn-supply-refresh-blocked-retry");
    expect(mocks.readAccount).toHaveBeenCalled();
    expect(mocks.borrowLend).toHaveBeenCalledTimes(1);
    expect(find(renderer, "earn-supply-refresh-blocked-text")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("签名门：sheet 内确认仍经 Trading Write Intent 门，门没开则不提交", async () => {
    mocks.gate = "NeedsEnableTrading";
    mocks.guard.mockReturnValue(false);
    const renderer = await render();

    await type(renderer, "earn-supply-amount", "10");
    expect(disabled(renderer, "earn-supply-confirm")).toBe(false);
    await confirm(renderer, "earn-supply-confirm");
    expect(mocks.guard).toHaveBeenCalled();
    expect(mocks.borrowLend).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("Withdraw：信息行 Total Supplied / Available to Withdraw，Collateral 带先还款说明", async () => {
    const renderer = await render({ kind: "withdraw", token: HYPE });

    expect(text(renderer, "earn-withdraw-title")).toBe("Withdraw");
    expect(text(renderer, "earn-withdraw-total-supplied")).toContain("1.00000000 HYPE");
    expect(text(renderer, "earn-withdraw-available")).toContain("1.00000000 HYPE");
    expect(textContent(get(renderer, "earn-withdraw-sheet"))).toContain(
      "Repay borrows to withdraw collateral.",
    );

    await type(renderer, "earn-withdraw-amount", "0.5");
    await confirm(renderer, "earn-withdraw-confirm");
    // 手输 ⇒ partial 显式额度。
    expect(mocks.borrowLend).toHaveBeenCalledWith({
      operation: "withdraw",
      token: HYPE,
      amount: "0.5",
    });
    expect(mocks.notify).toHaveBeenCalledWith("Withdrew HYPE", "success");
    await act(async () => renderer.unmount());
  });

  it("Borrow：Quote Reserve 可借，超 Max Borrow 置灰", async () => {
    const renderer = await render({ kind: "borrow", token: USDC });

    expect(text(renderer, "earn-borrow-title")).toBe("Borrow");
    await type(renderer, "earn-borrow-amount", "1000000");
    expect(text(renderer, "earn-borrow-confirm")).toBe("Insufficient Funds");
    expect(disabled(renderer, "earn-borrow-confirm")).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("Hide balances 开：Supply/Withdraw/Borrow/Repay 的信息行全打码（SIGLA-1281）", async () => {
    setHideBalances(true);

    const supply = await render();
    expect(text(supply, "earn-supply-available")).toContain("••••••");
    await act(async () => supply.unmount());

    const withdraw = await render({ kind: "withdraw", token: HYPE });
    expect(text(withdraw, "earn-withdraw-total-supplied")).toContain("••••••");
    expect(text(withdraw, "earn-withdraw-available")).toContain("••••••");
    await act(async () => withdraw.unmount());

    const borrow = await render({ kind: "borrow", token: USDC });
    expect(text(borrow, "earn-borrow-available")).toContain("••••••");
    await act(async () => borrow.unmount());

    mocks.usdcBorrow = "50";
    const repay = await render({ kind: "repay", token: USDC });
    expect(text(repay, "earn-repay-total-borrowed")).toContain("••••••");
    expect(text(repay, "earn-repay-available")).toContain("••••••");
    await act(async () => repay.unmount());

    setHideBalances(false);
    const shown = await render();
    expect(text(shown, "earn-supply-available")).toContain("250.00000000 USDC");
    await act(async () => shown.unmount());
  });

  it("换号：会话绑定发起地址，地址一变即关 sheet", async () => {
    const renderer = await render();
    expect(mocks.onExit).not.toHaveBeenCalled();

    mocks.address = "0x00000000000000000000000000000000000000bb";
    await act(async () =>
      renderer.render(<Host initial={{ kind: "supply", token: USDC, address: ADDRESS }} />),
    );
    // 收起归持有者的守卫（`useEarnActionSheetGuard`，见下方用例）；body 只是不再出表单、也不自己请关。
    expect(mocks.onExit).not.toHaveBeenCalled();
    expect(find(renderer, "earn-supply-sheet")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("换号后才落地的结果：只给「上一个账户」提示，不关别的 sheet", async () => {
    const pending = deferred<void>();
    mocks.borrowLend.mockReturnValue(pending.promise);
    const renderer = await render();
    await type(renderer, "earn-supply-amount", "10");
    await confirm(renderer, "earn-supply-confirm");

    mocks.address = "0x00000000000000000000000000000000000000bb";
    await act(async () =>
      renderer.render(<Host initial={{ kind: "supply", token: USDC, address: ADDRESS }} />),
    );

    await act(async () => pending.resolve());
    await settle();
    // 表单已卸载：落地不再请持有者收起（那时在场的可能是别的 sheet）。
    expect(mocks.onExit).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith(
      "Supply for the previous account completed. Check authoritative balances.",
      "warning",
    );
    await act(async () => renderer.unmount());
  });

  it("Repay：MAX = min(借款, Spot available) 提交 max 档；超额置灰；信息行 Total Borrowed", async () => {
    mocks.usdcBorrow = "50";
    const renderer = await render({ kind: "repay", token: USDC });

    expect(text(renderer, "earn-repay-title")).toBe("Repay");
    expect(textContent(get(renderer, "earn-repay-sheet"))).toContain(
      "Repay borrows from your USDC available balance.",
    );
    expect(text(renderer, "earn-repay-total-borrowed")).toContain("50.00000000 USDC");
    await type(renderer, "earn-repay-amount", "1000");
    expect(text(renderer, "earn-repay-confirm")).toBe("Insufficient Funds");
    expect(disabled(renderer, "earn-repay-confirm")).toBe(true);

    await press(renderer, "earn-repay-max");
    await confirm(renderer, "earn-repay-confirm");
    // MAX 恒为 max 档 ⇒ 协议 `amount: null`（还 min(债务含息, Spot available)）。
    expect(mocks.borrowLend).toHaveBeenCalledWith({
      operation: "repay",
      token: USDC,
      amount: null,
    });
    expect(mocks.notify).toHaveBeenCalledWith("Repaid USDC", "success");
    await act(async () => renderer.unmount());
  });

  it("拒单文案：Agent Wallet 失效讲人话（引导重新授权），不透出协议原文", async () => {
    mocks.borrowLend.mockRejectedValue(
      new L1ActionError("rejected", "Agent wallet 0xabc is invalid."),
    );
    const renderer = await render();

    await type(renderer, "earn-supply-amount", "10");
    await confirm(renderer, "earn-supply-confirm");
    expect(text(renderer, "earn-supply-feedback-error")).toBe(
      "Your trading agent is no longer valid. Re-authorize to continue.",
    );
    await act(async () => renderer.unmount());
  });

  it("Portfolio Margin 还款：受理关 sheet 并 toast；滑点零成交留 sheet、结果行 + 去现货手动换", async () => {
    mocks.mode = "portfolioMargin";
    mocks.usdcBorrow = "50";
    // 还 20 USDC：卖 0.8 HYPE（mid 25），IOC 全成。
    mocks.exchangeOrder.mockResolvedValueOnce({
      status: "ok",
      response: {
        type: "order",
        data: { statuses: [{ filled: { totalSz: "0.8", avgPx: "25", oid: 1 } }] },
      },
    });
    let renderer = await render({ kind: "portfolioMarginRepay", token: USDC });
    await type(renderer, "earn-pm-repay-amount", "20");
    await confirm(renderer, "earn-pm-repay-submit");
    expect(mocks.exchangeOrder).toHaveBeenCalledTimes(1);
    expect(mocks.onExit).toHaveBeenCalledWith({ kind: "done" });
    expect(mocks.notify).toHaveBeenCalledWith("Repaid USDC by selling HYPE", "success");
    await act(async () => renderer.unmount());

    vi.clearAllMocks();
    // 第一档就越过保护限价 ⇒ 零成交（HL 逐单 status 原文）。
    mocks.exchangeOrder.mockResolvedValueOnce({
      status: "ok",
      response: {
        type: "order",
        data: {
          statuses: [
            {
              error: "Order could not immediately match against any resting orders. asset=10107",
            },
          ],
        },
      },
    });
    renderer = await render({ kind: "portfolioMarginRepay", token: USDC });
    await type(renderer, "earn-pm-repay-amount", "20");
    await confirm(renderer, "earn-pm-repay-submit");
    expect(mocks.onExit).not.toHaveBeenCalled();
    expect(text(renderer, "earn-pm-repay-feedback-error")).toBe("Slippage is too high.");
    await press(renderer, "earn-pm-repay-manual-swap");
    // 去现货手动换：交给持有者，原生关闭完成后才导航（导航断言见 EarnTab 用例）。
    expect(mocks.onExit).toHaveBeenCalledTimes(1);
    expect(mocks.onExit).toHaveBeenCalledWith({ kind: "openMarket", locator: "HYPE/USDC" });
    await act(async () => renderer.unmount());
  });

  it("Portfolio Margin 还款：有借款时走卖币还款 sheet，无可卖资产给原因且 Repay 置灰", async () => {
    mocks.mode = "portfolioMargin";
    mocks.usdcBorrow = "50";
    // 除债务币外没有任何 spot 余额 ⇒ 无可卖资产。
    mocks.spotBalances = [balance(USDC, "USDC", "250")];
    const renderer = await render({ kind: "portfolioMarginRepay", token: USDC });

    expect(text(renderer, "earn-pm-repay-title")).toBe("Repay");
    expect(text(renderer, "earn-pm-repay-blocker")).toBe(
      "No spot asset can be sold to repay this borrow.",
    );
    expect(disabled(renderer, "earn-pm-repay-submit")).toBe(true);
    expect(mocks.onExit).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("Portfolio Margin 还款：Hide balances 开时 Available Balance 行打码（SIGLA-1281）", async () => {
    mocks.mode = "portfolioMargin";
    mocks.usdcBorrow = "50";
    // 可卖 HYPE 1.5 ⇒ Available Balance 行在场。
    mocks.spotBalances = [balance(USDC, "USDC", "250"), balance(HYPE, "HYPE", "1.5")];
    setHideBalances(true);
    const renderer = await render({ kind: "portfolioMarginRepay", token: USDC });

    expect(text(renderer, "earn-pm-repay-available")).toContain("••••••");
    await act(async () => renderer.unmount());
    setHideBalances(false);
  });

  it("所选 token 已不在候选里（PM 无借款可还）⇒ body 不出表单；持有者守卫按取消收起", async () => {
    mocks.mode = "portfolioMargin";
    const renderer = await render({ kind: "portfolioMarginRepay", token: USDC });
    expect(find(renderer, "earn-pm-repay-submit")).toHaveLength(0);
    expect(mocks.onExit).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());

    const cancel = vi.fn();
    const subject: EarnActionSelection = {
      kind: "portfolioMarginRepay",
      token: USDC,
      address: ADDRESS,
    };
    function Guarded() {
      useEarnActionSheetGuard(
        { subject, present: vi.fn(), controller: { present: vi.fn(), confirm: vi.fn(), cancel } },
        { address: ADDRESS, candidates: emptyCandidates },
      );
      return null;
    }
    const guard = createRoot();
    await act(async () => guard.render(<Guarded />));
    expect(cancel).toHaveBeenCalledTimes(1);
    await act(async () => guard.unmount());
  });
});
