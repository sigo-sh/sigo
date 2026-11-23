// @vitest-environment jsdom
/**
 * PerpsOrderForm × Reduce Only 必拒（SIGLA-1091）：越量 / 同向 / 无仓时提交按钮写
 * `Reduce Only Too Large`（与官方一致），数量框下不重复同一句；可减量内照常 `Place Order`。
 *
 * 草稿 / 裁决走 context 真实现，门走真 `TradingWriteIntentProvider`（恒 Ready）；
 * 只把与本断言无关、自带行情 / 账户读的子块换成空壳。
 */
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

function renderForm(withLong: boolean) {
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

function submitText(): string {
  return screen.getByTestId("submit-order").textContent ?? "";
}

beforeEach(() => seedOrderDraft());

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("PerpsOrderForm Reduce Only 必拒按钮态", () => {
  it.each([
    ["越量：持多 0.3 卖 1", true, { side: "sell", sizeInput: "1" }],
    ["同向：持多买 0.09", true, { side: "buy", sizeInput: "0.09" }],
    ["同向 + Size 空", true, { side: "buy", sizeInput: "" }],
    ["无仓 + Size 0.1", false, { side: "buy", sizeInput: "0.1" }],
    ["无仓 + Size 空", false, { side: "buy", sizeInput: "" }],
  ] as const)("%s → 按钮 Reduce Only Too Large，数量框下不重复", (_label, withLong, patch) => {
    seedOrderDraft({ tab: "market", reduceOnly: true, ...patch });
    renderForm(withLong);

    expect(submitText()).toBe("Reduce Only Too Large");
    expect(screen.queryByText("Reduce-only size exceeds your position")).toBeNull();
  });

  it("可减量内：持多 0.3 卖 0.09 → Place Order", () => {
    seedOrderDraft({ tab: "market", reduceOnly: true, side: "sell", sizeInput: "0.09" });
    renderForm(true);

    expect(submitText()).toMatch(/^Place Order/);
  });

  it("对照：不勾 Reduce Only 时无仓买 0.1 → Place Order", () => {
    seedOrderDraft({ tab: "market", reduceOnly: false, side: "buy", sizeInput: "0.1" });
    renderForm(false);

    expect(submitText()).toMatch(/^Place Order/);
  });
});
