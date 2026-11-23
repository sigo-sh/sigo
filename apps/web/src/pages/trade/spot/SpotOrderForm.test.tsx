// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider as RealTradingWriteIntentProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, L1ActionError } from "@sigla/shared-kernel";
import { spotRuntimeSlot } from "@sigla/spot";
import {
  createSpotTicketExecutor,
  createTestSpotRuntime,
  seedSpotOrderDraft,
  selectSpotMarket,
  SpotMarket,
} from "@sigla/spot/testing";
import { BALANCE_MASK } from "@sigla/trade-settings";

import { bindPlatformRuntime } from "@/boot/platformRuntime";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { SpotOrderForm } from "./SpotOrderForm";
import { SpotOrderTicketContextBoundary } from "./SpotOrderTicketContext";
import { SpotOrderTicketTestProvider } from "./SpotOrderTicketContext.fixture";

const GATE_MASTER = asAddress("0x1111111111111111111111111111111111111111");
const GATE_AGENT = asAddress("0x2222222222222222222222222222222222222222");

const toastError = vi.hoisted(() => vi.fn());
const { chaseStartMock, presentedToasts } = vi.hoisted(() => ({
  chaseStartMock: vi.fn(),
  /** 回执呈现落的 toast（success / warning / error 全收；点击期拦截 toast 另由 `toastError` 断言）。 */
  presentedToasts: [] as Array<{ readonly tone: string; readonly message: string }>,
}));

const requestEnableTrading = vi.fn();
const guard = vi.fn(() => false);
const sign = vi.fn();
const submitOrder = vi.fn();
const submitScale = vi.fn();
const submitTwap = vi.fn();
const confirmBeforeOrder = vi.fn();
const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: false,
  isStrict: false,
});
const ethMarket = new SpotMarket({
  name: "ETH",
  tokenIdx: 151,
  assetIndex: 1036,
  wsCoin: "@1036",
  szDecimals: 4,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000002",
  isCanonical: false,
  isStrict: false,
});
let orderType = "limit";
let draftSide: "buy" | "sell" = "buy";
let draftPrice = "";
let draftSize = "1";
let draftTif: "Gtc" | "Ioc" | "Alo" = "Gtc";
let twapDraftHours = "";
let twapDraftMinutes = "";
let twapRandomize = false;
let walletReady = false;
let repoReady = true;
let chaseSessions: Array<{
  readonly status: "active";
  readonly side: "buy";
  readonly market: SpotMarket;
}> = [];
let activeMarket: SpotMarket | null = null;
let orderBookSnapshot: {
  readonly bids: ReadonlyArray<{ readonly px: string }>;
  readonly asks: ReadonlyArray<{ readonly px: string }>;
} | null = null;
let chaseRunnerEnabled = false;
let balances: Array<{ readonly coin: string; readonly available: BigNumber }> = [];

const privacy = vi.hoisted(() => ({ maskBalances: false }));

vi.mock("@/account", () => ({
  OnboardingGateCTA: ({ onPress }: { onPress: () => void }) => (
    <button type="button" data-testid="enable-trading" onClick={onPress}>
      Enable Trading
    </button>
  ),
  useMaskBalances: () => privacy.maskBalances,
}));

vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useConfirmBeforeOrder: () => confirmBeforeOrder(),
  useMaxSlippageBps: () => 800,
}));

vi.mock("@sigla/uikit/ui/sonner", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/uikit/ui/sonner")>()),
  toast: {
    loading: () => "loading-toast",
    error: (...args: [message: string, options?: unknown]) => {
      toastError(...args);
      presentedToasts.push({ tone: "error", message: args[0] });
    },
    warning: (message: string) => presentedToasts.push({ tone: "warning", message }),
    success: (message: string) => presentedToasts.push({ tone: "success", message }),
  },
}));

vi.mock("./order/SpotSideToggle", () => ({ SpotSideToggle: () => null }));
vi.mock("./order/SpotOrderTypeTabs", () => ({ SpotOrderTypeTabs: () => null }));
vi.mock("./order/SpotPriceInput", () => ({ SpotPriceInput: () => null }));
vi.mock("./order/SpotSizeInput", () => ({ SpotSizeInput: () => null }));
vi.mock("./order/SpotOrderFooter", () => ({ SpotOrderFooter: () => null }));
vi.mock("./order/SpotTwapSummary", () => ({ SpotTwapSummary: () => null }));
vi.mock("./SpotOrderConfirmDialog", () => ({
  SpotOrderConfirmDialog: ({
    confirmation,
    state,
    onConfirm,
    onOpenChange,
  }: {
    confirmation: {
      side: string;
      size: string;
      order: { kind: string; price?: string };
    } | null;
    state: string;
    onConfirm: () => void;
    onOpenChange: (open: boolean) => void;
  }) =>
    confirmation ? (
      <div
        data-testid="spot-confirm-stub"
        data-price={confirmation.order.price}
        data-side={confirmation.side}
        data-size={confirmation.size}
        data-state={state}
      >
        <button
          type="button"
          data-testid="spot-confirm-submit"
          disabled={state === "unknown"}
          onClick={onConfirm}
        >
          Confirm
        </button>
        <button type="button" data-testid="spot-confirm-cancel" onClick={() => onOpenChange(false)}>
          Cancel
        </button>
      </div>
    ) : null,
}));

