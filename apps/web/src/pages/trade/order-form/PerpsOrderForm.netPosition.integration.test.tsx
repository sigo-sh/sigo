// @vitest-environment jsdom
/** 下单前净仓预览：账户/草稿/量化走真实 ticket，只替换金融写口。 */
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider as RealTradingWriteIntentProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  PerpMarket,
  Position,
  seedOrderDraft,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";

import { cleanup, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { PerpsOrderForm } from "./PerpsOrderForm";
import { renderWithPerpsOrderTicket } from "./PerpsOrderTicketContext.fixture";

const mode = vi.hoisted(() => ({ value: "single-submit" as "single-submit" | "dual-submit" }));
vi.mock("@sigla/trade-settings", async (importActual) => ({
  ...(await importActual<typeof import("@sigla/trade-settings")>()),
  useOrderEntryMode: () => mode.value,
}));

const MASTER = asAddress("0x1111111111111111111111111111111111111111");

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

/** ETH 持多 0.3：卖侧可减 0.3，买侧（同向）可减 0。 */
const longAccount = new AccountSummary({
  address: MASTER,
  accountValue: "1000",
  totalMarginUsed: "60",
  withdrawable: "900",
  positions: [
    new Position({
      coin: "ETH",
      signedSize: "0.3",
      entryPrice: "2000",
      leverage: 10,
      marginMode: "cross",
    }),
  ],
  crossAccountValue: "1000",
  maintenanceMarginUsed: "30",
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

vi.mock("@/platform/shell/fundingDialogStore", () => ({
  useOpenInternalTransfer: () => vi.fn(),
}));

vi.mock("./order/TradingModeRow", () => ({ TradingModeRow: () => null }));

function renderForm(withLong = true) {
  return renderWithPerpsOrderTicket(
    <TradingReady>
      <PerpsOrderForm />
    </TradingReady>,
    {
      market,
      input: {
        mid: "2000",
        mark: "2000",
        ...(withLong ? { accountReadState: { status: "loaded", account: longAccount } } : {}),
      },
    },
  );
}

beforeEach(() => {
  mode.value = "single-submit";
  seedOrderDraft();
});
afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("PerpsOrderForm 净仓预览", () => {
  it("卖单跨过原多仓：下单前显示绝对量和 Short，不触发提交", () => {
    seedOrderDraft({ tab: "market", side: "sell", sizeInput: "0.4" });
    renderForm();
    const preview = screen.getByTestId("order-net-position-sell");
    expect(preview.textContent).toBe("0.1000 ETH Short");
    expect(preview.className).toContain("text-short");
    expect(screen.queryByTestId("order-net-position-buy")).toBeNull();
  });
  it("双按钮各自明确 Buy/Sell，卖单减仓后仍为 Long", () => {
    mode.value = "dual-submit";
    seedOrderDraft({ tab: "market", sizeInput: "0.1" });
    renderForm();
    expect(screen.getByTestId("order-net-position-buy").textContent).toBe("0.4000 ETH Long");
    expect(screen.getByTestId("order-net-position-sell").textContent).toBe("0.2000 ETH Long");
  });

  it("已知平仓明确 Flat；未读到账户不伪造零仓", () => {
    seedOrderDraft({ tab: "market", side: "sell", sizeInput: "0.3" });
    renderForm();
    expect(screen.getByTestId("order-net-position-sell").textContent).toBe("0.0000 ETH Flat");
    cleanup();
    renderForm(false);
    expect(screen.getByTestId("order-net-position-sell").textContent).toBe("—");
  });

  it.each([
    ["stopMarket", "Net position after trigger"],
    ["twap", "Net position after all fills"],
    ["scale", "Net position after all fills"],
  ] as const)("%s 仍在共同下单区显示并明确时点", (tab, caption) => {
    seedOrderDraft({
      tab,
      sizeInput: "0.4",
      side: "sell",
      triggerPrice: "1900",
      twapRunningMinutes: "5",
      scaleStartPrice: "1900",
      scaleEndPrice: "2100",
      scaleTotalOrders: "2",
      scaleSizeSkew: "1",
    });
    renderForm();
    expect(screen.getByTestId("order-net-position").textContent).toContain(caption);
    expect(screen.getByTestId("order-net-position-sell").textContent).toBe("0.1000 ETH Short");
  });
});
