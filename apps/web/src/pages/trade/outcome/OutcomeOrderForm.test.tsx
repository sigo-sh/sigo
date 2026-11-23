// @vitest-environment jsdom
import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider as RealTradingWriteIntentProvider } from "@sigla/account";
import {
  createTestTradingSigner,
  TEST_AGENT_ADDRESS,
  TEST_MASTER_ADDRESS,
  TestAccountProvider,
  type TestAccountOptions,
} from "@sigla/account/testing";
import { outcomeRuntimeSlot, type OutcomeOrderTicketController } from "@sigla/outcome";
import {
  createFakeOutcomeOrderExecutor,
  createOutcomeOrderExecutor,
  createTestOutcomeRuntime,
  OUTCOME_SZ_DECIMALS,
  outcomeActiveStore,
  OutcomeMarket,
  OutcomeOrderTicketRuntime,
  seedOutcomeOrderDraft,
} from "@sigla/outcome/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { BALANCE_MASK } from "@sigla/trade-settings";

import {
  act,
  cleanup,
  fireEvent,
  render as renderI18n,
  screen,
  waitFor,
} from "@/platform/i18n/renderWithI18n.fixture";

import { OutcomeOrderForm } from "./OutcomeOrderForm";

/** 待批 builder fee 的会话（master + agent 已在，缺 builderFee）；缺省 `TestAccountProvider` 即 Ready。 */
const NEEDS_APPROVAL: TestAccountOptions["state"] = {
  kind: "NeedsApproval",
  masterAddress: TEST_MASTER_ADDRESS,
  missing: ["builderFee"],
  agentAddress: TEST_AGENT_ADDRESS,
};

const sign = vi.fn();
/** 预置给真 `useTradingSigner` 的 signer：写口全接 `sign`，断言「不签名」即断它未被调。 */
const forbiddenSigner = () =>
  createTestTradingSigner({ dispatchL1: { dispatch: sign }, exchange: { order: sign } });
const submitOrder = vi.fn();

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Fixture",
  questionName: "Question",
  quoteToken: "USDC",
  szDecimals: OUTCOME_SZ_DECIMALS,
  minNotional: 10,
});

// 下单票走 outcome context 真 runtime（草稿 / reducer / 裁决 / 写动作组装）；只摆接收层与执行口。
const fixture = vi.hoisted(() => ({ ticket: undefined as unknown, release: () => {} }));

function mountTicket(
  mids: Readonly<Record<string, string>> = {},
  options: {
    readonly executor?: ReturnType<typeof createFakeOutcomeOrderExecutor>;
    readonly availableQuote?: string;
  } = {},
): OutcomeOrderTicketController {
  const runtime = new OutcomeOrderTicketRuntime({
    identity: "fixture",
    writerReady: true,
    read: () => ({
      market,
      // 真 BigNumber 而非鸭子替身：可用额走 kernel 容量门（FLOOR），半位样本锁方向。
      availableQuote: new BigNumber(options.availableQuote ?? "8.057"),
      availableShares: { yes: new BigNumber(0), no: new BigNumber(0) },
      mids,
    }),
    executor: options.executor ?? createFakeOutcomeOrderExecutor({ execute: submitOrder }),
  });
  fixture.release = runtime.activate();
  fixture.ticket = runtime.controller;
  return runtime.controller;
}

const privacy = vi.hoisted(() => ({ maskBalances: false }));

vi.mock("@/account", () => ({
  OutcomeConvertDialog: () => null,
  OnboardingGateCTA: ({ onPress }: { onPress: () => void }) => (
    <button type="button" data-testid="enable-trading" onClick={onPress}>
      Enable Trading
    </button>
  ),
  useMaskBalances: () => privacy.maskBalances,
}));

/**
 * 活跃市场走真 hook：fake `/info` 喂 wire outcome 名单，活跃 slug 选中其中一侧。缺省 = standalone
 * 「Fixture」（Yes / No 两侧）；用例可换具名两侧（单 slot）/ 多 slot question。
 */
const spec = (outcome: number, name: string, sides = ["Yes", "No"]) => ({
  outcome,
  name,
  description: "",
  sideSpecs: sides.map((side) => ({ name: side })),
});
const DEFAULT_MARKET = {
  meta: { outcomes: [spec(7003, "Fixture")], questions: [] },
  slug: "fixture-yes",
};
let activeMarket: { readonly meta: unknown; readonly slug: string } = DEFAULT_MARKET;
const metaCalls = vi.fn();