beforeEach(() => {
  orderType = "limit";
  draftSide = "buy";
  draftPrice = "";
  draftSize = "1";
  draftTif = "Gtc";
  twapDraftHours = "";
  twapDraftMinutes = "";
  twapRandomize = false;
  walletReady = false;
  repoReady = true;
  chaseSessions = [];
  activeMarket = null;
  orderBookSnapshot = null;
  chaseRunnerEnabled = false;
  balances = [];
  confirmBeforeOrder.mockReturnValue(true);
  presentedToasts.length = 0;
  guard.mockReturnValue(true);
  submitOrder.mockResolvedValue({ status: "resting" });
  submitScale.mockResolvedValue({ kind: "scale", outcome: "accepted", results: [] });
  submitTwap.mockResolvedValue({ kind: "twap", status: "running", twapId: 4242 });
});

// 提交编排与回执分类走 spot 内核真实现（ADR-0187）；只把写口（repo / runner）换成桩。
const { execute: executeTicket } = createSpotTicketExecutor({
  repo: {
    submitOrder: (...args: unknown[]) => submitOrder(...args),
    submitScale: (...args: unknown[]) => submitScale(...args),
    submitTwap: (...args: unknown[]) => submitTwap(...args),
    signerAddress: () => Promise.resolve(GATE_AGENT),
  } as unknown as Parameters<typeof createSpotTicketExecutor>[0]["repo"],
  runner: { start: (...args: unknown[]) => chaseStartMock(...args) } as never,
  readAuthority: () => Promise.resolve({ status: "unknown" }),
  isOnline: () => true,
});

function FormUnderTest() {
  const base = balances.find((balance) => balance.coin === (activeMarket?.name ?? market.name));
  const quote = balances.find((balance) => balance.coin === (activeMarket?.quote ?? market.quote));
  const bbo =
    orderBookSnapshot === null
      ? undefined
      : {
          bid: new BigNumber(orderBookSnapshot.bids[0]?.px ?? ""),
          ask: new BigNumber(orderBookSnapshot.asks[0]?.px ?? ""),
        };
  return (
    <SpotOrderTicketTestProvider
      market={activeMarket ?? market}
      input={{
        availableBase: base?.available ?? new BigNumber(0),
        availableQuote: quote?.available ?? new BigNumber(0),
        hasAvailableBase: base !== undefined,
        hasAvailableQuote: quote !== undefined,
        mid: "20",
        ...(bbo ? { bbo } : {}),
        chase: { bbo, sessions: chaseSessions, otherActiveCount: 0 },
      }}
      execute={executeTicket}
      isWriterReady={orderType === "chase" ? chaseRunnerEnabled : repoReady}
    >
      <SpotOrderForm />
    </SpotOrderTicketTestProvider>
  );
}

// 成品写动作读的是 account 的**真** provider：门必须是真的（裸 stub 只复刻形状不复刻规则）。
// 会话经 `@sigla/account/testing` 摆，门态由 `walletReady` 驱动的真实 SessionState 产出；
// 预置 signer 的写口全接 `sign`，断言「不签名」即断它未被调。
function TradingGateHarness({ children }: { children: ReactNode }) {
  const state = walletReady
    ? {
        kind: "Ready" as const,
        masterAddress: GATE_MASTER,
        agentAddress: GATE_AGENT,
        builderFeeApprovedTenthsOfBp: 5,
      }
    : {
        kind: "NeedsApproval" as const,
        masterAddress: GATE_MASTER,
        missing: ["builderFee" as const],
        agentAddress: GATE_AGENT,
      };
  return (
    <TestAccountProvider
      account={GATE_MASTER}
      agent={GATE_AGENT}
      state={state}
      signer={createTestTradingSigner({
        accountAddress: GATE_MASTER,
        agentAddress: GATE_AGENT,
        dispatchL1: { dispatch: sign },
        exchange: { order: sign },
      })}
    >
      <RealTradingWriteIntentProvider renderExplainer={() => null}>
        {children}
      </RealTradingWriteIntentProvider>
    </TestAccountProvider>
  );
}

