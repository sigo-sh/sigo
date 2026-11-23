// @vitest-environment jsdom
/**
 * OutcomeConvertDialog —— UI 层只证三件事（内核折叠逻辑已在 `@sigla/outcome` 的
 * `useOutcomeWriteActions.convert.test.tsx` 验过）。余额 / 可用上限 / 写动作都走**真** hook：
 * outcome runtime 用 `@sigla/outcome/testing` 的 fake runtime 喂 `spotClearinghouseState` wire，
 * 门由真 `TradingWriteIntentProvider` 推导（Ready），唯一替身是签名者的 exchange 写口：
 * 1. standalone 二元市场隐藏 Merge Question / Negate Outcome 两个 tab；question 市场四个全现；
 * 2. Max 按份额精度回填金额（Split 上限 = 报价币可用余额）；
 * 3. 提交真发 `userOutcome`（金额即输入框里的值）。
 */
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { outcomeRuntimeSlot, type OutcomeBrowseMarket } from "@sigla/outcome";
import {
  createTestOutcomeRuntime,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
} from "@sigla/outcome/testing";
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

import { OutcomeConvertDialog } from "./OutcomeConvertDialog";

const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Fixture",
  questionName: "Will it happen?",
  quoteToken: "USDC",
  szDecimals: OUTCOME_SZ_DECIMALS,
  minNotional: 1,
});

const standaloneMarket: OutcomeBrowseMarket = {
  identity: { kind: "standalone", outcomeId: 7003 },
  outcomeId: 7003,
  name: "Will it happen?",
  category: "other",
  subCategory: undefined,
  icon: undefined,
  searchKeywords: [],
  settlementDetails: { kind: "unavailable", title: "Will it happen?" },
  openInterest: undefined,
  firstYesCoin: "#70030",
  slots: [
    {
      outcomeId: 7003,
      name: "Fixture",
      yesCoin: "#70030",
      yesChance: undefined,
      noChance: undefined,
      volume24h: undefined,
      noVolume24h: undefined,
      quoteToken: "USDC",
    },
  ],
};

const questionMarket: OutcomeBrowseMarket = {
  ...standaloneMarket,
  identity: { kind: "question", questionId: 42 },
  questionId: 42,
  fallbackOutcomeId: 420000,
  slots: [
    ...standaloneMarket.slots,
    {
      outcomeId: 7004,
      name: "Other",
      yesCoin: "#70040",
      yesChance: undefined,
      noChance: undefined,
      volume24h: undefined,
      noVolume24h: undefined,
      quoteToken: "USDC",
    },
  ],
} as OutcomeBrowseMarket;

const MASTER = asAddress("0x1111111111111111111111111111111111111111");
const AGENT = asAddress("0x2222222222222222222222222222222222222222");

const mocks = vi.hoisted(() => ({
  /** 签名者的 exchange 写口替身：记录 Convert 的 `userOutcome`。 */
  userOutcome: vi.fn(async (_action: unknown) => ({ status: "ok", response: { type: "default" } })),
}));

// 唯一写口替身：签名者的 exchange 写口（agent 签名路径不在本测试职责内）；
// 会话由 `TestAccountProvider` 摆 Ready，`useMasterAddress` / `useTradingSigner` 是真 hook。
const signer = createTestTradingSigner({
  accountAddress: MASTER,
  agentAddress: AGENT,
  exchange: { userOutcome: mocks.userOutcome },
});

/** 报价币 10 USDC；yes token（outcomeId*10+0）5 份、no token（+1）2 份，供 Max/MergeOutcome 断言。 */
const BALANCES = [
  { coin: "USDC", token: 0, total: "10", hold: "0", entryNtl: "0" },
  { coin: "+70030", token: 70030, total: "5", hold: "0", entryNtl: "0" },
  { coin: "+70031", token: 70031, total: "2", hold: "0", entryNtl: "0" },
];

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
          bindRuntime(
            outcomeRuntimeSlot,
            createTestOutcomeRuntime({
              info: { spotClearinghouseState: () => Promise.resolve({ balances: BALANCES }) },
            }),
          ),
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

function renderDialog(browseMarket: OutcomeBrowseMarket) {
  render(
    <Providers>
      <OutcomeConvertDialog market={market} browseMarket={browseMarket} />
    </Providers>,
  );
  fireEvent.click(screen.getByTestId("outcome-convert-trigger"));
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("OutcomeConvertDialog — tab 可见性", () => {
  it("standalone 市场只现 Split / Merge Outcome 两个 tab", () => {
    renderDialog(standaloneMarket);

    expect(screen.getByTestId("outcome-convert-tab-split")).toBeTruthy();
    expect(screen.getByTestId("outcome-convert-tab-merge")).toBeTruthy();
    expect(screen.queryByTestId("outcome-convert-tab-merge-question")).toBeNull();
    expect(screen.queryByTestId("outcome-convert-tab-negate")).toBeNull();
  });

  it("question 市场四个 tab 全现", () => {
    renderDialog(questionMarket);

    expect(screen.getByTestId("outcome-convert-tab-merge-question")).toBeTruthy();
    expect(screen.getByTestId("outcome-convert-tab-negate")).toBeTruthy();
  });
});

describe("OutcomeConvertDialog — 操作对象", () => {
  it("对话框显示所操作的市场名：standalone 取市场名，question 取 question · outcome（SIGLA-1453 遗留）", () => {
    renderDialog(standaloneMarket);
    expect(screen.getByTestId("outcome-convert-market").textContent).toBe("Will it happen?");
    cleanup();

    renderDialog(questionMarket);
    expect(screen.getByTestId("outcome-convert-market").textContent).toBe(
      "Will it happen? · Fixture",
    );
  });
});

describe("OutcomeConvertDialog — Split 金额与 Max", () => {
  it("Max 按份额精度回填可用报价币余额，提交带回填金额", async () => {
    renderDialog(standaloneMarket);

    const input = screen.getByTestId("outcome-convert-amount") as HTMLInputElement;
    // 余额异步到达（React Query）：到达前 Max 不回填，到达后回填 10。
    await waitFor(() => {
      fireEvent.click(screen.getByTestId("outcome-convert-max"));
      expect(input.value).toBe("10");
    });

    fireEvent.click(screen.getByTestId("outcome-convert-submit"));
    await waitFor(() =>
      expect(mocks.userOutcome).toHaveBeenCalledWith({
        splitOutcome: { outcome: 7003, amount: "10" },
      }),
    );
  });

  it("提交点击真发一次 Split", async () => {
    renderDialog(standaloneMarket);

    fireEvent.change(screen.getByTestId("outcome-convert-amount"), { target: { value: "3" } });
    fireEvent.click(screen.getByTestId("outcome-convert-submit"));

    await waitFor(() => expect(mocks.userOutcome).toHaveBeenCalledOnce());
    expect(mocks.userOutcome).toHaveBeenCalledWith({
      splitOutcome: { outcome: 7003, amount: "3" },
    });
  });
});