/** 套上 outcome runtime，并等活跃市场的名单到达（侧名 / slot 名都从它来）。 */
async function render(ui: ReactElement) {
  outcomeActiveStore.setState({ slug: activeMarket.slug, intent: "push" });
  const { meta } = activeMarket;
  const runtime = createTestOutcomeRuntime({
    info: {
      outcomeMeta: () => {
        metaCalls();
        return Promise.resolve(meta);
      },
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderI18n(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(outcomeRuntimeSlot, runtime)]}>
        {ui}
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(metaCalls).toHaveBeenCalled());
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return view;
}

const toastMock = vi.hoisted(() => ({
  loading: vi.fn(() => "toast-id"),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: toastMock }));

vi.mock("./OutcomeOrderTicketContext", () => ({
  useOptionalOutcomeOrderTicketContext: () => ({ ticket: fixture.ticket }),
}));

vi.mock("./order/OutcomeSideToggle", () => ({ OutcomeSideToggle: () => null }));
vi.mock("./order/OutcomeYesNoToggle", () => ({ OutcomeYesNoToggle: () => null }));
vi.mock("./order/OutcomeOrderTypeTabs", () => ({ OutcomeOrderTypeTabs: () => null }));
vi.mock("./order/OutcomePriceInput", () => ({ OutcomePriceInput: () => null }));
vi.mock("./order/OutcomeSizeInput", () => ({ OutcomeSizeInput: () => null }));

beforeEach(() => {
  seedOutcomeOrderDraft();
});

afterEach(() => {
  activeMarket = DEFAULT_MARKET;
  cleanup();
  fixture.release();
  vi.clearAllMocks();
});

/** 尝试位亮出的数量格反馈（空必填只在提交尝试后进反馈面）。 */
function sizeFeedbackShown(ticket: OutcomeOrderTicketController): boolean {
  return ticket.display.getSnapshot().buy.feedback.has("size");
}

describe("OutcomeOrderForm trading write intent", () => {
  it("NeedsEnableTrading 只暴露统一说明入口，不进入普通下单 mutation / signing / network", async () => {
    const ticket = mountTicket();
    await render(
      // 成品写动作读 account 的**真** provider；门态由 `@sigla/account/testing` 摆的 NeedsApproval 会话产出。
      <TestAccountProvider state={NEEDS_APPROVAL} signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );

    expect(screen.queryByRole("button", { name: /Buy|Sell/ })).toBeNull();
    fireEvent.click(screen.getByTestId("enable-trading"));

    // CTA 经 placeOrder.run() 进入真实 provider 的统一门；门没开不记提交尝试。
    await vi.waitFor(() => expect(screen.getByTestId("enable-trading")).toBeTruthy());
    expect(sizeFeedbackShown(ticket)).toBe(false);
    expect(submitOrder).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });
});

describe("OutcomeOrderForm 可用额展示", () => {
  it("买入侧可用 quote 走容量门 FLOOR：8.057 印 8.05，不夸大可用量", async () => {
    mountTicket();
    await render(
      <TestAccountProvider state={NEEDS_APPROVAL} signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );

    expect(screen.getByText("$8.05")).toBeTruthy();
    expect(screen.queryByText(/8\.06/)).toBeNull();
  });

  it("Hide Balances 开：可用额打码（SIGLA-1036）", async () => {
    privacy.maskBalances = true;
    try {
      mountTicket();
      await render(
        <TestAccountProvider state={NEEDS_APPROVAL} signer={forbiddenSigner()}>
          <RealTradingWriteIntentProvider renderExplainer={() => null}>
            <OutcomeOrderForm />
          </RealTradingWriteIntentProvider>
        </TestAccountProvider>,
      );
      expect(screen.queryByText("$8.05")).toBeNull();
      expect(screen.getByText(BALANCE_MASK)).toBeTruthy();
    } finally {
      privacy.maskBalances = false;
    }
  });
});

describe("OutcomeOrderForm 呈现裁决", () => {
  it("市价金额买入展示整数份额和按提交上限计算的总成本", async () => {
    seedOutcomeOrderDraft({ orderType: "market", orderBasis: "value", valueInput: "10.22" });
    mountTicket({ yes: "0.7" });
    await render(
      <TestAccountProvider signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );
    expect(screen.getByText("13")).toBeTruthy();
    expect(screen.getByText("Total cost")).toBeTruthy();
    expect(screen.getByText("9.83 USDC")).toBeTruthy();
  });

  it("市价行印提交上限价而非 mid：价格 × 份数对得上 Total cost（SIGLA-1613）", async () => {
    seedOutcomeOrderDraft({ orderType: "market", orderBasis: "value", valueInput: "10.22" });
    const ticket = mountTicket({ yes: "0.7" });
    await render(
      <TestAccountProvider signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );
    const footer = ticket.display.getSnapshot().buy.footer;
    if (footer.executionPrice.kind !== "value") throw new Error("缺执行价");
    expect(screen.queryByText("Avg. price")).toBeNull();
    expect(screen.getByText("Max price")).toBeTruthy();
    const maxPrice = new BigNumber(footer.executionPrice.value);
    expect(maxPrice.isGreaterThan("0.7")).toBe(true);
    expect(maxPrice.times(13).toFixed(2)).toBe("9.83");
    expect(screen.getByText(`${maxPrice.times(100).toFixed(1)}¢`)).toBeTruthy();
  });

  it("市价卖出印 Min price（SIGLA-1613）", async () => {
    seedOutcomeOrderDraft({ side: "sell", orderType: "market", sizeInput: "10" });
    mountTicket({ yes: "0.7" });
    await render(
      <TestAccountProvider signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );
    expect(screen.getByText("Min price")).toBeTruthy();
    expect(screen.queryByText("Max price")).toBeNull();
  });

  it("空数量：按钮可点、文案为主原因；点击 = 一次提交尝试，不提交", async () => {
    const ticket = mountTicket();
    await render(
      <TestAccountProvider signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );

    const submit = screen.getByRole("button", { name: "Enter size" });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    // 点击后写动作异步置尝试位 → 票据发布新快照，整段包进 act。
    await act(async () => {
      fireEvent.click(submit);
      await vi.waitFor(() => expect(sizeFeedbackShown(ticket)).toBe(true));
    });
    expect(submitOrder).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });

  it("余额不足：按钮可点，文案读内核主原因（壳不再自排优先级）", async () => {
    // 50 USDC 的限价买单 > 可用 8.057：主原因落在余额不足（高于最小名义价值 10）。
    seedOutcomeOrderDraft({ price: "0.5", sizeInput: "100" });
    mountTicket();
    await render(
      <TestAccountProvider signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );

    const submit = screen.getByRole("button", { name: "Insufficient balance" });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("OutcomeOrderForm 提交回执（ADR-0187 / SIGLA-1571）", () => {
  it("离线下单：内核回 notSent / offline、不发请求，壳只呈现回执", async () => {
    seedOutcomeOrderDraft({ price: "0.5", sizeInput: "40" });
    const repo = {
      submitOrder: vi.fn(),
      resolveOrderAuthority: vi.fn(),
      signerAddress: vi.fn(),
    };
    mountTicket(
      {},
      {
        availableQuote: "1000",
        executor: createOutcomeOrderExecutor({
          repo,
          readAuthority: undefined,
          market,
          isOnline: () => false,
        }),
      },
    );
    await render(
      <TestAccountProvider signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("submit-order"));
      await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    });
    expect(toastMock.error).toHaveBeenCalledWith(
      "No network connection. Your order was not sent.",
      expect.anything(),
    );
    expect(repo.submitOrder).not.toHaveBeenCalled();
    // 未发出 ≠ 受理：草稿留着，用户联网后可直接重试。
    expect(screen.queryByText("Enter size")).toBeNull();
  });

  it("直接受理：toast 带原 Yes 侧名", async () => {
    seedOutcomeOrderDraft({ price: "0.5", sizeInput: "40" });
    mountTicket(
      {},
      {
        availableQuote: "1000",
        executor: createFakeOutcomeOrderExecutor({
          execute: () =>
            Promise.resolve({
              status: "accepted",
              finality: "working",
              tone: "success",
              code: "resting",
              params: { side: "buy", outcomeSide: "yes" },
            }),
        }),
      },
    );
    await render(
      <TestAccountProvider signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("submit-order"));
      await vi.waitFor(() => expect(toastMock.success).toHaveBeenCalled());
    });
    expect(toastMock.success).toHaveBeenCalledWith("Buy Yes limit order placed", expect.anything());
  });

  it("拒单：toast 报错，不当成成功", async () => {
    seedOutcomeOrderDraft({ price: "0.5", sizeInput: "40" });
    mountTicket(
      {},
      {
        availableQuote: "1000",
        executor: createFakeOutcomeOrderExecutor({
          execute: () =>
            Promise.resolve({
              status: "rejected",
              finality: "failed",
              tone: "error",
              code: "error",
              params: { error: "Order has invalid size." },
            }),
        }),
      },
    );
    await render(
      <TestAccountProvider signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("submit-order"));
      await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    });
    expect(toastMock.error).toHaveBeenCalledWith(
      expect.stringMatching(/invalid size/i),
      expect.anything(),
    );
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("unknown → 重查受理：toast 主语从回执取，不是笼统 accepted", async () => {
    seedOutcomeOrderDraft({ price: "0.5", sizeInput: "40" });
    let unresolved = false;
    const ticket = mountTicket(
      {},
      {
        availableQuote: "1000",
        executor: createFakeOutcomeOrderExecutor({
          execute: () => {
            unresolved = true;
            return Promise.resolve({
              status: "unknown",
              finality: "failed",
              tone: "warning",
              code: "unknown",
              params: {},
            });
          },
          isUnresolved: () => unresolved,
          recheck: () =>
            Promise.resolve({
              status: "accepted",
              finality: "working",
              tone: "success",
              code: "resting",
              params: { side: "buy", outcomeSide: "yes" },
            }),
        }),
      },
    );
    await render(
      <TestAccountProvider signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("submit-order"));
      await vi.waitFor(() => expect(toastMock.warning).toHaveBeenCalled());
    });
    expect(toastMock.warning).toHaveBeenCalledWith(
      expect.stringMatching(/unknown/i),
      expect.anything(),
    );

    unresolved = false;
    await act(async () => {
      fireEvent.click(screen.getByTestId("outcome-order-recover"));
      await vi.waitFor(() => expect(toastMock.success).toHaveBeenCalled());
    });
    expect(toastMock.success).toHaveBeenCalledWith("Buy Yes limit order placed", expect.anything());
    expect(toastMock.success).not.toHaveBeenCalledWith(
      expect.stringMatching(/Order accepted/),
      expect.anything(),
    );
    expect(ticket.runtime.visibleSubmission.getState()).toMatchObject({
      side: "buy",
      outcomeSide: "yes",
      receipt: { code: "resting" },
    });
  });
});