/**
 * 表单读的活跃市场走真 `useActiveSpotMarket` + fake spot runtime：`activeMarket` 摆进元数据并选中，
 * 为 null 时元数据为空（市场未解析）。等元数据查询落地再交给用例，免得首帧断言撞上过渡态。
 */
async function renderForm() {
  seedSpotOrderDraft(
    {
      side: draftSide,
      orderType: orderType as "limit" | "market" | "scale" | "twap" | "chase",
      orderBasis: "size",
      sizeInput: draftSize,
      valueInput: "",
      price: draftPrice,
      tif: draftTif,
      scaleTif: "Gtc",
      scaleStartPrice: orderType === "scale" ? "10" : "",
      scaleEndPrice: orderType === "scale" ? "12" : "",
      scaleTotalOrders: orderType === "scale" ? "3" : "",
      scaleSizeSkew: "1",
      twapRunningHours: twapDraftHours,
      twapRunningMinutes: twapDraftMinutes,
      twapRandomize,
    },
    (activeMarket ?? market).wsCoin,
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const spotRuntime = createTestSpotRuntime({ markets: activeMarket ? [activeMarket] : [] });
  if (activeMarket) selectSpotMarket(activeMarket.displayName);
  // 每次重渲给新元素（同一套 provider 实例），让 FormUnderTest 重读模块级摆设。
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [bindPlatformRuntime(), bindRuntime(spotRuntimeSlot, spotRuntime)]}
      >
        <TradingGateHarness>
          <FormUnderTest />
        </TradingGateHarness>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  const view = render(tree());
  await waitFor(() =>
    expect(queryClient.getQueryState(["spot", "markets", "testnet"])?.status).toBe("success"),
  );
  return { ...view, rerender: () => view.rerender(tree()) };
}

afterEach(async () => {
  await act(async () => undefined);
  cleanup();
  privacy.maskBalances = false;
  localStorage.clear();
  vi.clearAllMocks();
});

