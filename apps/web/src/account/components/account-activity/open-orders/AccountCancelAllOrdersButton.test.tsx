import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime, OutcomeMarket } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket } from "@sigla/perps/testing";
import type { AccountOpenOrderRow } from "@sigla/portfolio";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import {
  cleanup,
  fireEvent,
  render as renderWithI18n,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { AccountCancelAllOrdersButton } from "./AccountCancelAllOrdersButton";

const guard = vi.fn(() => true);
// perps / spot / outcome 撤单都走真成品写动作（fake runtime + 测试 signer），断言落在 SDK 写口。
const exchangeCancel = vi.fn(async (_body: unknown) => undefined);
const submitCancelAllOrders = vi.fn((action: { readonly run: () => Promise<unknown> }) =>
  action.run(),
);

// 折叠与组合（`createTradingWriteAction` / `combineTradingWriteActions`）用**真**的；
// 只替换各市场写出去那一步（SDK 写口）。裸 stub 只复刻形状不复刻规则。
vi.mock("../cancelModifyFeedback", () => ({
  useCancelOrderFeedback: () => ({ submitCancelAllOrders }),
}));
vi.mock("./CancelAllDialog", () => ({
  CancelAllDialog: ({ open, onConfirm }: { open: boolean; onConfirm: () => void }) =>
    open ? (
      <button type="button" onClick={onConfirm}>
        Confirm
      </button>
    ) : null,
}));

/**
 * perps / spot / outcome 写动作 hook 跑真实现：平台 + fake perps / spot / outcome runtime 内联在调用点（不抽包装组件，React Compiler 会 memo 子元素）。
 * 账户走 `TestAccountProvider`（Ready + 预置 signer）；写门经真 `TradingWriteIntentAdapterProvider` 注入 `guard` 替身。
 */
function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return renderWithI18n(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime()),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
          bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
        ]}
      >
        <TestAccountProvider
          signer={createTestTradingSigner({ exchange: { cancel: exchangeCancel } })}
        >
          <TradingWriteIntentAdapterProvider
            gateKind="Ready"
            guard={guard}
            requestEnableTrading={vi.fn()}
            connect={vi.fn()}
          >
            {ui}
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AccountCancelAllOrdersButton", () => {
  it("只把当前可见行派发给各自 context 的撤单命令", async () => {
    const perpMarket = new PerpMarket({
      coin: "ETH",
      assetIndex: 1,
      szDecimals: 4,
      maxLeverage: 25,
      onlyIsolated: false,
      isDelisted: false,
    });
    const spotMarket = { wsCoin: "@1", assetIndex: 1 };
    const outcomeMarket = new OutcomeMarket({
      outcomeId: 10,
      name: "Outcome 10",
      questionName: "Outcome 10",
      quoteToken: "USDC",
      szDecimals: 0,
      minNotional: 1,
    });
    const rows = [
      { type: "perps", order: { oid: 1 }, market: perpMarket },
      { type: "spot", order: { oid: 2 }, market: spotMarket },
      {
        type: "outcomes",
        order: { oid: 3 },
        market: outcomeMarket,
        outcomeSide: "yes",
      },
    ] as unknown as ReadonlyArray<AccountOpenOrderRow>;
    render(<AccountCancelAllOrdersButton rows={rows} />);

    fireEvent.click(screen.getByRole("button", { name: "Cancel All" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      // 反馈 hook 被替换生效：批量撤单只经它派发一次。
      expect(submitCancelAllOrders).toHaveBeenCalledTimes(1);
      // perp asset = 主 DEX assetIndex，按 oid 撤。
      expect(exchangeCancel).toHaveBeenCalledWith({ cancels: [{ a: 1, o: 1 }] });
      // spot asset = 10000 + assetIndex，按 oid 撤。
      expect(exchangeCancel).toHaveBeenCalledWith({ cancels: [{ a: 10_001, o: 2 }] });
      // outcome asset = 1e8 + outcomeId*10 + sideIndex（Yes = 0），同一签名者的 SDK 写口。
      expect(exchangeCancel).toHaveBeenCalledWith({
        cancels: [{ a: 100_000_100, o: 3 }],
      });
    });
  });
});
