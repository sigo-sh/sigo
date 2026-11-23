// @vitest-environment jsdom
/**
 * PerpsOrderForm × quote 展示门分流（SIGLA-1093）：同一屏上 Available 是容量门（FLOOR，永不夸大可用量），
 * Order Value / Margin Required 是 px×sz 派生的只读预估（镜像门 HALF_UP，与官方逐位一致）。
 * 两门在同一张表单上方向相反，断言它们没被一次迁移顺手冲成同一口径。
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
  seedOrderDraft,
  TradeCapacity,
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

const flatAccount = new AccountSummary({
  address: MASTER,
  accountValue: "10487.449",
  totalMarginUsed: "0",
  withdrawable: "10487.449",
  positions: [],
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

function renderForm() {
  return renderWithPerpsOrderTicket(
    <TradingReady>
      <PerpsOrderForm />
    </TradingReady>,
    {
      market,
      input: {
        leverage: 10,
        mid: "118.95",
        mark: "118.95",
        // /info availableToTrade 实测样本（官方与我方同印 10,487.44）。
        capacity: new TradeCapacity({
          tradingMode: { marginMode: "cross", leverage: 10 },
          coin: "ETH",
          availableToTrade: ["10487.449", "10487.449"],
          maxTradeSzs: ["800", "800"],
          markPx: "118.95",
        }),
        accountReadState: { status: "loaded", account: flatAccount },
      },
    },
  );
}

beforeEach(() => seedOrderDraft());

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("PerpsOrderForm quote 展示门分流", () => {
  it("Available 保持 FLOOR，Margin Required 四舍五入", () => {
    seedOrderDraft({ tab: "limit", side: "buy", price: "118.95", sizeInput: "1" });
    renderForm();

    expect(screen.getByTestId("available-balance").textContent).toBe("10,487.44 USDC");
    // 118.95 × 1 / 10x = 11.895 → 官方 11.90（FLOOR 会印 11.89）。
    expect(screen.getByText("Margin Required").parentElement?.textContent).toContain("11.90 USDC");
  });
});