describe("SpotOrderForm trading write intent", () => {
  it("spot market 尚未解析时保持加载壳，不触发 strict context 崩溃", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindPlatformRuntime(),
            bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
          ]}
        >
          <TradingGateHarness>
            <SpotOrderTicketContextBoundary value={null}>
              <SpotOrderForm />
            </SpotOrderTicketContextBoundary>
          </TradingGateHarness>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("spot-order-form-loading")).toBeTruthy();
  });

  it("NeedsEnableTrading 只暴露统一说明入口，不进入普通下单 mutation / signing / network", async () => {
    await renderForm();

    expect(screen.queryByRole("button", { name: /Buy|Sell/ })).toBeNull();
    fireEvent.click(screen.getByTestId("enable-trading"));

    // CTA 经 placeOrder.run() 进入真实 provider 的统一门，不触碰壳侧裸 gate stub。
    expect(guard).not.toHaveBeenCalled();
    expect(requestEnableTrading).not.toHaveBeenCalled();
    expect(submitOrder).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });

  it("Chase 买侧输入距离后展示由 spot bid 实时折算的 Max Bid", async () => {
    orderType = "chase";
    activeMarket = market;
    orderBookSnapshot = { bids: [{ px: "10" }], asks: [{ px: "10.2" }] };
    await renderForm();

    fireEvent.click(screen.getByTestId("chase-distance-toggle"));
    fireEvent.change(screen.getByTestId("chase-distance-input"), { target: { value: "1" } });

    expect(screen.getByTestId("chase-boundary-preview").textContent).toBe("Max Bid 10.100");
  });

  it("Chase 缺少 BBO 时不展示边界价", async () => {
    orderType = "chase";
    activeMarket = market;
    await renderForm();

    fireEvent.click(screen.getByTestId("chase-distance-toggle"));
    fireEvent.change(screen.getByTestId("chase-distance-input"), { target: { value: "1" } });

    expect(screen.queryByTestId("chase-boundary-preview")).toBeNull();
  });

  it("Chase 当前价格按 spot market 展示精度保留尾零", async () => {
    orderType = "chase";
    activeMarket = ethMarket;
    orderBookSnapshot = { bids: [{ px: "1897" }], asks: [{ px: "1897.1" }] };

    await renderForm();

    expect(screen.getByTestId("spot-chase-price-display").textContent).toBe("1,897.0");
  });

  it("Chase 启动成功 toast 使用官方文案", async () => {
    orderType = "chase";
    walletReady = true;
    activeMarket = ethMarket;
    orderBookSnapshot = { bids: [{ px: "1897" }], asks: [{ px: "1897.1" }] };
    chaseRunnerEnabled = true;
    balances = [
      { coin: "USDC", available: new BigNumber("10000") },
      { coin: "ETH", available: new BigNumber("10") },
    ];
    guard.mockReturnValue(true);
    chaseStartMock.mockResolvedValue("chase-spot-1");

    await renderForm();
    fireEvent.click(screen.getByTestId("submit-order"));
    await vi.waitFor(() => expect(screen.getByTestId("spot-confirm-stub")).toBeTruthy());
    await act(async () => {
      await act(async () => fireEvent.click(screen.getByTestId("spot-confirm-submit")));
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(chaseStartMock).toHaveBeenCalledTimes(1));
    expect(presentedToasts[0]).toEqual({
      tone: "success",
      message: "Chase order placed.",
    });
  });

  it("Chase startup pending/unknown 时不落成功 toast，权威成功后才落一次", async () => {
    orderType = "chase";
    walletReady = true;
    activeMarket = ethMarket;
    orderBookSnapshot = { bids: [{ px: "1897" }], asks: [{ px: "1897.1" }] };
    chaseRunnerEnabled = true;
    balances = [
      { coin: "USDC", available: new BigNumber("10000") },
      { coin: "ETH", available: new BigNumber("10") },
    ];
    let acceptStartup: ((chaseId: string) => void) | undefined;
    chaseStartMock.mockReturnValue(
      new Promise<string>((resolve) => {
        acceptStartup = resolve;
      }),
    );

    await renderForm();
    fireEvent.click(screen.getByTestId("submit-order"));
    await vi.waitFor(() => expect(screen.getByTestId("spot-confirm-stub")).toBeTruthy());
    await act(async () => fireEvent.click(screen.getByTestId("spot-confirm-submit")));
    await vi.waitFor(() => expect(chaseStartMock).toHaveBeenCalledOnce());

    expect(presentedToasts).toEqual([]);

    await act(async () => {
      acceptStartup?.("chase-spot-authoritative");
    });
    await vi.waitFor(() => expect(presentedToasts).toHaveLength(1));
    expect(presentedToasts[0]).toEqual({
      tone: "success",
      message: "Chase order placed.",
    });
  });

  it("Chase startup failed 时不落成功 toast", async () => {
    orderType = "chase";
    walletReady = true;
    activeMarket = ethMarket;
    orderBookSnapshot = { bids: [{ px: "1897" }], asks: [{ px: "1897.1" }] };
    chaseRunnerEnabled = true;
    balances = [
      { coin: "USDC", available: new BigNumber("10000") },
      { coin: "ETH", available: new BigNumber("10") },
    ];
    chaseStartMock.mockRejectedValue(new L1ActionError("rejected", "429 Too Many Requests - null"));

    await renderForm();
    fireEvent.click(screen.getByTestId("submit-order"));
    await vi.waitFor(() => expect(screen.getByTestId("spot-confirm-stub")).toBeTruthy());
    await act(async () => fireEvent.click(screen.getByTestId("spot-confirm-submit")));
    await vi.waitFor(() => expect(chaseStartMock).toHaveBeenCalledOnce());
    await act(async () => Promise.resolve());

    await vi.waitFor(() =>
      expect(presentedToasts).toEqual([{ tone: "error", message: "Rate limited" }]),
    );
  });

  it("Chase 断连时仍即时校验 5% 距离且连接后结果不变", async () => {
    orderType = "chase";
    activeMarket = market;
    orderBookSnapshot = { bids: [{ px: "10" }], asks: [{ px: "10.2" }] };
    const view = await renderForm();
    fireEvent.click(screen.getByTestId("chase-distance-toggle"));
    fireEvent.change(screen.getByTestId("chase-distance-input"), { target: { value: "6" } });

    const message = "Max Chase Distance cannot exceed 5% of the current price.";
    expect(screen.getByTestId("chase-distance-input").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText(message)).toBeTruthy();

    walletReady = true;
    view.rerender();
    expect(screen.getByTestId("chase-distance-input").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText(message)).toBeTruthy();
  });

  // SIGLA-1315：距离 0（非正）按官方口径视为无上限，不再是非法输入。
  it("Chase 非正距离按无上限放行，不标红", async () => {
    orderType = "chase";
    activeMarket = market;
    orderBookSnapshot = { bids: [{ px: "10" }], asks: [{ px: "10.2" }] };
    await renderForm();
    fireEvent.click(screen.getByTestId("chase-distance-toggle"));
    fireEvent.change(screen.getByTestId("chase-distance-input"), {
      target: { value: "0" },
    });

    expect(screen.getByTestId("chase-distance-input").getAttribute("aria-invalid")).not.toBe(
      "true",
    );
    expect(screen.queryByText("Something went wrong with your order.")).toBeNull();
  });

  it("Chase 生命周期 blocker 在操作按钮上方逐条展示且不标红 Distance", async () => {
    orderType = "chase";
    walletReady = true;
    activeMarket = market;
    orderBookSnapshot = { bids: [{ px: "10" }], asks: [{ px: "10.2" }] };
    chaseSessions = Array.from({ length: 5 }, () => ({
      status: "active" as const,
      side: "buy" as const,
      market,
    }));
    await renderForm();
    fireEvent.click(screen.getByTestId("chase-distance-toggle"));
    fireEvent.change(screen.getByTestId("chase-distance-input"), { target: { value: "1" } });

    const input = screen.getByTestId("chase-distance-input");
    const activeLimit = screen.getByText("Maximum number of active chase orders is 5.");
    const duplicate = screen.getByText(
      "A chase order is already active for this market and direction.",
    );
    const submit = screen.getByRole("button", { name: "Place Order" });
    expect(input.getAttribute("aria-invalid")).not.toBe("true");
    expect(activeLimit.compareDocumentPosition(submit)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(duplicate.compareDocumentPosition(submit)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});

// SIGLA-1315：Chase 三类阻断态点击时必须兑现 ADR-0107 B3 的「亮主原因」——官方点击期一律 toast
// 拦截（2026-10-10 抓取 `app.hyperliquid-testnet.xyz` 缓存的 `en-US` locale 包），不发 `/exchange`。
describe("SpotOrderForm Chase 阻断态点击 toast（SIGLA-1315）", () => {
  beforeEach(() => {
    orderType = "chase";
    walletReady = true;
    chaseRunnerEnabled = true;
    activeMarket = market;
    orderBookSnapshot = { bids: [{ px: "10" }], asks: [{ px: "10.2" }] };
    balances = [
      { coin: "USDC", available: new BigNumber("10000") },
      { coin: "HYPE", available: new BigNumber("10") },
    ];
  });

  it("活跃 Chase 达上限 → 点击 toast 拦截，不进确认、不发起 chase", async () => {
    chaseSessions = Array.from({ length: 5 }, () => ({
      status: "active" as const,
      side: "buy" as const,
      market,
    }));
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledExactlyOnceWith(
        "Maximum number of active chase orders is 5.",
      ),
    );
    expect(screen.queryByTestId("spot-confirm-stub")).toBeNull();
    expect(chaseStartMock).not.toHaveBeenCalled();
  });

  it("同市场同向已有追价单 → 点击 toast 拦截，不进确认、不发起 chase", async () => {
    chaseSessions = [{ status: "active" as const, side: "buy" as const, market }];
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledExactlyOnceWith(
        "A chase order is already active for this market and direction.",
      ),
    );
    expect(screen.queryByTestId("spot-confirm-stub")).toBeNull();
    expect(chaseStartMock).not.toHaveBeenCalled();
  });

  it("距离超 5% → 点击 toast 拦截，不进确认、不发起 chase", async () => {
    await renderForm();
    fireEvent.click(screen.getByTestId("chase-distance-toggle"));
    fireEvent.change(screen.getByTestId("chase-distance-input"), { target: { value: "6" } });

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledExactlyOnceWith(
        "Max Chase Distance cannot exceed 5% of the current price.",
      ),
    );
    expect(screen.queryByTestId("spot-confirm-stub")).toBeNull();
    expect(chaseStartMock).not.toHaveBeenCalled();
  });
});

