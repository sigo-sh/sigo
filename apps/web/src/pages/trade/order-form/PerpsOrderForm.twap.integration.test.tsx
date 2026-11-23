// @vitest-environment jsdom
/**
 * PerpsOrderForm × TWAP 时长（SIGLA-908）：标题区间取 kernel 常量；非法时长不印 inline 报错，
 * Place Order 不置灰——点了是一次提交尝试（ADR-0107 Addendum B3）。
 *
 * 草稿 / 裁决 / 成品写动作走 context 真实现，门走真 `TradingWriteIntentProvider`（恒 Ready）；
 * 只把与本断言无关、自带行情 / 账户读的子块换成空壳。
 */
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider as RealTradingWriteIntentProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  orderDraftTestDriver,
  PerpMarket,
  seedOrderDraft,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { TWAP_MAX_MINUTES, TWAP_MIN_MINUTES } from "@sigla/trading-kernel";

import { cleanup, screen } from "@/platform/i18n/renderWithI18n.fixture";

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

vi.mock("@/platform/shell/fundingDialogStore", () => ({
  useOpenInternalTransfer: () => vi.fn(),
}));

vi.mock("./order/TradingModeRow", () => ({ TradingModeRow: () => null }));
vi.mock("./order/twap/PerpsTwapSummary", () => ({ PerpsTwapSummary: () => null }));

function renderForm() {
  return renderWithPerpsOrderTicket(
    <TradingReady>
      <PerpsOrderForm />
    </TradingReady>,
    { market, input: { mid: "2000", mark: "2000" } },
  );
}

function seedTwap(duration: Parameters<typeof seedOrderDraft>[0]): void {
  seedOrderDraft({ tab: "twap", sizeInput: "1", ...duration });
}

beforeEach(() => seedOrderDraft());

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("PerpsOrderForm TWAP 时长", () => {
  it("标题 Running Time 区间取 kernel 常量", () => {
    seedTwap({});
    renderForm();

    expect(
      screen.getByText(`Running Time (${TWAP_MIN_MINUTES}m - ${TWAP_MAX_MINUTES / 1440}d)`),
    ).toBeTruthy();
  });

  it.each([
    ["4m", { twapRunningDays: "", twapRunningHours: "", twapRunningMinutes: "4" }],
    ["7d1m", { twapRunningDays: "7", twapRunningHours: "", twapRunningMinutes: "1" }],
    ["三格全空", { twapRunningDays: "", twapRunningHours: "", twapRunningMinutes: "" }],
    ["0", { twapRunningDays: "", twapRunningHours: "", twapRunningMinutes: "0" }],
  ])("时长非法（%s）：无 inline 报错文字，Place Order 仍可尝试", (_label, duration) => {
    seedTwap(duration);
    renderForm();

    expect(orderDraftTestDriver.read().tab).toBe("twap");
    // 非法时长不置灰：点了即提交尝试（聚焦时长 + 亮原因），ADR-0107 Addendum B3。
    const submit = screen.getByTestId("submit-order") as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    expect(screen.queryByText(/must be between/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("对照：同一数量下时长合法（7d）则 Place Order 可点", () => {
    seedTwap({ twapRunningDays: "7", twapRunningHours: "", twapRunningMinutes: "" });
    renderForm();

    const submit = screen.getByTestId("submit-order") as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
  });
});
