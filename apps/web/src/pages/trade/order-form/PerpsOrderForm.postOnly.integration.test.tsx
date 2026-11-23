// @vitest-environment jsdom
/**
 * PerpsOrderForm × ALO 穿价（SIGLA-1073）：点下单即 error toast 拦截（与官方同文案），
 * 不弹确认窗、不进写口，价格框聚焦；非穿价 ALO / GTC 穿价照常下单、不弹 toast。
 *
 * 草稿 / 裁决走 context 真实现，门走真 `TradingWriteIntentProvider`（恒 Ready）；
 * 写口（票据 fixture 的 `submit`）换成 spy，只把自带行情 / 账户读的子块换成空壳。
 */
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider as RealTradingWriteIntentProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type PerpsOrderReceipt } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket, seedOrderDraft } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { setConfirmBeforeOrder } from "@sigla/trade-settings";

import { cleanup, fireEvent, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { PerpsOrderForm } from "./PerpsOrderForm";
import { renderWithPerpsOrderTicket } from "./PerpsOrderTicketContext.fixture";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

/** account mode 读挂起（= 首帧未到），真 `useAccountMode` 不出网。 */
const PENDING_ACCOUNT_MODE = {
  info: { userAbstraction: () => new Promise<never>(() => undefined) },
};

/**
 * Ready 会话（`@sigla/account/testing` 缺省身份：master 0x1111… + agent 0x2222…）：真
 * `useMasterAddress` / `useEnableTrading` / `useAccountMode` 照跑。
 */
function ReadySession({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      {/* perps 读 hook 跑在 fake runtime 上：不摆账户摘要 = 摘要未到（行情 / 账户边界由下单票 fixture 摆）。 */}
      <RuntimeRegistryProvider
        create={() => [bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime())]}
      >
        <TestAccountProvider accountMode={PENDING_ACCOUNT_MODE}>{children}</TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

function TradingReady({ children }: { children: ReactNode }) {
  return (
    <ReadySession>
      <RealTradingWriteIntentProvider renderExplainer={() => null}>
        {children}
      </RealTradingWriteIntentProvider>
    </ReadySession>
  );
}

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  submitExecute: vi.fn((): Promise<PerpsOrderReceipt> =>
    Promise.resolve({
      status: "accepted",
      finality: "working",
      tone: "success",
      code: "open.accepted",
      params: {},
    }),
  ),
}));

vi.mock("@sigla/uikit/ui/sonner", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/uikit/ui/sonner")>()),
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}));

vi.mock("@/platform/shell/fundingDialogStore", () => ({
  useOpenInternalTransfer: () => vi.fn(),
}));

vi.mock("./order/TradingModeRow", () => ({ TradingModeRow: () => null }));
vi.mock("./order/OrderFooter", () => ({ OrderFooter: () => null }));

const BBO = { bid: new BigNumber("1999"), ask: new BigNumber("2001") };
const BUY_TOAST =
  "Post-only order price must be lower than the best ask price to avoid immediately matching";
const SELL_TOAST =
  "Post-only order price must be higher than the best bid price to avoid immediately matching";

function renderForm() {
  return renderWithPerpsOrderTicket(
    <TradingReady>
      <PerpsOrderForm />
    </TradingReady>,
    {
      market,
      live: true,
      submit: mocks.submitExecute,
      input: { mid: "2000", mark: "2000", bbo: BBO },
    },
  );
}

beforeEach(() => {
  seedOrderDraft();
  mocks.toastError.mockClear();
  mocks.submitExecute.mockClear();
});

afterEach(() => {
  cleanup();
  seedOrderDraft();
  setConfirmBeforeOrder(true);
});

describe("PerpsOrderForm ALO 穿价点下单", () => {
  it.each([
    ["buy 触及 best ask", "buy", "2001", BUY_TOAST],
    ["buy 穿过 best ask", "buy", "2010", BUY_TOAST],
    ["sell 触及 best bid", "sell", "1999", SELL_TOAST],
    ["sell 穿过 best bid", "sell", "1990", SELL_TOAST],
  ] as const)("%s → error toast，无确认窗、不进写口，价格框聚焦", async (_l, side, price, text) => {
    seedOrderDraft({ tab: "limit", tif: "Alo", side, price, sizeInput: "0.01" }, "ETH");
    renderForm();

    fireEvent.click(screen.getByTestId("submit-order"));

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(text));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.submitExecute).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByTestId("price-input"));
  });

  it.each([
    ["ALO buy 停在 ask 下", { tif: "Alo", side: "buy", price: "2000" }],
    ["ALO sell 停在 bid 上", { tif: "Alo", side: "sell", price: "2000" }],
    ["GTC buy 穿价", { tif: "Gtc", side: "buy", price: "2010" }],
  ] as const)("%s → 照常下单、不弹 toast", async (_l, patch) => {
    setConfirmBeforeOrder(false);
    seedOrderDraft({ tab: "limit", sizeInput: "0.01", ...patch }, "ETH");
    renderForm();

    fireEvent.click(screen.getByTestId("submit-order"));

    await waitFor(() => expect(mocks.submitExecute).toHaveBeenCalledOnce());
    expect(mocks.toastError).not.toHaveBeenCalled();
  });
});
