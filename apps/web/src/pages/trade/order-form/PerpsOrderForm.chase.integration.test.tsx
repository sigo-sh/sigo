// @vitest-environment jsdom
/**
 * PerpsOrderForm × Chase 阻断态点击（SIGLA-1315）：5 会话上限 / 同向重复 / 距离超 5% 点下单即
 * error toast 拦截（官方点击期一律 toast，文案逐字对齐官方），不弹确认窗、不进写口。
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
const NEVER_ACTIVE = { activeCount: 0, hasActiveFor: () => false };
const UNLIMITED_BOUNDARY = () => ({
  boundaryPrice: null,
  distanceExceeded: false,
  valid: true,
});

function renderForm(chase: {
  readonly activeCount: number;
  readonly hasActiveFor: (coin: string, side: "buy" | "sell") => boolean;
  readonly boundaryFor: () => {
    boundaryPrice: string | null;
    distanceExceeded: boolean;
    valid: boolean;
  };
}) {
  return renderWithPerpsOrderTicket(
    <TradingReady>
      <PerpsOrderForm />
    </TradingReady>,
    {
      market,
      live: true,
      submit: mocks.submitExecute,
      input: { mid: "2000", mark: "2000", bbo: BBO, chase },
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

describe("PerpsOrderForm Chase 阻断态点下单", () => {
  it("活跃 Chase 达上限 → error toast，无确认窗、不进写口", async () => {
    seedOrderDraft({ tab: "chase", side: "buy", sizeInput: "0.01", price: "" }, "ETH");
    renderForm({ activeCount: 5, hasActiveFor: () => false, boundaryFor: UNLIMITED_BOUNDARY });

    fireEvent.click(screen.getByTestId("submit-order"));

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
        "Maximum number of active chase orders is 5.",
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.submitExecute).not.toHaveBeenCalled();
  });

  it("同市场同向已有追价单 → error toast，无确认窗、不进写口", async () => {
    seedOrderDraft({ tab: "chase", side: "buy", sizeInput: "0.01", price: "" }, "ETH");
    renderForm({
      ...NEVER_ACTIVE,
      activeCount: 1,
      hasActiveFor: () => true,
      boundaryFor: UNLIMITED_BOUNDARY,
    });

    fireEvent.click(screen.getByTestId("submit-order"));

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
        "A chase order is already active for this market and direction.",
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.submitExecute).not.toHaveBeenCalled();
  });

  it("距离超 5% → error toast，无确认窗、不进写口", async () => {
    seedOrderDraft({ tab: "chase", side: "buy", sizeInput: "0.01", price: "" }, "ETH");
    renderForm({
      ...NEVER_ACTIVE,
      boundaryFor: () => ({ boundaryPrice: "2200", distanceExceeded: true, valid: true }),
    });

    fireEvent.click(screen.getByTestId("submit-order"));

    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
        "Max Chase Distance cannot exceed 5% of the current price.",
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.submitExecute).not.toHaveBeenCalled();
  });

  it("距离留空（无上限）且无其它阻断 → 照常进确认，不弹 toast", async () => {
    setConfirmBeforeOrder(false);
    seedOrderDraft({ tab: "chase", side: "buy", sizeInput: "0.01", price: "" }, "ETH");
    renderForm({ ...NEVER_ACTIVE, boundaryFor: UNLIMITED_BOUNDARY });

    fireEvent.click(screen.getByTestId("submit-order"));

    await waitFor(() => expect(mocks.submitExecute).toHaveBeenCalledOnce());
    expect(mocks.toastError).not.toHaveBeenCalled();
  });
});
