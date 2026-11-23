// @vitest-environment jsdom
/**
 * Manual 账户 perps 余额为 0 时，下单区主 CTA 换成 `Transfer to Perps`（SIGLA-1282）。
 * 判据钉在 `isTransferToPerpsCtaVisible`（`@sigla/account`），这里只证壳按 accountMode ×
 * accountValue 正确接线、点击按方向预设打开内部划转弹窗——不重复测判据本身的真值表。
 */
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  TradingWriteIntentProvider as RealTradingWriteIntentProvider,
  useAccountMode,
  useMasterAddress,
  type AccountAbstractionMode,
} from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, useAccountSummary } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  PerpMarket,
  seedOrderDraft,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress } from "@sigla/shared-kernel";

import { cleanup, fireEvent, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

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

function accountWithValue(accountValue: string): AccountSummary {
  return new AccountSummary({
    address: MASTER,
    accountValue,
    totalMarginUsed: "0",
    withdrawable: accountValue,
    positions: [],
    crossAccountValue: accountValue,
    maintenanceMarginUsed: "0",
  });
}

/**
 * HL `userAbstraction` 替身：按 `fixture.accountMode` 回模式；未摆（undefined）= 读挂起（首帧未到）。
 * 真 `useAccountMode` 经 `@sigla/account/testing` 预置的 repository 读它，不出网。
 */
const ACCOUNT_MODE = {
  info: {
    userAbstraction: () =>
      fixture.accountMode === undefined
        ? new Promise<never>(() => undefined)
        : Promise.resolve(fixture.accountMode),
  },
};

/**
 * Ready 会话（`@sigla/account/testing` 缺省身份：master 0x1111… + agent 0x2222…）：真
 * `useMasterAddress` / `useEnableTrading` / `useAccountMode` 照跑；perps 账户摘要摆在 fake runtime 上，
 * 真 `useAccountSummary` 读回（未摆 = 摘要未到）。
 */
function ReadySession({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(
            perpsRuntimeSlot,
            createTestPerpsRuntime(
              fixture.accountSummary === undefined
                ? {}
                : { accountSummary: fixture.accountSummary },
            ),
          ),
        ]}
      >
        <TestAccountProvider accountMode={ACCOUNT_MODE}>{children}</TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/**
 * 与表单同一份 account mode / 账户摘要读：落地即表单也已拿到（否定断言据此等到真值再断）。
 */
function AccountModeProbe() {
  const master = useMasterAddress();
  const mode = useAccountMode(master, ACTIVE_MARKET_DATA_DEMAND).data;
  const accountValue = useAccountSummary(master, ACTIVE_MARKET_DATA_DEMAND).data?.accountValue;
  return (
    <>
      <output data-testid="account-mode">{mode ?? ""}</output>
      <output data-testid="account-value">{accountValue?.toFixed() ?? ""}</output>
    </>
  );
}

function TradingReady({ children }: { children: ReactNode }) {
  return (
    <ReadySession>
      <RealTradingWriteIntentProvider renderExplainer={() => null}>
        {children}
        <AccountModeProbe />
      </RealTradingWriteIntentProvider>
    </ReadySession>
  );
}

const fixture = vi.hoisted(() => ({
  accountMode: undefined as AccountAbstractionMode | undefined,
  accountSummary: undefined as AccountSummary | undefined,
  openInternalTransfer: vi.fn(),
}));

vi.mock("@/platform/shell/fundingDialogStore", () => ({
  useOpenInternalTransfer: () => fixture.openInternalTransfer,
}));

vi.mock("./order/TradingModeRow", () => ({ TradingModeRow: () => null }));

function renderForm() {
  return renderWithPerpsOrderTicket(
    <TradingReady>
      <PerpsOrderForm />
    </TradingReady>,
    {
      market,
      input: { mid: "2000", mark: "2000" },
    },
  );
}

beforeEach(() => {
  seedOrderDraft();
  fixture.accountMode = undefined;
  fixture.accountSummary = undefined;
  fixture.openInternalTransfer.mockClear();
});
afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("PerpsOrderForm × Transfer to Perps（SIGLA-1282）", () => {
  it("Manual + perps 余额 0：显示 Transfer to Perps，买/卖隐藏", async () => {
    fixture.accountMode = "disabled";
    fixture.accountSummary = accountWithValue("0");
    renderForm();

    expect(await screen.findByTestId("transfer-to-perps-cta")).toBeTruthy();
    expect(screen.queryByTestId("submit-order")).toBeNull();
  });

  it("Manual + perps 余额非 0：正常显示买/卖，不出现 Transfer to Perps", async () => {
    fixture.accountMode = "disabled";
    fixture.accountSummary = accountWithValue("1000");
    renderForm();
    await waitFor(() => expect(screen.getByTestId("account-mode").textContent).toBe("disabled"));
    await waitFor(() => expect(screen.getByTestId("account-value").textContent).toBe("1000"));

    expect(screen.queryByTestId("transfer-to-perps-cta")).toBeNull();
    expect(screen.getByTestId("submit-order")).toBeTruthy();
  });

  it("Unified + 余额 0：不出现 Transfer to Perps（unified 无划转语义）", async () => {
    fixture.accountMode = "unifiedAccount";
    fixture.accountSummary = accountWithValue("0");
    renderForm();
    await waitFor(() =>
      expect(screen.getByTestId("account-mode").textContent).toBe("unifiedAccount"),
    );
    await waitFor(() => expect(screen.getByTestId("account-value").textContent).toBe("0"));

    expect(screen.queryByTestId("transfer-to-perps-cta")).toBeNull();
    expect(screen.getByTestId("submit-order")).toBeTruthy();
  });

  it("Portfolio Margin + 余额 0：不出现 Transfer to Perps", async () => {
    fixture.accountMode = "portfolioMargin";
    fixture.accountSummary = accountWithValue("0");
    renderForm();
    await waitFor(() =>
      expect(screen.getByTestId("account-mode").textContent).toBe("portfolioMargin"),
    );
    await waitFor(() => expect(screen.getByTestId("account-value").textContent).toBe("0"));

    expect(screen.queryByTestId("transfer-to-perps-cta")).toBeNull();
    expect(screen.getByTestId("submit-order")).toBeTruthy();
  });

  it("accountMode 未读到（首帧未到）：不出现 Transfer to Perps，避免闪烁", () => {
    fixture.accountMode = undefined;
    fixture.accountSummary = accountWithValue("0");
    renderForm();

    expect(screen.getByTestId("account-mode").textContent).toBe("");
    expect(screen.queryByTestId("transfer-to-perps-cta")).toBeNull();
    expect(screen.getByTestId("submit-order")).toBeTruthy();
  });

  it("点击 Transfer to Perps：按 Spot → Perps 方向打开内部划转弹窗", async () => {
    fixture.accountMode = "disabled";
    fixture.accountSummary = accountWithValue("0");
    renderForm();

    fireEvent.click(await screen.findByTestId("transfer-to-perps-cta"));

    expect(fixture.openInternalTransfer).toHaveBeenCalledWith("spot-to-perps");
  });
});
