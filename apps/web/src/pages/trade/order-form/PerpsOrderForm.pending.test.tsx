// @vitest-environment jsdom
/**
 * PerpsOrderForm × market 未解析（SIGLA-1087）：「market 还没解析出来」是交易页的合法过渡态
 * （兜底重定向落地、切到解析不出的 coin、runtime 换实例），表单必须照常铺卡、控件 disabled，
 * 不许抛进根错误边界。
 *
 * market 只从下单票 context 读——与 ticket 同源同快照，不另订活跃市场 store，结构上不撕裂。
 * 故本测**不**摆活跃市场 store：store 留空（真实路由过渡里那一帧的样子）时表单照样能渲。
 */
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider as RealTradingWriteIntentProvider } from "@sigla/account";
import { TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type OrderSide, type PerpsOrderReceipt } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket, seedOrderDraft } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { PerpsOrderForm } from "./PerpsOrderForm";
import { PerpsOrderTicketTestProvider } from "./PerpsOrderTicketContext.fixture";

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
 * `useMasterAddress` / `useEnableTrading` / `useAccountMode` 照跑。perps 读 hook 跑在 fake runtime 上
 * （不摆账户摘要 = 摘要未到）。
 */
function ReadySession({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime())]}
      >
        <TestAccountProvider accountMode={PENDING_ACCOUNT_MODE}>{children}</TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

vi.mock("@/platform/shell/fundingDialogStore", () => ({
  useOpenInternalTransfer: () => vi.fn(),
}));

vi.mock("./order/TradingModeRow", () => ({ TradingModeRow: () => null }));
vi.mock("./order/OrderFooter", () => ({ OrderFooter: () => null }));

const submit = vi.fn<(side: OrderSide) => Promise<PerpsOrderReceipt>>(() =>
  Promise.resolve({
    status: "notSent",
    finality: "failed",
    tone: "error",
    code: "ticket.blocked",
    params: {},
  }),
);

const delistedMarket = new PerpMarket({
  coin: "MATIC",
  assetIndex: 3,
  szDecimals: 1,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: true,
});

/** ready = 下单票已为某个 market 发布；否则 = market 未解析（provider 只发布 null）。 */
function Harness({
  ready,
  ticketMarket = market,
}: {
  readonly ready: boolean;
  readonly ticketMarket?: PerpMarket;
}): ReactNode {
  const form = (
    <ReadySession>
      <RealTradingWriteIntentProvider renderExplainer={() => null}>
        <PerpsOrderForm />
      </RealTradingWriteIntentProvider>
    </ReadySession>
  );
  return ready ? (
    <PerpsOrderTicketTestProvider market={ticketMarket} submit={submit}>
      {form}
    </PerpsOrderTicketTestProvider>
  ) : (
    form
  );
}

beforeEach(() => {
  seedOrderDraft({ sizeInput: "1" });
  submit.mockClear();
});

afterEach(() => {
  cleanup();
  seedOrderDraft();
});

describe("PerpsOrderForm market 未解析", () => {
  it("照常铺卡：价格 / 数量框与提交按钮都在且 disabled，不抛", () => {
    render(<Harness ready={false} />);

    expect(screen.getByTestId("create-order-panel-pending")).toBeTruthy();
    expect((screen.getByTestId("price-input") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("size-input") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId("submit-order") as HTMLButtonElement).disabled).toBe(true);
  });

  it("点 disabled 的提交按钮不触发下单", () => {
    render(<Harness ready={false} />);

    fireEvent.click(screen.getByTestId("submit-order"));

    expect(submit).not.toHaveBeenCalled();
  });

  it("活跃市场 store 未解析、下单票已就绪：按票里的 market 渲完整表单，不抛", () => {
    render(<Harness ready />);

    expect(screen.getByTestId("create-order-panel")).toBeTruthy();
    expect(screen.getByTestId("submit-order-size-hint").textContent).toContain("ETH");
  });

  it("undefined → defined → undefined 来回切换不抛", () => {
    const view = render(<Harness ready={false} />);
    expect(screen.getByTestId("create-order-panel-pending")).toBeTruthy();

    view.rerender(<Harness ready />);
    expect(screen.getByTestId("create-order-panel")).toBeTruthy();

    view.rerender(<Harness ready={false} />);
    expect(screen.getByTestId("create-order-panel-pending")).toBeTruthy();
    expect(screen.queryByTestId("create-order-panel")).toBeNull();
  });
});

describe("PerpsOrderForm 下架市场（SIGLA-863）", () => {
  it("不渲染表单与下单 CTA：HL 下架后不再接受任何新订单", () => {
    render(<Harness ready ticketMarket={delistedMarket} />);

    expect(screen.queryByTestId("create-order-panel")).toBeNull();
    expect(screen.queryByTestId("create-order-panel-pending")).toBeNull();
    expect(screen.queryByTestId("submit-order")).toBeNull();
    expect(screen.queryByTestId("submit-buy")).toBeNull();
  });
});
