// @vitest-environment jsdom
import type { ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider, type TradingWriteIntentControl } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  AccountSummary,
  clearinghouseStateWireOf,
  createTestPerpsRuntime,
  hlRejectError,
  hlTransportError,
  PerpMarket,
  Position,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, L1ActionError, type Address } from "@sigla/shared-kernel";

import { TradingModeRow } from "./TradingModeRow";

const { toastMock } = vi.hoisted(() => ({
  toastMock: {
    loading: vi.fn(() => "toast-id"),
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock("sonner", () => ({ toast: toastMock }));

/** HL `updateLeverage` 受理回包（`{"status":"ok"}`）。 */
const OK = { status: "ok", response: { type: "default" } };

function createDeferred(): {
  promise: Promise<unknown>;
  resolve: (value: unknown) => void;
} {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

i18n.load("en-US", {});
i18n.activate("en-US");

/**
 * 读写全走真 hook（ADR-0323 §5）：fake perps runtime 推 `(user, coin)` 的 `activeAssetData` 权威帧
 * （`useResolvedTradingMode` 读它），持仓经 `allDexsClearinghouseState` 帧喂真 `usePositionForMarket` /
 * `assessMarginModeSwitch`；`updateLeverage` 由测试 signer 的 exchange 替身作答，回执由内核分类。
 * 会话 + signer 走 `@sigla/account/testing`，真 `useMasterAddress` / `useTradingWriteEntryAction` /
 * `useTradingWriteEffectRunner` 照跑；门只经适配 Provider 摆成 spy（guard 计数仍可断）。
 */
let accountSeq = 0;
/** 未确认写按 `(user, coin)` 记在模块级 store（SIGLA-498）：每个用例换一个账户地址，互不串扰。 */
let master: Address;
let runtime: TestPerpsRuntime | undefined;
const updateLeverage = vi.fn<(params: unknown) => Promise<unknown>>();
const tradingIntentGuardMock = vi.fn();
const canSubmitMock = vi.fn();

interface Authority {
  readonly leverage: number;
  readonly marginMode: "cross" | "isolated";
}

function capacityData(coin: string, authority: Authority) {
  return {
    user: master,
    coin,
    leverage:
      authority.marginMode === "cross"
        ? { type: "cross", value: authority.leverage }
        : { type: "isolated", value: authority.leverage, rawUsd: "0" },
    availableToTrade: ["1000", "1000"],
    maxTradeSzs: ["10", "10"],
    markPx: "100",
  };
}

/** 后台权威值刷新：推一帧新的 `activeAssetData`。 */
async function pushAuthority(coin: string, authority: Authority): Promise<void> {
  await act(async () => {
    runtime?.sdk.push("activeAssetData", { user: master, coin }, capacityData(coin, authority));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function accountOf(positions: Position[]): AccountSummary {
  return new AccountSummary({
    address: master,
    accountValue: positions.length > 0 ? "10000" : "0",
    totalMarginUsed: "0",
    withdrawable: positions.length > 0 ? "10000" : "0",
    positions,
  });
}

interface RowSetup {
  readonly authority?: Authority;
  /** 主 DEX 账户摘要（主 DEX 市场的持仓经 `useAccountSummary` 读）。 */
  readonly accountSummary?: AccountSummary;
  readonly clearinghouseStates?: ReadonlyArray<readonly [string, unknown]>;
}

async function renderRow(targetMarket: PerpMarket = market, setup: RowSetup = {}) {
  const intent: TradingWriteIntentControl = {
    gateKind: canSubmitMock() ? "Ready" : "NeedsEnableTrading",
    guard: tradingIntentGuardMock,
    requestEnableTrading: vi.fn(),
    connect: vi.fn(),
  };
  const testRuntime = createTestPerpsRuntime({
    markets: [targetMarket],
    address: master,
    ...(setup.accountSummary ? { accountSummary: setup.accountSummary } : {}),
    ...(setup.clearinghouseStates ? { clearinghouseStates: setup.clearinghouseStates } : {}),
    frames: [
      {
        method: "activeAssetData",
        params: { user: master, coin: targetMarket.coin },
        data: capacityData(
          targetMarket.coin,
          setup.authority ?? { leverage: 10, marginMode: "cross" },
        ),
      },
    ],
  });
  runtime = testRuntime;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const signer = createTestTradingSigner({
    accountAddress: master,
    exchange: { updateLeverage },
  });
  const view = rtlRender(<TradingModeRow market={targetMarket} />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <I18nProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, testRuntime)]}>
            <TestAccountProvider account={master} signer={signer}>
              <TradingWriteIntentAdapterProvider {...intent}>
                {children}
              </TradingWriteIntentAdapterProvider>
            </TestAccountProvider>
          </RuntimeRegistryProvider>
        </QueryClientProvider>
      </I18nProvider>
    ),
  });
  // 订阅在微任务里建立、权威帧随后推到：等一拍宏任务（含 rAF 合帧）再交给用例。
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return { ...view, intent };
}

/** 配置入口经真写动作 `run()`（async）放行后才开窗：点完等微任务与 then 落完。 */
async function openEntry(name: string): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name }));
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