describe("OutcomeOrderForm 回执主语（SIGLA-1613）", () => {
  const RESTING = {
    status: "accepted",
    finality: "working",
    tone: "success",
    code: "resting",
    params: { side: "buy", outcomeSide: "yes" },
  } as const;

  async function submitResting(): Promise<void> {
    seedOutcomeOrderDraft({ price: "0.5", sizeInput: "40" });
    mountTicket(
      {},
      {
        availableQuote: "1000",
        executor: createFakeOutcomeOrderExecutor({ execute: () => Promise.resolve(RESTING) }),
      },
    );
    await render(
      <TestAccountProvider signer={forbiddenSigner()}>
        <RealTradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm />
        </RealTradingWriteIntentProvider>
      </TestAccountProvider>,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId("submit-order"));
      await vi.waitFor(() => expect(toastMock.success).toHaveBeenCalled());
    });
  }

  it("单 slot 市场：不带 slot 模板名，侧名取元数据", async () => {
    // 单 slot standalone，两侧具名 Up / Down。
    activeMarket = {
      meta: { outcomes: [spec(7003, "BTC up or down", ["Up", "Down"])], questions: [] },
      slug: "btc-up-or-down-up",
    };
    await submitResting();
    expect(toastMock.success).toHaveBeenCalledWith("Buy Up limit order placed", expect.anything());
  });

  it("多 slot 市场：带上 slot 名", async () => {
    // question 名下两个结果；选中「25 bps cut」的 Yes 侧。
    activeMarket = {
      meta: {
        outcomes: [spec(7003, "25 bps cut"), spec(7004, "No change")],
        questions: [
          {
            question: 70,
            name: "Fed decision",
            description: "",
            namedOutcomes: [7003, 7004],
            settledNamedOutcomes: [],
            fallbackOutcome: 7000,
          },
        ],
      },
      slug: "fed-decision-25-bps-cut-yes",
    };
    await submitResting();
    expect(toastMock.success).toHaveBeenCalledWith(
      "Buy Yes · 25 bps cut limit order placed",
      expect.anything(),
    );
  });
});