describe("SpotOrderForm order confirmation", () => {
  const firstVars = {
    kind: "limit" as const,
    market,
    side: "buy" as const,
    size: "0.60",
    price: "20",
    tif: "Gtc" as const,
  };

  beforeEach(() => {
    walletReady = true;
    activeMarket = market;
    draftPrice = "20";
    draftSize = firstVars.size;
    balances = [
      { coin: "USDC", available: new BigNumber("1000") },
      { coin: "HYPE", available: new BigNumber("10") },
    ];
  });

  it("确认开启时只打开确认框，取消不提交", async () => {
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));
    expect(screen.getByTestId("spot-confirm-stub")).toBeTruthy();
    expect(submitOrder).not.toHaveBeenCalled();

    await act(async () => fireEvent.click(screen.getByTestId("spot-confirm-cancel")));
    expect(screen.queryByTestId("spot-confirm-stub")).toBeNull();
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it("市价单确认开启时同样只打开确认框", async () => {
    orderType = "market";
    draftPrice = "";
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    expect(screen.getByTestId("spot-confirm-stub")).toBeTruthy();
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it("确认期间改变意图使原确认失效", async () => {
    const view = await renderForm();
    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    act(() => {
      seedSpotOrderDraft({
        side: "sell",
        orderType: "limit",
        orderBasis: "size",
        sizeInput: "1.25",
        price: "21",
      });
    });
    view.rerender();
    expect(screen.getByTestId("spot-confirm-stub").dataset).toMatchObject({
      price: "20",
      side: "buy",
      size: "0.6",
    });

    fireEvent.click(screen.getByTestId("spot-confirm-submit"));
    fireEvent.click(screen.getByTestId("spot-confirm-submit"));

    await act(async () => undefined);
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it("确认关闭时直接提交", async () => {
    confirmBeforeOrder.mockReturnValue(false);
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    await waitFor(() => expect(submitOrder).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("spot-confirm-stub")).toBeNull();
  });

  // SIGLA-1318：spot Chase 曾绕过「下单前确认」特例直接提交，须与其它 order type 同口径吃设置。
  it("Chase 确认开启时先弹确认框，确认后才启动追价", async () => {
    orderType = "chase";
    draftSize = "5";
    chaseRunnerEnabled = true;
    orderBookSnapshot = { bids: [{ px: "10" }], asks: [{ px: "10.2" }] };
    chaseStartMock.mockResolvedValue("chase-spot-confirm-1");
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));
    await waitFor(() => expect(screen.getByTestId("spot-confirm-stub")).toBeTruthy());
    expect(chaseStartMock).not.toHaveBeenCalled();

    await act(async () => fireEvent.click(screen.getByTestId("spot-confirm-submit")));
    await waitFor(() => expect(chaseStartMock).toHaveBeenCalledTimes(1));
  });

  it("Chase 确认关闭时直接启动追价，不弹确认框", async () => {
    confirmBeforeOrder.mockReturnValue(false);
    orderType = "chase";
    draftSize = "5";
    chaseRunnerEnabled = true;
    orderBookSnapshot = { bids: [{ px: "10" }], asks: [{ px: "10.2" }] };
    chaseStartMock.mockResolvedValue("chase-spot-confirm-2");
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    await waitFor(() => expect(chaseStartMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId("spot-confirm-stub")).toBeNull();
  });

  // SIGLA-1101：spot 拒单与 perps 走同一套拒单映射——IOC 未成交 → 官方文案，未知拒单剥 asset= 原文兜底。
  it.each([
    {
      label: "IOC 未成交映射官方文案",
      error: "Order could not immediately match against any resting orders. asset=10000",
      toast: "Order could not match against any resting orders. Consider increasing max slippage.",
    },
    {
      label: "ALO/post-only 穿价被拒剥 bbo 尾巴后补句点（SIGLA-1266）",
      error: "Post only order would have immediately matched, bbo was 4.5795@4.6252. asset=10000",
      toast: "Post only order would have immediately matched.",
    },
  ])("限价拒单 toast：$label", async ({ error, toast }) => {
    confirmBeforeOrder.mockReturnValue(false);
    submitOrder.mockResolvedValue({ status: "error", error });
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    await waitFor(() => expect(presentedToasts).toHaveLength(1));
    expect(presentedToasts[0]).toEqual({ tone: "error", message: toast });
  });

  it("Scale 整批拒单逐条剥 asset= 再拼接", async () => {
    orderType = "scale";
    draftSize = "3";
    confirmBeforeOrder.mockReturnValue(false);
    submitScale.mockResolvedValue({
      kind: "scale",
      outcome: "rejected",
      results: [
        {
          index: 0,
          price: "10",
          size: "1",
          status: "error",
          error: "Insufficient spot balance asset=10000",
        },
        {
          index: 1,
          price: "11",
          size: "1",
          status: "error",
          error: "Insufficient spot balance asset=10001",
        },
        {
          index: 2,
          price: "12",
          size: "1",
          status: "error",
          error: "Order could not immediately match against any resting orders. asset=10000",
        },
      ],
    });
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    await waitFor(() => expect(presentedToasts).toHaveLength(1));
    expect(presentedToasts[0]).toEqual({
      tone: "error",
      message:
        "Insufficient spot balance; Order could not match against any resting orders. Consider increasing max slippage.",
    });
  });

  it("Scale 最终确认只触发一次 bulk placement", async () => {
    orderType = "scale";
    draftSize = "3";
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));
    fireEvent.click(screen.getByTestId("spot-confirm-submit"));
    fireEvent.click(screen.getByTestId("spot-confirm-submit"));

    await waitFor(() => expect(submitScale).toHaveBeenCalledTimes(1));
    expect(submitOrder).not.toHaveBeenCalled();
    expect(submitScale).toHaveBeenCalledWith(
      market,
      expect.objectContaining({
        side: "buy",
        size: "3",
        startPrice: "10",
        endPrice: "12",
        totalOrders: "3",
        sizeSkew: "1",
        tif: "Gtc",
      }),
    );
  });

  it("Scale ambiguous 后确认态变 unknown，禁止再次 bulk placement", async () => {
    orderType = "scale";
    draftSize = "3";
    // 真恢复路径按 cloid 逐腿复核；权威查询仍不明 ⇒ 回执保持 unknown。
    submitScale.mockResolvedValue({
      kind: "scale",
      outcome: "unknown",
      results: [
        {
          index: 0,
          cloid: "0x00000000000000000000000000000001",
          price: "10",
          size: "1",
          status: "unknown",
        },
      ],
    });
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));
    fireEvent.click(screen.getByTestId("spot-confirm-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("spot-confirm-stub").dataset["state"]).toBe("unknown");
    });
    expect((screen.getByTestId("spot-confirm-submit") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("spot-confirm-submit"));
    expect(submitScale).toHaveBeenCalledOnce();
  });

  it("TWAP 单次确认后只提交一次 twapOrder（pending 期间禁重复确认）", async () => {
    orderType = "twap";
    walletReady = true;
    // mid 20 × 6 = 120 USDC ≥ TWAP 最小名义额 100（SIGLA-1131）
    draftSize = "6";
    twapDraftMinutes = "30";
    twapRandomize = true;
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));
    fireEvent.click(screen.getByTestId("spot-confirm-submit"));
    fireEvent.click(screen.getByTestId("spot-confirm-submit"));

    await waitFor(() => expect(submitTwap).toHaveBeenCalledTimes(1));
    expect(submitOrder).not.toHaveBeenCalled();
    expect(submitTwap).toHaveBeenCalledWith(market, {
      side: "buy",
      size: "6",
      minutes: 30,
      randomize: true,
    });
  });

  it("TWAP 传输结果不明后停在 unknown，不给再次提交（无 cloid，重发会开出第二条）", async () => {
    orderType = "twap";
    walletReady = true;
    // mid 20 × 6 = 120 USDC ≥ TWAP 最小名义额 100（SIGLA-1131）
    draftSize = "6";
    twapDraftMinutes = "30";
    submitTwap.mockResolvedValue({ kind: "twap", status: "unknown", error: "socket hang up" });
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));
    fireEvent.click(screen.getByTestId("spot-confirm-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("spot-confirm-stub").dataset["state"]).toBe("unknown");
    });
    expect((screen.getByTestId("spot-confirm-submit") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("spot-confirm-submit"));
    expect(submitTwap).toHaveBeenCalledOnce();
  });

  // ADR-0107 Addendum B3：可尝试的原因不置灰；点下单 = 提交尝试，聚焦时长组、不进提交。
  it("TWAP 时长越界时按钮可点、不印 inline 报错，点击聚焦时长且不进提交", async () => {
    orderType = "twap";
    walletReady = true;
    draftSize = "3";
    twapDraftMinutes = "4";
    await renderForm();

    const submit = screen.getByRole("button", { name: "Place Order" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    expect(screen.queryByText(/must be between/)).toBeNull();
    fireEvent.click(submit);
    await waitFor(() =>
      expect(document.activeElement?.closest("[data-testid='spot-twap-fields']")).not.toBeNull(),
    );
    expect(screen.queryByText(/must be between/)).toBeNull();
    expect(submitTwap).not.toHaveBeenCalled();
  });

  // SIGLA-1131：TWAP 总名义额 < 100 USDC，输入期静默，点下单亮表单级原因、不进确认、不发请求。
  it("TWAP 名义额 < 100 USDC：输入期不提示，点击亮原因且不进确认 / 不提交", async () => {
    orderType = "twap";
    walletReady = true;
    draftSize = "3"; // mid 20 × 3 = 60 USDC
    twapDraftMinutes = "30";
    await renderForm();

    expect(screen.queryByText("TWAP order must have minimum value of 100 USDC.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    expect(
      await screen.findByText("TWAP order must have minimum value of 100 USDC."),
    ).not.toBeNull();
    expect(screen.queryByTestId("spot-confirm-submit")).toBeNull();
    expect(submitTwap).not.toHaveBeenCalled();
  });

  // SIGLA-1092：余额不足对齐官方——按钮文案 `Insufficient Balance`、不置灰，点击不进确认、不 toast。
  it.each([
    { label: "市价买入超 USDC 可用", type: "market", side: "buy", size: "100", price: "" },
    { label: "市价卖出超持仓", type: "market", side: "sell", size: "20", price: "" },
    { label: "限价买入超 USDC 可用", type: "limit", side: "buy", size: "60", price: "20" },
    { label: "限价卖出超持仓", type: "limit", side: "sell", size: "11", price: "20" },
    { label: "TWAP 买入超 USDC 可用", type: "twap", side: "buy", size: "100", price: "" },
  ] as const)(
    "$label → 按钮 Insufficient Balance，点击不提交",
    async ({ type, side, size, price }) => {
      orderType = type;
      draftSide = side;
      draftPrice = price;
      draftSize = size;
      twapDraftMinutes = "30";
      await renderForm();

      const submit = screen.getByRole("button", {
        name: "Insufficient Balance",
      }) as HTMLButtonElement;
      expect(submit.disabled).toBe(false);
      expect(screen.queryByRole("button", { name: "Place Order" })).toBeNull();
      fireEvent.click(submit);

      await act(async () => undefined);
      expect(screen.queryByTestId("spot-confirm-stub")).toBeNull();
      expect(submitOrder).not.toHaveBeenCalled();
      expect(toastError).not.toHaveBeenCalled();
    },
  );

  // SIGLA-1092：低于 $10 保留客户端预拦，但点击必须有可见反馈（官方 HL 拒单文案）。
  it("低于 10 USDC 点击弹 error toast，不进确认、不提交", async () => {
    orderType = "market";
    draftSize = "0.3";
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledExactlyOnceWith(
        "Order must have minimum value of 10 USDC.",
      ),
    );
    expect(screen.queryByTestId("spot-confirm-stub")).toBeNull();
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it("交易仓库未就绪时禁用提交", async () => {
    repoReady = false;
    await renderForm();

    const submit = screen.getByRole("button", { name: "Place Order" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(submitOrder).not.toHaveBeenCalled();
  });
});

describe("SpotOrderForm Available to Trade × Hide Balances（SIGLA-1036）", () => {
  const availableText = () =>
    screen.getByText("Available to Trade").parentElement?.lastElementChild?.textContent;

  it("关：印可用 quote；开：打码", async () => {
    activeMarket = market;
    balances = [
      { coin: "USDC", available: new BigNumber("1234.5") },
      { coin: "HYPE", available: new BigNumber("2") },
    ];
    await renderForm();
    expect(availableText()).toMatch(/^(1,234\.50 USDC|2\.00 HYPE)$/);
    cleanup();

    privacy.maskBalances = true;
    await renderForm();
    expect(availableText()).toBe(BALANCE_MASK);
  });

  it("没数据的 — 不遮：分清藏起来与没加载", async () => {
    activeMarket = market;
    privacy.maskBalances = true;
    await renderForm();
    expect(availableText()).toBe("—");
  });
});

// SIGLA-1100：Limit + ALO 穿价与 perps 同一判据（shared-kernel postOnlyCrossedSide）、同一官方 toast。
describe("SpotOrderForm Post-only 穿价（SIGLA-1100）", () => {
  beforeEach(() => {
    walletReady = true;
    activeMarket = market;
    draftTif = "Alo";
    draftSize = "1";
    orderBookSnapshot = { bids: [{ px: "19.98" }], asks: [{ px: "20" }] };
    balances = [
      { coin: "USDC", available: new BigNumber("1000") },
      { coin: "HYPE", available: new BigNumber("10") },
    ];
  });

  it.each([
    {
      side: "buy",
      price: "20",
      toast:
        "Post-only order price must be lower than the best ask price to avoid immediately matching",
    },
    {
      side: "sell",
      price: "19.98",
      toast:
        "Post-only order price must be higher than the best bid price to avoid immediately matching",
    },
  ] as const)("$side 价触及对手价 → 点击官方 toast，不进确认、不提交", async (c) => {
    draftSide = c.side;
    draftPrice = c.price;
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));

    await waitFor(() => expect(toastError).toHaveBeenCalledExactlyOnceWith(c.toast));
    expect(screen.queryByTestId("spot-confirm-stub")).toBeNull();
    expect(submitOrder).not.toHaveBeenCalled();
  });

  it("ALO 不穿价（ask − 1 tick）照常进确认", async () => {
    draftPrice = "19.99";
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));
    expect(screen.getByTestId("spot-confirm-stub")).toBeTruthy();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("GTC 穿价不拦，照常进确认", async () => {
    draftTif = "Gtc";
    draftPrice = "21";
    await renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Place Order" }));
    expect(screen.getByTestId("spot-confirm-stub")).toBeTruthy();
    expect(toastError).not.toHaveBeenCalled();
  });
});
