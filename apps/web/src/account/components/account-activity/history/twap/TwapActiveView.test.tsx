// @vitest-environment jsdom
import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type PerpMarket, type TwapOrder } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS } from "@sigla/portfolio/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot, type SpotMarket, type SpotTwapOrder } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import {
  act,
  fireEvent,
  render as renderWithI18n,
  screen,
  waitFor,
  within,
} from "@/platform/i18n/renderWithI18n.fixture";

import { TwapActiveView } from "./TwapActiveView";
import { buildTwapActivityRows } from "./twapActivityRows";

const EXPECTED_HEADERS = [
  "Market",
  "Size",
  "Executed Size",
  "Average Price",
  "Running Time / Total",
  "Trigger Price",
  "Max/Min Price",
  "Reduce Only",
  "Creation Time",
  "Terminate",
];

const guardMock = vi.fn();
// perps / spot 终止走真 `useTerminate*TwapActions`（fake runtime + 测试 signer），断言落在 SDK 写口。
const twapCancel = vi.fn();
/** 价格走官方展示门（保留尾零），参考价取价格自身；参考价不对就印出来让断言失败。 */
function officialPriceForDisplay(value: unknown, reference: unknown): string {
  return value === reference ? `official:${String(value)}` : "unexpected-reference";
}
const perpMarket = {
  coin: "ETH",
  assetIndex: 1,
  displayName: "ETH-USDC",
  formatSizeFormatted: (value: { toString: () => string }) => value.toString(),
  formatOfficialPriceFormattedForDisplay: officialPriceForDisplay,
};
const spotMarket = {
  wsCoin: "@107",
  assetIndex: 107,
  displayName: "PURR/USDC",
  name: "PURR",
  formatSizeForDisplay: (value: { toString: () => string }) => value.toString(),
  formatOfficialPriceFormattedForDisplay: officialPriceForDisplay,
};

const perpTwap = {
  coin: "ETH",
  side: "buy" as const,
  size: new BigNumber(1),
  executedSize: new BigNumber("0.25"),
  averagePrice: new BigNumber(2500),
  hasExecution: true,
  isBuy: true,
  totalMinutes: 30,
  reduceOnly: false,
  randomize: true,
  startTime: Date.now(),
  twapId: 7,
  isWaitingForTrigger: false,
};
const spotTwap = {
  coin: "@107",
  side: "sell" as const,
  size: new BigNumber(40),
  executedSize: new BigNumber(10),
  averagePrice: new BigNumber("0.12"),
  hasExecution: true,
  isBuy: false,
  totalMinutes: 60,
  randomize: false,
  startTime: Date.now(),
  twapId: 91,
};

let canSubmit = true;
let perpStates: ReadonlyArray<
  typeof perpTwap & { readonly triggerPrice?: BigNumber; readonly stopPrice?: BigNumber }
> = [perpTwap];
let spotStates: ReadonlyArray<typeof spotTwap> = [];
let isPerpLoading = false;
let isSpotLoading = false;
let spotMarkets: ReadonlyArray<typeof spotMarket> = [spotMarket];