const BTC_FIELDS = {
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
} as const;
const market = new PerpMarket(BTC_FIELDS);

const tieredMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
  marginTiers: [
    { lowerBound: new BigNumber(0), maxLeverage: 25 },
    { lowerBound: new BigNumber(20_000), maxLeverage: 10 },
    { lowerBound: new BigNumber(50_000), maxLeverage: 5 },
    { lowerBound: new BigNumber(200_000), maxLeverage: 3 },
  ],
});

vi.mock("@/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/account")>()),
  AccountTypeDialog: () => <button type="button">Account Type</button>,
}));

vi.mock("../../usePerpsOrderBookQuote", () => ({
  usePerpsOrderBookQuote: () => ({ quoteCoin: "USDC", supportsQuoteUnit: true }),
}));

beforeEach(() => {
  Object.defineProperty(window, "innerWidth", { value: 1920, configurable: true });
  accountSeq += 1;
  master = asAddress(`0x${accountSeq.toString(16).padStart(40, "0")}`);
  canSubmitMock.mockReset();
  canSubmitMock.mockReturnValue(true);
  tradingIntentGuardMock.mockReset();
  tradingIntentGuardMock.mockReturnValue(true);
  updateLeverage.mockReset();
  updateLeverage.mockResolvedValue(OK);
  for (const fn of Object.values(toastMock)) fn.mockClear();
});

afterEach(() => {
  cleanup();
  runtime = undefined;
});

