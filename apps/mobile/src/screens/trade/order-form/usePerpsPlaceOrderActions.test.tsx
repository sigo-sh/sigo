// 下单确认接线（SIGLA-500 判据流向 + SIGLA-1911 功能自持原生确认 sheet）—— 真 `Sheet` + `OrderConfirmSheet`
// 驱动 `nativeSheetFake`，断言公开行为：共享 `confirmBeforeOrder` 逐字进 `usePlaceOrderAction`；确认 / 划走 /
// 卸载 / 身份切换恰好结算一次；确认只提交一次；run() 落地后才收 sheet，onSide 在原生关闭完成后才落定。
// 真提交 / 门 / in-flight 归成品写动作：本测试跑真 `useOrderTicket` + 真 `usePlaceOrderAction`（fake perps
// runtime 摆好市场 / ctx / 账户 / 费率 / 权威帧，草稿摆一张可提交的限价单），HL `order` 由测试 signer 的
// exchange 替身作答：它记下 wire 上的买卖方向，回执由内核分类。
import { act, type ReactNode } from "react";
import { Pressable } from "react-native";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, useOrderTicket } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  PerpMarket,
  seedOrderDraft,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress, L1ActionError } from "@sigla/shared-kernel";

import { nativeSheetFake } from "../../../ui/testing";
import { OrderConfirmSheet } from "./confirm/OrderConfirmSheet";
import { usePerpsPlaceOrderActions } from "./usePerpsPlaceOrderActions";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  confirmBeforeOrder: true,
  submitted: vi.fn<(side: string) => void>(),
  /** 未落定的提交：测试按需放行，用来观察「提交在途时 sheet 仍在场」。 */
  holdSubmit: null as Promise<void> | null,
  present: vi.fn(),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
}));
// 确认页 body 只留「确认」键：本测试钉的是 sheet 生命周期与提交次数，摘要行由 ConfirmSheet.test 管。
vi.mock("./confirm/ConfirmSheet", () => ({
  ConfirmSheet: ({
    onConfirm,
    isSubmitting,
  }: {
    readonly onConfirm: () => void;
    readonly isSubmitting: boolean;
  }) => (
    <Pressable
      testID="order-confirm-submit"
      accessibilityState={{ busy: isSubmitting }}
      onPress={onConfirm}
    />
  ),
}));
vi.mock("../DontShowAgainRow", () => ({
  useDontShowOrderConfirmAgain: () => ({
    isDontShowAgain: false,
    setDontShowAgain: () => undefined,
  }),
}));
vi.mock("../useWriteReceiptPresenter", () => ({
  useWriteReceiptPresenter: () => ({ present: mocks.present }),
}));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirmBeforeOrder: () => mocks.confirmBeforeOrder,
  useMaxSlippageBps: () => 50,
}));
const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });
const SHEET = "order-confirm-native-sheet";
const USER = asAddress("0x1111111111111111111111111111111111111111");

const BTC = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

/**
 * HL `order` 替身：记下 wire 上的方向（`b` = isBuy）；`holdSubmit` 未落定时挂在途中，它 reject 即 HL 拒单。
 * 受理回包 = 挂单 resting。
 */
const order = vi.fn(async (params: { orders: ReadonlyArray<{ b: boolean }> }) => {
  mocks.submitted(params.orders[0]?.b ? "buy" : "sell");
  if (mocks.holdSubmit !== null) await mocks.holdSubmit;
  return {
    status: "ok",
    response: { type: "order", data: { statuses: [{ resting: { oid: 578 } }] } },
  };
});

/** 受理回执（内核分类产物，只认状态，不钉 code 文案）。 */
const ACCEPTED = expect.objectContaining({ status: "accepted" });