const { toastMock } = vi.hoisted(() => ({
  toastMock: {
    loading: vi.fn(() => "toast-id"),
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}));
vi.mock("@sigla/uikit/ui/sonner", () => ({ toast: toastMock }));

/**
 * perps / spot 写动作 hook 跑真实现：平台 + fake perps / spot runtime 内联在调用点（不抽包装组件，React Compiler 会 memo 子元素）。
 * 账户走 `TestAccountProvider`（`canSubmit` 时预置 signer，否则无 signer）；写门经真
 * `TradingWriteIntentAdapterProvider` 注入 `guardMock`，纯折叠核（createTradingWriteAction）是真的。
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
        ]}
      >
        <TestAccountProvider
          {...(canSubmit ? { signer: createTestTradingSigner({ exchange: { twapCancel } }) } : {})}
        >
          <TradingWriteIntentAdapterProvider
            gateKind="Ready"
            guard={guardMock}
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

/** 与 AccountActivityView 同一条管线：注入读模型 → join 市场 → 子表渲染（本文件不测筛选）。 */
function ActiveHarness({ readOnly = false }: { readonly readOnly?: boolean }): React.ReactElement {
  const rows = buildTwapActivityRows(
    {
      active: {
        perp: perpStates as unknown as ReadonlyArray<TwapOrder>,
        spot: spotStates as unknown as ReadonlyArray<SpotTwapOrder>,
        isLoading: isPerpLoading || isSpotLoading,
      },
      history: { perp: [], spot: [], isLoading: false },
      fills: { perp: [], spot: [], isLoading: false },
    },
    {
      perpByCoin: new Map([["ETH", perpMarket as unknown as PerpMarket]]),
      spotMarkets: spotMarkets as unknown as ReadonlyArray<SpotMarket>,
    },
  );
  return (
    <TwapActiveView
      rows={rows.active}
      isLoading={isPerpLoading || isSpotLoading}
      readOnly={readOnly}
      ordering={ACCOUNT_ACTIVITY_DEFAULT_ORDERINGS.twapActive}
      onOrderingChange={() => undefined}
    />
  );
}

function expectOfficialHeaders(): void {
  expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(
    EXPECTED_HEADERS,
  );
}

describe("TwapActiveView", () => {
  beforeEach(() => {
    canSubmit = true;
    perpStates = [perpTwap];
    spotStates = [];
    isPerpLoading = false;
    isSpotLoading = false;
    spotMarkets = [spotMarket];
    guardMock.mockReset().mockImplementation(() => canSubmit);
    twapCancel.mockReset().mockResolvedValue(undefined);
    vi.clearAllMocks();
  });

  it("perps / spot 都 settled-empty 时保留官方 10 列表头与 colSpan=10 空态行", () => {
    perpStates = [];
    spotStates = [];

    render(<ActiveHarness />);

    expectOfficialHeaders();
    const emptyState = screen.getByTestId("twap-active-empty");
    expect(emptyState.textContent).toBe("No TWAPs Yet");
    expect(emptyState.closest("td")?.getAttribute("colspan")).toBe("10");
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });

  it("无活动行且任一数据源 loading 时只显示 loading", () => {
    perpStates = [];
    isSpotLoading = true;

    render(<ActiveHarness />);

    expect(screen.getByTestId("twap-active-loading")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByTestId("twap-active-empty")).toBeNull();
  });

  it("perps 与 spot 活动行逐列对齐：perps 触发价 / 价格边界取读模型（官方价格格式），spot 读模型不发布印 --", () => {
    perpStates = [
      { ...perpTwap, triggerPrice: new BigNumber("2800"), stopPrice: new BigNumber("2900") },
    ];
    spotStates = [spotTwap];

    render(<ActiveHarness />);

    expectOfficialHeaders();
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);
    const perpRow = rows.find((row) => within(row).getAllByRole("cell")[0]?.textContent === "ETH");
    const spotRow = rows.find((row) => row.textContent?.includes("PURR/USDC"));
    if (!perpRow || !spotRow) throw new Error("Expected perps and spot TWAP rows");
    const perpCells = within(perpRow).getAllByRole("cell");
    const spotCells = within(spotRow).getAllByRole("cell");
    expect(perpCells).toHaveLength(10);
    expect(spotCells).toHaveLength(10);
    expect(perpCells[3]?.textContent).toBe("official:2500");
    expect(perpCells[5]?.textContent).toBe("official:2800");
    expect(perpCells[6]?.textContent).toBe("official:2900");
    expect(spotCells[5]?.textContent).toBe("--");
    expect(spotCells[6]?.textContent).toBe("--");
    expect(screen.queryByRole("columnheader", { name: "Randomize" })).toBeNull();
  });

  describe("Running Time / Total（SIGLA-1132）", () => {
    const START = 1_700_000_000_000;
    const runtimeCell = (): string | null | undefined =>
      within(screen.getAllByRole("row")[1] as HTMLElement).getAllByRole("cell")[4]?.textContent;

    it("普通行 HH:MM:SS / HH:MM:SS，Total 小时可超过 24", () => {
      vi.useFakeTimers({ now: START + 5000 });
      try {
        perpStates = [{ ...perpTwap, startTime: START, totalMinutes: 30 }];
        render(<ActiveHarness />);
        expect(runtimeCell()).toBe("00:00:05 / 00:30:00");
      } finally {
        vi.useRealTimers();
      }
    });

    it("3060 分钟单 Total 为 51:00:00", () => {
      vi.useFakeTimers({ now: START + 5000 });
      try {
        perpStates = [{ ...perpTwap, startTime: START, totalMinutes: 3060 }];
        render(<ActiveHarness />);
        expect(runtimeCell()).toBe("00:00:05 / 51:00:00");
      } finally {
        vi.useRealTimers();
      }
    });

    it("等待触发行只印 Untriggered，推进时钟后不变", () => {
      vi.useFakeTimers({ now: START + 5000 });
      try {
        perpStates = [
          {
            ...perpTwap,
            startTime: START,
            isWaitingForTrigger: true,
            triggerPrice: new BigNumber("2800"),
          },
        ];
        render(<ActiveHarness />);
        expect(runtimeCell()).toBe("Untriggered");
        act(() => {
          vi.advanceTimersByTime(60_000);
        });
        expect(runtimeCell()).toBe("Untriggered");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("perps 未带触发条件（HL 触发后置 null）时两列印 --", () => {
    render(<ActiveHarness />);

    expect(screen.getByTestId("twap-active-trigger").textContent).toBe("--");
    expect(screen.getByTestId("twap-active-max-min").textContent).toBe("--");
  });

  it("只读视角（第三方地址）去掉 Terminate 列，其余列照常", () => {
    spotStates = [spotTwap];

    render(<ActiveHarness readOnly />);

    expect(screen.getAllByRole("row").slice(1)).toHaveLength(2);
    expect(screen.queryByRole("columnheader", { name: "Terminate" })).toBeNull();
    expect(screen.queryAllByTestId("twap-terminate-btn")).toHaveLength(0);
  });

  it("Ready 时 perps Terminate 向 HL twapCancel 传递对应 asset 与权威 twapId", async () => {
    render(<ActiveHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Terminate" }));

    expect(guardMock).toHaveBeenCalledOnce();
    // perp asset identity = 主 DEX assetIndex。
    await waitFor(() => expect(twapCancel).toHaveBeenCalledWith({ a: 1, t: 7 }));
    // 两段式对齐官方 `terminating.twap` → `twap.terminated`（SIGLA-1071）。
    expect(toastMock.loading).toHaveBeenCalledWith("Terminating TWAP");
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith("TWAP terminated", { id: "toast-id" }),
    );
  });

  it("Ready 时 spot Terminate 向 HL twapCancel 传递对应 asset 与权威 twapId", async () => {
    perpStates = [];
    spotStates = [spotTwap];
    render(<ActiveHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Terminate" }));

    expect(guardMock).toHaveBeenCalledOnce();
    // asset identity = 10000 + spot assetIndex（与提交同源）。
    await waitFor(() => expect(twapCancel).toHaveBeenCalledWith({ a: 10_107, t: 91 }));
  });

  it("NeedsEnableTrading 时 Terminate 保持可发现，只打开说明窗且 mutation 不穿透", async () => {
    canSubmit = false;
    render(<ActiveHarness />);

    const button = screen.getByRole("button", { name: "Terminate" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);

    expect(guardMock).toHaveBeenCalledOnce();
    expect(twapCancel).not.toHaveBeenCalled();
    // 门挡下 run() resolve `{ ran: false }`：不得误报「TWAP terminated」。
    await Promise.resolve();
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("终止请求进行中时保持业务禁用", async () => {
    // 写口挂住不回：请求一直在路上。
    twapCancel.mockImplementation(() => new Promise(() => undefined));
    render(<ActiveHarness />);
    fireEvent.click(screen.getByTestId("twap-terminate-btn"));
    await waitFor(() =>
      expect((screen.getByTestId("twap-terminate-btn") as HTMLButtonElement).disabled).toBe(true),
    );
  });

  it("spot metadata 暂缺时 Terminate 保持业务禁用", () => {
    perpStates = [];
    spotStates = [spotTwap];
    spotMarkets = [];
    render(<ActiveHarness />);

    expect((screen.getByRole("button", { name: "Terminate" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
