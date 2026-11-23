// @vitest-environment jsdom
/**
 * OutcomeCloseLimitDialog —— UI 层只证四件事（折叠动作本身的门/裁决逻辑已在
 * `useOutcomeWriteActions.test.tsx` 验过）。写动作走**真** hook：outcome runtime 用
 * `@sigla/outcome/testing` 的 fake runtime，门由真 `TradingWriteIntentProvider` 推导（Ready），
 * 唯一替身是签名者的 exchange 写口（`TestAccountProvider` 预置的 signer）：
 * 1. 文案带该行可用份额 / side / 市场名；
 * 2. 非法 / 越界价格被内核裁决（真实现）拦截并在输入框下方提示；
 * 3. 合法价格清空提示；
 * 4. 点击 Confirm 真提交一笔限价单（exchange.order），提交在途时按钮进入 loading。
 */
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime, OutcomeMarket } from "@sigla/outcome/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { OutcomeCloseLimitDialog } from "./OutcomeCloseLimitDialog";

const market = new OutcomeMarket({
  outcomeId: 7177,
  name: "BTC touches 77,500 by Nov 1 at 8:00 AM",
  questionName: "BTC touches 77,500 by Nov 1 at 8:00 AM",
  quoteToken: "USDC",
  szDecimals: 0,
  minNotional: 1,
});

const MASTER = asAddress("0x1111111111111111111111111111111111111111");
const AGENT = asAddress("0x2222222222222222222222222222222222222222");

const mocks = vi.hoisted(() => ({
  /** 签名者的 exchange 写口替身：只记录 / 控制 `order`（限价平仓单）。 */
  order: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  present: vi.fn(),
}));

/** HL 限价单受理回包（挂单 resting）。 */
const RESTING = {
  status: "ok",
  response: { type: "order", data: { statuses: [{ resting: { oid: 1 } }] } },
};

// 唯一替身：签名者的 exchange 写口（agent 签名路径不在本测试职责内），记录真提交；
// 会话由 `TestAccountProvider` 摆 Ready，`useTradingSigner` 是真 hook。
const signer = createTestTradingSigner({
  accountAddress: MASTER,
  agentAddress: AGENT,
  exchange: { order: mocks.order },
});

// 回执呈现（toast + 授权 effect）由 outcomeCloseFeedbackText.test.ts（文案）验，这里只记录回执。
vi.mock("./useOutcomeCloseReceiptPresenter", () => ({
  useOutcomeCloseReceiptPresenter: () => ({ present: mocks.present }),
}));

function Providers({ children }: { readonly children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
        ]}
      >
        <TestAccountProvider account={MASTER} agent={AGENT} signer={signer}>
          <TradingWriteIntentProvider renderExplainer={() => null}>
            {children}
          </TradingWriteIntentProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function openDialog() {
  render(
    <Providers>
      <OutcomeCloseLimitDialog
        market={market}
        outcomeSide="yes"
        availableSize={new BigNumber(18)}
        marketLabel="BTC touches 77,500 by Nov 1 at 8:00 AM"
        sideLabel="Yes"
      />
    </Providers>,
  );
  fireEvent.click(screen.getByTestId("outcome-position-limit-close-trigger"));
}

function enterValidPrice() {
  fireEvent.change(screen.getByTestId("outcome-close-limit-price"), {
    target: { value: "54" },
  });
}

describe("OutcomeCloseLimitDialog", () => {
  it("打开后文案带可用份额 / side / 市场名", () => {
    openDialog();

    expect(screen.getByText("Limit Close")).toBeTruthy();
    expect(
      screen.getByText(
        "Sell 18 Yes of BTC touches 77,500 by Nov 1 at 8:00 AM at your limit price.",
      ),
    ).toBeTruthy();
  });

  it("空价格不提示错误（只驱动按钮 disabled）", () => {
    openDialog();
    expect(screen.queryByTestId("outcome-close-limit-error")).toBeNull();
  });

  it("越界价格（≥1）被拦截并提示", () => {
    openDialog();

    fireEvent.change(screen.getByTestId("outcome-close-limit-price"), {
      target: { value: "150" },
    });

    expect(screen.getByTestId("outcome-close-limit-error").textContent).toBe(
      "Enter a valid price between 0 and 1",
    );
    expect(screen.getByTestId("outcome-close-limit-price").getAttribute("aria-invalid")).toBe(
      "true",
    );
  });

  it("合法价格清空提示", () => {
    openDialog();

    fireEvent.change(screen.getByTestId("outcome-close-limit-price"), {
      target: { value: "150" },
    });
    expect(screen.getByTestId("outcome-close-limit-error")).toBeTruthy();

    fireEvent.change(screen.getByTestId("outcome-close-limit-price"), {
      target: { value: "54" },
    });
    expect(screen.queryByTestId("outcome-close-limit-error")).toBeNull();
  });

  it("点击 Cancel 不提交", () => {
    mocks.order.mockResolvedValue(RESTING);
    openDialog();
    enterValidPrice();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.order).not.toHaveBeenCalled();
  });

  it("点击 Confirm 真提交一笔 Gtc 限价卖单并呈现回执", async () => {
    mocks.order.mockResolvedValue(RESTING);
    openDialog();
    enterValidPrice();

    fireEvent.click(screen.getByTestId("outcome-close-limit-confirm"));
    await waitFor(() => expect(mocks.present).toHaveBeenCalledOnce());
    expect(mocks.order).toHaveBeenCalledOnce();
  });

  it("提交在途：Confirm 按钮进入 loading", async () => {
    // 写口不回包 = mutation 一直在途。
    mocks.order.mockReturnValue(new Promise(() => undefined));
    openDialog();
    enterValidPrice();

    fireEvent.click(screen.getByTestId("outcome-close-limit-confirm"));
    await waitFor(() =>
      expect(
        (screen.getByTestId("outcome-close-limit-confirm") as HTMLButtonElement).disabled,
      ).toBe(true),
    );
  });
});