/** 一张两侧都可提交的限价单：BTC 0.01 @ 61000，账户 10k 可用、cross 20x 权威帧已到。 */
function createRuntime() {
  return createTestPerpsRuntime({
    markets: [BTC],
    assetCtxs: {
      BTC: {
        markPx: "61000",
        prevDayPx: "60000",
        funding: "0.0000125",
        openInterest: "100",
        dayNtlVlm: "1",
        oraclePx: "61000",
        midPx: "61000",
        premium: null,
      },
    },
    mids: { BTC: "61000" },
    address: USER,
    accountSummary: new AccountSummary({
      address: USER,
      accountValue: "10000",
      totalMarginUsed: "0",
      withdrawable: "10000",
      positions: [],
    }),
    userFees: { dailyUserVlm: [], takerRate: "0.00045", makerRate: "0.00015" },
    frames: [
      {
        method: "activeAssetData",
        params: { user: USER, coin: "BTC" },
        data: {
          user: USER,
          coin: "BTC",
          leverage: { type: "cross", value: 20 },
          availableToTrade: ["10000", "10000"],
          maxTradeSzs: ["3", "3"],
          markPx: "61000",
        },
      },
    ],
  });
}
const roots: Root[] = [];

type Api = ReturnType<typeof usePerpsPlaceOrderActions>;

function Probe({
  identity,
  onReady,
}: {
  readonly identity: string;
  readonly onReady: (api: Api) => void;
}) {
  const ticket = useOrderTicket({
    market: BTC,
    address: USER,
    maxSlippageBps: 50,
    demand: ACTIVE_MARKET_DATA_DEMAND,
    readOtherChaseActiveCount: () => 0,
  });
  const api = usePerpsPlaceOrderActions({ ticket, interactionIdentity: identity });
  onReady(api);
  return <OrderConfirmSheet sheet={api.confirmSheet} />;
}

function Providers({ children }: { readonly children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, runtime)]}>
        <TestAccountProvider
          account={USER}
          signer={signer}
          accountMode={{ info: { userAbstraction: () => Promise.resolve("disabled") } }}
        >
          <TradingWriteIntentAdapterProvider
            gateKind="Ready"
            guard={() => true}
            requestEnableTrading={() => undefined}
            connect={() => undefined}
          >
            <I18nProvider i18n={i18n}>{children}</I18nProvider>
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

let runtime: ReturnType<typeof createRuntime>;
let queryClient: QueryClient;
const signer = createTestTradingSigner({ accountAddress: USER, exchange: { order } });

async function mount(identity = "0xA:BTC") {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  roots.push(renderer);
  let api: Api | undefined;
  const render = async (nextIdentity: string) => {
    await act(async () => {
      renderer.render(
        <Providers>
          <Probe
            identity={nextIdentity}
            onReady={(next) => {
              api = next;
            }}
          />
        </Providers>,
      );
    });
  };
  await render(identity);
  // 摆设帧在订阅建立后的微任务里推到、ctx 走 rAF 合帧：等一拍宏任务，票据输入就齐了。
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  if (api === undefined) throw new Error("hook not mounted");
  return { renderer, api: () => api as Api, rerender: render };
}

function submitButton(renderer: Root): TestInstance | undefined {
  return renderer.container.queryAll((node) => node.props.testID === "order-confirm-submit")[0];
}

async function tapConfirm(renderer: Root) {
  const button = submitButton(renderer);
  if (button === undefined) throw new Error("confirm button not rendered");
  await act(async () => (button.props.onPress as () => void)());
}