describe("TradingModeRow Margin Mode 弹窗", () => {
  it("NeedsEnableTrading 时两个配置入口都交给统一写意图门且不打开原弹窗", async () => {
    tradingIntentGuardMock.mockReturnValue(false);

    await renderRow();

    await openEntry("Cross");
    await openEntry("10x");

    expect(tradingIntentGuardMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Adjust Leverage" })).toBeNull();
    expect(updateLeverage).not.toHaveBeenCalled();
  });

  // 「gate 快照已失效但 guard callback 尚未刷新时仍不得打开配置弹窗」随 SIGLA-446 删除：
  // 它断的是壳自己写的 `canSubmit && guard()` 双保险，而壳现在**取不到 gate**（ADR-0108），
  // 这条断言在类型上已不可表达。它保护的不变量（快照过期）改由成品写动作的 run() 在提交前
  // 重验承担，覆盖在 contexts/perps/.../useAccountSettingActions.test.tsx。

  it("挂单状态不参与 gate，选项可用且确认只提交一次 updateLeverage", async () => {
    await renderRow();

    await openEntry("Cross");

    expect(screen.getByRole("heading", { name: "Margin Mode" })).toBeTruthy();
    expect(screen.getByText("BTC-USDC · applies to this contract only")).toBeTruthy();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    // 无持仓 ⇒ 真 `assessMarginModeSwitch` 不挡：选项可用、无受限提示。
    expect(screen.queryByTestId("margin-mode-block-hint")).toBeNull();
    expect(
      screen.getAllByRole("radio").some((radio) => (radio as HTMLButtonElement).disabled),
    ).toBe(false);
    expect(screen.getByRole("radio", { name: "Cross" }).getAttribute("data-state")).toBe("checked");

    fireEvent.click(screen.getByRole("radio", { name: "Isolated" }));
    expect(screen.getByRole("radio", { name: "Isolated" }).getAttribute("data-state")).toBe(
      "checked",
    );

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    // 切模式 = 一笔 `updateLeverage`：isCross 取目标模式，杠杆补齐为当前权威值。
    await waitFor(() => {
      expect(updateLeverage).toHaveBeenCalledWith(
        expect.objectContaining({ asset: 0, isCross: false, leverage: 10 }),
      );
      expect(updateLeverage).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId("margin-mode-dialog")).toBeNull();
    });
    // 开窗一次 + 成品写动作在提交前重验一次（ADR-0108：run() 恒安全）。
    expect(tradingIntentGuardMock).toHaveBeenCalledTimes(2);
  });

  it("确认前 readiness 失效时关闭配置流程且 mutation 不穿透", async () => {
    await renderRow();
    await openEntry("Cross");
    fireEvent.click(screen.getByRole("radio", { name: "Isolated" }));
    canSubmitMock.mockReturnValue(false);
    tradingIntentGuardMock.mockReturnValue(false);

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    // 门重验现在在写动作的 run() 里，落在一个微任务后；断的还是同一件事。
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(tradingIntentGuardMock).toHaveBeenCalledTimes(2);
    expect(updateLeverage).not.toHaveBeenCalled();

    canSubmitMock.mockReturnValue(true);
    tradingIntentGuardMock.mockReturnValue(true);
    await openEntry("Cross");
    expect(screen.getByRole("radio", { name: "Cross" }).getAttribute("data-state")).toBe("checked");
  });

  it.each([
    {
      currentMode: "cross" as const,
      currentLabel: "Cross",
      targetMode: "isolated" as const,
      targetLabel: "Isolated",
      loading: "Pending change to use isolated margin mode",
      success: "Using isolated margin mode",
    },
    {
      currentMode: "isolated" as const,
      currentLabel: "Isolated",
      targetMode: "cross" as const,
      targetLabel: "Cross",
      loading: "Pending change to use cross margin mode",
      success: "Using cross margin mode",
    },
  ])(
    "$currentLabel → $targetLabel 立即配置 pending，受理后同一 toast 落官方文案并关闭",
    async ({ currentMode, currentLabel, targetMode, targetLabel, loading, success }) => {
      // 写口挂住不回 = in-flight：真写动作的 isPending 由它驱动。
      const deferred = createDeferred();
      updateLeverage.mockReturnValueOnce(deferred.promise);

      await renderRow(market, { authority: { leverage: 10, marginMode: currentMode } });
      await openEntry(currentLabel);
      fireEvent.click(screen.getByRole("radio", { name: targetLabel }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

      await waitFor(() => expect(updateLeverage).toHaveBeenCalledOnce());
      expect(updateLeverage).toHaveBeenCalledWith(
        expect.objectContaining({ asset: 0, isCross: targetMode === "cross", leverage: 10 }),
      );

      await waitFor(() => expect(toastMock.loading).toHaveBeenCalledWith(loading));
      const confirm = screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement;
      expect(confirm.disabled).toBe(true);
      fireEvent.click(confirm);
      expect(updateLeverage).toHaveBeenCalledOnce();

      await act(async () => {
        deferred.resolve(OK);
        await deferred.promise;
      });
      await waitFor(() => {
        expect(toastMock.success).toHaveBeenCalledWith(success, { id: "toast-id" });
        expect(screen.queryByTestId("margin-mode-dialog")).toBeNull();
      });
    },
  );

  // ADR-0311：code → 文案 + 处置的映射。受理关窗；被拒 / 未发出留窗保留草稿；结果不明留窗（不报拒绝）。
  const HL_REJECT =
    "Isolated position does not have sufficient margin available to decrease leverage. To decrease leverage, add margin to the position.";
  it.each([
    {
      name: "HL 拒透出原文",
      reply: () => Promise.reject(hlRejectError(HL_REJECT)),
      tone: "error" as const,
      message: HL_REJECT,
    },
    {
      // HL 没给可读原因时才用兜底串，且刻意不承诺「再试一次」（SIGLA-100）。
      name: "HL 拒无原文落兜底",
      reply: () => Promise.reject(hlRejectError("")),
      tone: "error" as const,
      message: "Margin mode update failed",
    },
    {
      name: "未发出",
      // 请求从未发出（preDispatch）且不带原因：落通用「未发出」文案（带原因时会拼进文案，另由文案映射测）。
      reply: () => Promise.reject(new L1ActionError("preDispatch", "")),
      tone: "error" as const,
      message: "Your order was not sent. Please try again.",
    },
    {
      // SIGLA-498：未确认的写不得伪装成链上拒绝，也不得当成功关窗。
      name: "结果不明落中性提醒",
      reply: () => Promise.reject(hlTransportError("network down")),
      tone: "warning" as const,
      message: "We couldn't confirm this update. Checking Hyperliquid for the latest value.",
    },
  ])("$name：toast 映射且留窗保留草稿", async ({ reply, tone, message }) => {
    updateLeverage.mockImplementationOnce(reply);

    await renderRow();
    await openEntry("Cross");
    fireEvent.click(screen.getByRole("radio", { name: "Isolated" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(toastMock[tone]).toHaveBeenCalledWith(message, undefined));
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(screen.getByTestId("margin-mode-dialog")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Isolated" }).getAttribute("data-state")).toBe(
      "checked",
    );
  });

  it("受限态保留提示，并禁用选项与确认按钮", async () => {
    // 本市场有仓 ⇒ 真 `assessMarginModeSwitch` 判 hasPosition。
    const btcLong = new Position({
      coin: "BTC",
      signedSize: "0.5",
      entryPrice: "100000",
      leverage: 10,
      marginMode: "cross",
    });
    await renderRow(market, { accountSummary: accountOf([btcLong]) });
    await openEntry("Cross");

    expect(screen.getByTestId("margin-mode-block-hint").textContent).toContain(
      "Close your open position in this market to switch margin mode.",
    );
    expect(
      screen.getAllByRole("radio").every((radio) => (radio as HTMLButtonElement).disabled),
    ).toBe(true);
    expect((screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("HIP-3 市场有仓时（SIGLA-1310）：gate 认的是该 DEX 上的持仓，不是主 DEX 摘要", async () => {
    const xyzMarket = new PerpMarket({
      coin: "xyz:TSLA",
      assetIndex: 100001,
      perpDex: "xyz",
      szDecimals: 3,
      maxLeverage: 10,
      onlyIsolated: false,
      isDelisted: false,
    });
    const tsla = new Position({
      coin: "xyz:TSLA",
      signedSize: "0.04",
      entryPrice: "378.48",
      leverage: 10,
      marginMode: "cross",
    });
    // 主 DEX 空仓、xyz DEX 有仓：真 `usePositionForMarket` 按 perpDex 取到 TSLA 仓，gate 据此挡切换。
    await renderRow(xyzMarket, {
      clearinghouseStates: [
        ["", clearinghouseStateWireOf(accountOf([]))],
        ["xyz", clearinghouseStateWireOf(accountOf([tsla]))],
      ],
    });
    await openEntry("Cross");

    expect(screen.getByTestId("margin-mode-block-hint").textContent).toContain(
      "Close your open position in this market to switch margin mode.",
    );
  });
});

describe("TradingModeRow Adjust Leverage 弹窗", () => {
  it.each([
    [740, "drawer-content"],
    [1000, "drawer-content"],
    [1001, "dialog-content"],
    [1920, "dialog-content"],
  ])("%ipx 使用 %s 承载同一完整控件集", async (width, slot) => {
    Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
    await renderRow();
    await openEntry("10x");

    const content = screen.getByTestId("leverage-dialog");
    expect(content.getAttribute("data-slot")).toBe(slot);
    expect(within(content).getByText("BTC-USDC · current leverage 10x")).toBeTruthy();
    expect(within(content).getAllByRole("textbox", { name: "Adjust Leverage" })).toHaveLength(1);
    expect(within(content).getByRole("button", { name: "Decrease leverage" })).toBeTruthy();
    expect(within(content).getByRole("button", { name: "Increase leverage" })).toBeTruthy();
    expect(within(content).getByTestId("leverage-marks").textContent).toBe("1x13x25x38x50x");
    expect(within(content).getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(
      (within(content).getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(within(content).getAllByTestId("leverage-risk-note")).toHaveLength(1);
  });

  it("金额随杠杆实时变化，无上界或无效草稿隐藏金额行，风险提示常驻", async () => {
    await renderRow(tieredMarket);

    await openEntry("10x");

    expect(screen.queryByText(/Control the leverage used for/)).toBeNull();

    const expectRiskNote = (): void => {
      expect(screen.getAllByTestId("leverage-risk-note").map((note) => note.textContent)).toEqual([
        "Note that setting a higher leverage increases the risk of liquidation.",
      ]);
    };
    expectRiskNote();

    const rowText = (): string[] =>
      screen.getAllByTestId("leverage-max-position").map((row) => row.textContent ?? "");
    expect(rowText()).toEqual(["Max position size$50,000"]);

    const input = within(screen.getByTestId("leverage-editor")).getByRole("textbox", {
      name: "Adjust Leverage",
    });
    fireEvent.change(input, { target: { value: "15" } });
    expect(rowText()).toEqual(["Max position size$20,000"]);
    expectRiskNote();

    fireEvent.change(input, { target: { value: "25" } });
    expectRiskNote();

    // 无上界档与无效草稿都隐藏金额行，风险提示不随草稿消失。
    fireEvent.change(input, { target: { value: "1" } });
    expect(screen.queryAllByTestId("leverage-max-position")).toHaveLength(0);
    expectRiskNote();
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.queryAllByTestId("leverage-max-position")).toHaveLength(0);
    expectRiskNote();
  });

  it("桌面稿展示可靠控件，修改后携带最新保证金模式提交", async () => {
    await renderRow();

    await openEntry("10x");

    expect(screen.getByRole("heading", { name: "Adjust Leverage" })).toBeTruthy();
    expect(screen.getByText("BTC-USDC · current leverage 10x")).toBeTruthy();

    const editor = screen.getByTestId("leverage-editor");
    expect(
      (within(editor).getByRole("textbox", { name: "Adjust Leverage" }) as HTMLInputElement).value,
    ).toBe("10");
    expect(within(editor).getByRole("button", { name: "Decrease leverage" })).toBeTruthy();
    expect(within(editor).getByRole("button", { name: "Increase leverage" })).toBeTruthy();
    expect(within(editor).getByTestId("leverage-marks").textContent).toBe("1x13x25x38x50x");
    expect(within(editor).queryByText("Margin required")).toBeNull();
    expect(within(editor).queryByText("Maximum openable")).toBeNull();
    expect(within(editor).queryByText("Higher leverage increases liquidation risk")).toBeNull();

    const confirm = within(editor).getByRole("button", { name: "Confirm" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    // 开窗后权威值转 isolated（杠杆不变）：提交须带上最新的保证金模式。
    await pushAuthority("BTC", { leverage: 10, marginMode: "isolated" });
    fireEvent.keyDown(within(editor).getByRole("slider"), { key: "ArrowRight" });
    expect(
      (within(editor).getByRole("textbox", { name: "Adjust Leverage" }) as HTMLInputElement).value,
    ).toBe("11");
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(updateLeverage).toHaveBeenCalledWith(
        expect.objectContaining({ asset: 0, isCross: false, leverage: 11 }),
      );
      expect(screen.queryByTestId("leverage-dialog")).toBeNull();
    });
  });

  it("整数输入允许空中间态，越界拒键，失焦时恢复或钳制到市场下界", async () => {
    const user = userEvent.setup();
    await renderRow(tieredMarket);
    await openEntry("10x");

    const editor = screen.getByTestId("leverage-editor");
    const input = within(editor).getByRole("textbox", {
      name: "Adjust Leverage",
    }) as HTMLInputElement;
    const confirm = within(editor).getByRole("button", { name: "Confirm" }) as HTMLButtonElement;

    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(confirm.disabled).toBe(true);

    fireEvent.blur(input);
    expect(input.value).toBe("10");

    await user.clear(input);
    await user.type(input, "3");
    await user.type(input, "0");
    expect(input.value).toBe("3");
    expect(within(editor).getByRole("slider").getAttribute("aria-valuenow")).toBe("3");
    expect(confirm.disabled).toBe(false);
    fireEvent.blur(input);
    expect(input.value).toBe("3");

    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.blur(input);
    expect(input.value).toBe("1");

    fireEvent.change(input, { target: { value: "12a" } });
    expect(input.value).toBe("1");
  });

  it("点击比例刻度直接更新杠杆草稿", async () => {
    const user = userEvent.setup();
    await renderRow();
    await openEntry("10x");

    const editor = screen.getByTestId("leverage-editor");
    const mark = within(editor).getByRole("button", { name: "25x" });
    expect(mark.getAttribute("aria-pressed")).toBe("false");

    await user.click(mark);

    expect(
      (within(editor).getByRole("textbox", { name: "Adjust Leverage" }) as HTMLInputElement).value,
    ).toBe("25");
    expect(mark.getAttribute("aria-pressed")).toBe("true");
    expect(
      (within(editor).getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("后台权威值刷新不覆盖草稿，并立即参与副标题与 no-op 判断", async () => {
    await renderRow();
    await openEntry("10x");

    let editor = screen.getByTestId("leverage-editor");
    const input = within(editor).getByRole("textbox", {
      name: "Adjust Leverage",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "20" } });

    await pushAuthority("BTC", { leverage: 11, marginMode: "cross" });
    editor = screen.getByTestId("leverage-editor");

    expect(screen.getByText("BTC-USDC · current leverage 11x")).toBeTruthy();
    expect(
      (within(editor).getByRole("textbox", { name: "Adjust Leverage" }) as HTMLInputElement).value,
    ).toBe("20");
    expect(
      (within(editor).getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled,
    ).toBe(false);

    fireEvent.change(within(editor).getByRole("textbox", { name: "Adjust Leverage" }), {
      target: { value: "11" },
    });
    expect(
      (within(editor).getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(updateLeverage).not.toHaveBeenCalled();
  });

  it.each([
    [740, "drawer-overlay"],
    [1000, "drawer-overlay"],
    [1920, "dialog-overlay"],
  ])("%ipx pending 时锁定编辑与关闭入口，失败后保留草稿", async (width, overlaySlot) => {
    Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
    const user = userEvent.setup();
    // 第一笔 HL 拒（留窗保留草稿），第二笔挂住不回 = in-flight（真写动作 isPending）。
    updateLeverage
      .mockRejectedValueOnce(hlRejectError("rejected"))
      .mockReturnValueOnce(new Promise<never>(() => undefined));

    await renderRow();
    await openEntry("10x");
    const editor = screen.getByTestId("leverage-editor");
    fireEvent.click(within(editor).getByRole("button", { name: "Increase leverage" }));
    fireEvent.click(within(editor).getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(updateLeverage).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("leverage-dialog")).toBeTruthy();
      expect(
        (within(editor).getByRole("textbox", { name: "Adjust Leverage" }) as HTMLInputElement)
          .value,
      ).toBe("11");
    });

    fireEvent.click(within(editor).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(updateLeverage).toHaveBeenCalledTimes(2));
    const pendingEditor = screen.getByTestId("leverage-editor");
    const pendingInput = within(pendingEditor).getByRole("textbox", {
      name: "Adjust Leverage",
    }) as HTMLInputElement;
    await user.type(pendingInput, "12");

    expect(pendingInput.disabled).toBe(true);
    expect(pendingInput.value).toBe("11");
    expect(
      (
        within(pendingEditor).getByRole("button", {
          name: "Decrease leverage",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        within(pendingEditor).getByRole("button", {
          name: "Increase leverage",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (within(pendingEditor).getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (within(pendingEditor).getByRole("button", { name: "Confirm" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(within(pendingEditor).getByRole("slider").getAttribute("data-disabled")).not.toBeNull();
    expect(
      (within(pendingEditor).getByRole("button", { name: "25x" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    const overlay = document.querySelector<HTMLElement>(`[data-slot="${overlaySlot}"]`);
    expect(overlay).not.toBeNull();
    await user.click(overlay!);
    expect(screen.getByTestId("leverage-dialog")).toBeTruthy();
  });

  it("编辑态的 X 与遮罩均丢弃草稿并关闭", async () => {
    const user = userEvent.setup();
    await renderRow();
    await openEntry("10x");
    let editor = screen.getByTestId("leverage-editor");
    fireEvent.click(within(editor).getByRole("button", { name: "Increase leverage" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByTestId("leverage-dialog")).toBeNull());

    await openEntry("10x");
    editor = screen.getByTestId("leverage-editor");
    expect(
      (within(editor).getByRole("textbox", { name: "Adjust Leverage" }) as HTMLInputElement).value,
    ).toBe("10");
    const overlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');
    expect(overlay).not.toBeNull();
    await user.click(overlay!);
    await waitFor(() => expect(screen.queryByTestId("leverage-dialog")).toBeNull());
  });

  it("取消时丢弃草稿，重新打开后从最新权威值初始化", async () => {
    await renderRow();
    await openEntry("10x");
    let editor = screen.getByTestId("leverage-editor");
    fireEvent.click(within(editor).getByRole("button", { name: "Increase leverage" }));
    fireEvent.click(within(editor).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("leverage-dialog")).toBeNull();

    await pushAuthority("BTC", { leverage: 12, marginMode: "cross" });
    await openEntry("12x");
    editor = screen.getByTestId("leverage-editor");
    expect(
      (within(editor).getByRole("textbox", { name: "Adjust Leverage" }) as HTMLInputElement).value,
    ).toBe("12");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("leverage-dialog")).toBeNull();
  });

  it("低最大杠杆市场去重比例刻度", async () => {
    const lowLeverageMarket = new PerpMarket({
      coin: "LOW",
      assetIndex: 7,
      szDecimals: 2,
      maxLeverage: 3,
      onlyIsolated: false,
      isDelisted: false,
    });

    await renderRow(lowLeverageMarket, { authority: { leverage: 3, marginMode: "cross" } });
    await openEntry("3x");

    expect(screen.getByTestId("leverage-marks").textContent).toBe("1x2x3x");
  });
});