describe("usePerpsPlaceOrderActions", () => {
  beforeEach(() => {
    nativeSheetFake.reset();
    mocks.confirmBeforeOrder = true;
    mocks.holdSubmit = null;
    mocks.present.mockClear();
    mocks.submitted.mockReset();
    order.mockClear();
    runtime = createRuntime();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    seedOrderDraft({ tab: "limit", price: "61000", sizeInput: "0.01", tif: "Gtc" }, "BTC");
  });

  afterEach(async () => {
    for (const root of roots.splice(0)) await act(async () => root.unmount());
  });

  it.each(["buy", "sell"] as const)("%s 侧的确认判据取共享设置而不是写死 true", async (side) => {
    mocks.confirmBeforeOrder = false;
    const { api } = await mount();
    await act(async () => {
      await api().onSide(side);
    });
    // 共享设置关掉 ⇒ 该侧不开确认 sheet、直接提交。
    expect(nativeSheetFake.sheet(SHEET).presentCalls).toBe(0);
    expect(mocks.submitted).toHaveBeenCalledExactlyOnceWith(side);
  });

  it.each(["buy", "sell"] as const)(
    "确认开启时 %s 先呈现确认 sheet，确认后提交一次，原生关闭完成后 onSide 才落定",
    async (side) => {
      const { renderer, api } = await mount();
      let result: Promise<unknown> | undefined;
      await act(async () => {
        result = api().onSide(side);
      });
      expect(nativeSheetFake.sheet(SHEET).mounted).toBe(true);
      expect(mocks.submitted).not.toHaveBeenCalled();

      await tapConfirm(renderer);
      await expect(result).resolves.toEqual({ ran: true, result: ACCEPTED });

      expect(mocks.submitted).toHaveBeenCalledExactlyOnceWith(side);
      expect(nativeSheetFake.sheet(SHEET).dismissCalls).toBe(1);
      expect(nativeSheetFake.sheet(SHEET).mounted).toBe(false);
    },
  );

  it("提交在途期间确认 sheet 留在场上转 spinner，run() 落地后才收", async () => {
    let release = () => undefined as void;
    mocks.holdSubmit = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { renderer, api } = await mount();
    await act(async () => {
      void api().onSide("buy");
    });
    await tapConfirm(renderer);

    expect(mocks.submitted).toHaveBeenCalledOnce();
    expect((submitButton(renderer)?.props.accessibilityState as { busy: boolean }).busy).toBe(true);
    expect(nativeSheetFake.sheet(SHEET).dismissCalls).toBe(0);

    await act(async () => release());
    // 回执先交 presenter（它自己等 sheet idle 再露面），再收 sheet（ADR-0187 + SIGLA-623）。
    expect(mocks.present).toHaveBeenCalledExactlyOnceWith(ACCEPTED, expect.any(String));
    expect(nativeSheetFake.sheet(SHEET).mounted).toBe(false);
  });

  it("确认关闭时不呈现确认 sheet，直接提交一次", async () => {
    mocks.confirmBeforeOrder = false;
    const { api } = await mount();
    await act(async () => {
      await api().onSide("buy");
    });
    expect(nativeSheetFake.sheet(SHEET).presentCalls).toBe(0);
    expect(mocks.submitted).toHaveBeenCalledExactlyOnceWith("buy");
  });

  it("划走确认 sheet = 取消：不提交，onSide 落定为未执行，之后可再次确认", async () => {
    const { renderer, api } = await mount();
    let first: Promise<unknown> | undefined;
    await act(async () => {
      first = api().onSide("buy");
    });
    await act(async () => nativeSheetFake.sheet(SHEET).userDismiss());
    await expect(first).resolves.toEqual({ ran: false });
    expect(mocks.submitted).not.toHaveBeenCalled();

    await act(async () => {
      void api().onSide("buy");
    });
    expect(nativeSheetFake.sheet(SHEET).mounted).toBe(true);
    await tapConfirm(renderer);
    expect(mocks.submitted).toHaveBeenCalledExactlyOnceWith("buy");
  });

  it("连点确认键与跨侧连点都只提交一次", async () => {
    const { renderer, api } = await mount();
    let second: Promise<unknown> | undefined;
    await act(async () => {
      void api().onSide("buy");
      second = api().onSide("sell");
    });
    await expect(second).resolves.toBeUndefined();
    const button = submitButton(renderer);
    await act(async () => {
      (button?.props.onPress as () => void)();
      (button?.props.onPress as () => void)();
    });
    expect(mocks.submitted).toHaveBeenCalledExactlyOnceWith("buy");
    expect(nativeSheetFake.sheet(SHEET).presentCalls).toBe(1);
  });

  it("关闭中再点下单被吞，离场完成后的新一次才重新呈现", async () => {
    nativeSheetFake.autoSettle = false;
    const { renderer, api } = await mount();
    let first: Promise<unknown> | undefined;
    await act(async () => {
      first = api().onSide("buy");
    });
    await act(async () => nativeSheetFake.sheet(SHEET).completePresent());
    await tapConfirm(renderer);
    // run() 已落地、sheet 正在离场：此时再点被吞，不会叠第二次确认。
    let duringClose: Promise<unknown> | undefined;
    await act(async () => {
      duringClose = api().onSide("buy");
    });
    await expect(duringClose).resolves.toBeUndefined();
    await act(async () => nativeSheetFake.sheet(SHEET).completeDismiss());
    await expect(first).resolves.toEqual({ ran: true, result: ACCEPTED });
    expect(nativeSheetFake.sheet(SHEET).presentCalls).toBe(1);
    expect(mocks.submitted).toHaveBeenCalledOnce();
  });

  it("票据身份切换（换市场 / 账户）作废在场的确认：不提交，Promise 照样落定", async () => {
    const { api, rerender } = await mount("0xA:BTC");
    let result: Promise<unknown> | undefined;
    await act(async () => {
      result = api().onSide("buy");
    });
    await rerender("0xA:ETH");
    await expect(result).resolves.toEqual({ ran: false });
    expect(mocks.submitted).not.toHaveBeenCalled();
    expect(nativeSheetFake.sheet(SHEET).mounted).toBe(false);
  });

  it("身份切换后、旧确认页离场动画期间再点确认，也不提交旧意图", async () => {
    nativeSheetFake.autoSettle = false;
    const { renderer, api, rerender } = await mount("0xA:BTC");
    let result: Promise<unknown> | undefined;
    await act(async () => {
      result = api().onSide("buy");
    });
    await act(async () => nativeSheetFake.sheet(SHEET).completePresent());
    await rerender("0xB:BTC");
    // 旧 body 仍在离场动画里：点确认必须无效。
    await tapConfirm(renderer);
    await act(async () => nativeSheetFake.sheet(SHEET).completeDismiss());
    await expect(result).resolves.toEqual({ ran: false });
    expect(mocks.submitted).not.toHaveBeenCalled();
  });

  // 成品写动作的 run() 永不抛（失败一律折成回执，ADR-0187）：失败路径用 HL 拒单驱动——确认 sheet 照样收起，
  // 拒单可安全重试，之后可再次下单。
  it("提交失败（HL 拒单）也收起确认 sheet，不留转圈的确认页；之后可再次下单", async () => {
    const failing = Promise.reject(new L1ActionError("rejected", "boom"));
    failing.catch(() => undefined); // 只让替身的 await 看到拒绝，不算未处理
    mocks.holdSubmit = failing;
    const { renderer, api } = await mount();
    let result: Promise<unknown> | undefined;
    await act(async () => {
      result = api().onSide("buy");
    });
    await tapConfirm(renderer);
    await expect(result).resolves.toEqual({
      ran: true,
      result: expect.objectContaining({ status: "rejected" }),
    });
    expect(nativeSheetFake.sheet(SHEET).mounted).toBe(false);

    mocks.holdSubmit = null;
    await act(async () => {
      void api().onSide("buy");
    });
    expect(nativeSheetFake.sheet(SHEET).presentCalls).toBe(2);
  });

  it("所属面卸载时确认结算为取消，不悬挂 run()", async () => {
    const { renderer, api } = await mount();
    let result: Promise<unknown> | undefined;
    await act(async () => {
      result = api().onSide("sell");
    });
    await act(async () => renderer.unmount());
    await expect(result).resolves.toEqual({ ran: false });
    expect(mocks.submitted).not.toHaveBeenCalled();
  });

  it("原生呈现失败按未确认结算，不提交、不悬挂", async () => {
    nativeSheetFake.autoSettle = false;
    const { api } = await mount();
    let result: Promise<unknown> | undefined;
    await act(async () => {
      result = api().onSide("buy");
    });
    await act(async () => nativeSheetFake.sheet(SHEET).failPresent(new Error("boom")));
    await expect(result).resolves.toEqual({ ran: false });
    expect(mocks.submitted).not.toHaveBeenCalled();
  });
});
