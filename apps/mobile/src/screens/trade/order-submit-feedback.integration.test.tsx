// @vitest-environment jsdom
/**
 * Mobile 下单纵向接线：真实 TradingWriteAction + 功能自持确认 sheet（真 `Sheet` + sheet-presence 观察信号，
 * ADR-0233）+ Mobile 回执呈现 + 壳级反馈通道，只替换原生 sheet 库（`nativeSheetFake`）与票据的写口（内核回执，
 * ADR-0187）两个系统边界。壳只测「回执 → 呈现」。
 *
 * SIGLA-623 AC-5：toast 与触觉的「两段式」从业务调用点消失，呈现时序内建在
 * `useWriteReceiptPresenter` 的呈现调度器（sheet-idle 信号，ADR-0204）与 `platform/feedback`（defer-until-idle）。
 * 本文件的时序断言保留原意——提交按下时不震、结果等 confirmation 真正退出后才露面——只把
 * 「读渲染树里的 toast 文本」换成「断言 notify 的调用形状」（toast 渲染归 sonner，jsdom 不渲）。
 */
import { act, type ReactNode } from "react";
import { Pressable } from "react-native";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
  type EnableTradingExplainerProps,
} from "@sigla/account";
import {
  type OrderDraftVars,
  type PerpsOrderReceipt,
  type PerpsOrderTicketController,
} from "@sigla/perps";
import { PerpMarket, PerpsOrderTicketRuntime } from "@sigla/perps/testing";
import { asAddress } from "@sigla/shared-kernel";
import { setConfirmBeforeOrder } from "@sigla/trade-settings";

import { nativeSheetFake } from "../../ui/testing";
import { OrderConfirmSheet } from "./order-form/confirm/OrderConfirmSheet";
import { usePerpsPlaceOrderActions } from "./order-form/usePerpsPlaceOrderActions";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  /** 反馈通道替身：不渲 sonner，只记录 notify 的调用形状（message + severity）。 */
  notify: vi.fn((_message: string, _severity?: string) => undefined),
  /** AuthSession.refresh 替身：回执带 `refreshAuthorization` effect 时必须触发它（SIGLA-1395 / ADR-0187）。 */
  refresh: vi.fn(async () => undefined),
  /** AuthSession.invalidateAgent 替身：回执带 `invalidateAgent` effect 时触发（mobile 首次生效）。 */
  invalidateAgent: vi.fn(async (_address: string) => undefined),
}));

vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../ui/infra/sheet-presence/sheetPresence")),
}));
vi.mock("../../platform/feedback/feedback", () => ({
  notify: mocks.notify,
  connectFeedbackSheetGate: () => undefined,
}));

// 触觉门面替身（SIGLA-641）：本文件数的是「震在哪一刻、震了几次」。
const hapticMocks = vi.hoisted(() => ({
  hapticSuccess: vi.fn(),
  hapticImpact: vi.fn(),
  hapticError: vi.fn(),
  hapticSelection: vi.fn(),
}));

vi.mock("../../platform/haptics/haptics", () => hapticMocks);

function hapticCalls(): Record<string, number> {
  return {
    success: hapticMocks.hapticSuccess.mock.calls.length,
    impact: hapticMocks.hapticImpact.mock.calls.length,
    error: hapticMocks.hapticError.mock.calls.length,
    selection: hapticMocks.hapticSelection.mock.calls.length,
  };
}

const NO_HAPTICS = { success: 0, impact: 0, error: 0, selection: 0 };

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Pressable: "Pressable",
  Platform: {
    OS: "ios",
    select: <T,>(choices: { readonly ios?: T; readonly default?: T }) =>
      choices.ios ?? choices.default,
  },
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
// 确认页摘要由 ConfirmSheet.test 管；这里只留「确认」键。
vi.mock("./order-form/confirm/ConfirmSheet", () => ({
  ConfirmSheet: ({ onConfirm }: { readonly onConfirm: () => void }) => (
    <Pressable testID="order-confirm-submit" onPress={onConfirm} />
  ),
}));
vi.mock("./DontShowAgainRow", () => ({
  useDontShowOrderConfirmAgain: () => ({
    isDontShowAgain: false,
    setDontShowAgain: () => undefined,
  }),
}));

const CONFIRM_SHEET = "order-confirm-native-sheet";

const masterAddress = asAddress("0x1111111111111111111111111111111111111111");
const agentAddress = asAddress("0x2222222222222222222222222222222222222222");
const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function readyAccount(): AccountContextValue {
  return {
    state: {
      kind: "Ready",
      masterAddress,
      agentAddress,
      builderFeeApprovedTenthsOfBp: 5,
    },
    masterWallet: { address: masterAddress, custody: "local" },
    enable: { pending: false, step: null, phase: null, error: null },
    enableTrading: vi.fn(async () => true),
    refresh: mocks.refresh,
    invalidateAgent: mocks.invalidateAgent,
    connect: vi.fn(),
  } as unknown as AccountContextValue;
}

const runtimeCleanups: Array<() => void> = [];

function makeTicket(
  vars: Extract<OrderDraftVars, { kind: "market" }>,
  placement: () => Promise<PerpsOrderReceipt>,
): PerpsOrderTicketController {
  const runtime = new PerpsOrderTicketRuntime({
    identity: "mobile-feedback:BTC",
    read: () => ({
      isTradingModeAuthoritative: true,
      market: vars.market,
      leverage: 10,
      marginMode: "cross",
      maxSlippageBps: vars.slippageBps,
      accountReadState: { status: "unavailable" },
      mid: vars.mid,
      mark: vars.mid,
    }),
    execute: placement,
  });
  runtimeCleanups.push(runtime.activate());
  runtime.dispatch({ type: "switchOrderType", orderType: "market" });
  runtime.dispatch({ type: "enterSize", value: vars.size });
  return runtime.controller;
}

function Root({ children }: { readonly children: ReactNode }) {
  const renderExplainer = (_props: EnableTradingExplainerProps): ReactNode => null;
  return (
    <I18nProvider i18n={i18n}>
      <AccountSessionProvider value={readyAccount()}>
        <TradingWriteIntentProvider renderExplainer={renderExplainer}>
          {children}
        </TradingWriteIntentProvider>
      </AccountSessionProvider>
    </I18nProvider>
  );
}

function Probe({
  ticket,
  onReady,
}: {
  readonly ticket: PerpsOrderTicketController;
  readonly onReady: (api: ReturnType<typeof usePerpsPlaceOrderActions>) => void;
}) {
  const api = usePerpsPlaceOrderActions({ ticket, interactionIdentity: "mobile-feedback:BTC" });
  onReady(api);
  return <OrderConfirmSheet sheet={api.confirmSheet} />;
}

interface AccountReadModelFixture {
  readonly positions: readonly { readonly coin: string; readonly size: string }[];
  readonly openOrders: readonly { readonly coin: string; readonly oid: number }[];
}

function createPlacementFixture(outcome: PerpsOrderReceipt) {
  let account: AccountReadModelFixture = {
    positions: [{ coin: "ETH", size: "0.25" }],
    openOrders: [{ coin: "ETH", oid: 42 }],
  };
  const place = vi.fn(async () => {
    if (outcome.status === "accepted") {
      account = {
        positions: [...account.positions, { coin: "BTC", size: "0.00020" }],
        openOrders:
          outcome.code === "submission.partial"
            ? [...account.openOrders, { coin: "BTC", oid: 43 }]
            : account.openOrders,
      };
    }
    return outcome;
  });
  const snapshot = (): AccountReadModelFixture => ({
    positions: account.positions.map((position) => ({ ...position })),
    openOrders: account.openOrders.map((order) => ({ ...order })),
  });
  return { place, snapshot };
}

async function mountOrderActions(ticket: PerpsOrderTicketController) {
  let api: ReturnType<typeof usePerpsPlaceOrderActions> | undefined;
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      <Root>
        <Probe
          ticket={ticket}
          onReady={(next) => {
            api = next;
          }}
        />
      </Root>,
    );
  });
  if (api === undefined) throw new Error("order actions not mounted");
  return { actions: api, renderer };
}

function confirmButton(container: TestInstance) {
  const [button] = container.queryAll((node) => node.props.testID === "order-confirm-submit");
  if (button === undefined) throw new Error("confirm button not rendered");
  return button.props.onPress as () => void;
}

describe("Mobile definite rejection → confirmation dismissal → root feedback", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    i18n.load("en-US", {});
    i18n.activate("en-US");
    setConfirmBeforeOrder(true);
    nativeSheetFake.reset();
    mocks.notify.mockReset();
    mocks.refresh.mockClear();
    mocks.invalidateAgent.mockClear();
    for (const haptic of Object.values(hapticMocks)) haptic.mockClear();
  });

  afterEach(() => {
    for (const dispose of runtimeCleanups.splice(0)) dispose();
    vi.useRealTimers();
  });

  const rejected = (
    reason: string,
    code: PerpsOrderReceipt["code"] = "error",
  ): PerpsOrderReceipt => ({
    status: "rejected",
    finality: "failed",
    tone: "error",
    code,
    params: { error: reason },
  });
  it.each([
    ["MinTradeNtl", rejected("Order must have minimum value of $10."), /minimum value of \$10/i],
    [
      "IocCancel",
      rejected("Order could not immediately match against any resting orders."),
      /could not match.*increasing max slippage/i,
    ],
    // SIGLA-1395：授权被页外撤销 → 内核回执带 refreshAuthorization effect + 本地化文案（不透出 HL 英文）。
    [
      "BuilderFeeNotApproved",
      {
        ...rejected("Builder fee has not been approved.", "builder.unapproved"),
        effect: { kind: "refreshAuthorization" },
      },
      /^Builder fee authorization is no longer valid/,
    ],
    // ADR-0187：本次签名 agent 失效 → invalidateAgent effect 交 account 执行（mobile 首次生效）。
    [
      "AgentInvalid",
      {
        ...rejected(`User or API Wallet ${agentAddress} does not exist.`, "agent.invalid"),
        effect: { kind: "invalidateAgent", agentAddress },
      },
      /^Your trading agent is no longer valid/,
    ],
  ] as const)(
    "%s 拒单等 confirmation 真正退出后仍显示明确原因（toast + 触觉同批），且只 placement 一次、不污染账户 fixture",
    async (_kind, receipt, expectedMessage) => {
      const placementFixture = createPlacementFixture(receipt);
      const accountBefore = placementFixture.snapshot();
      const vars: OrderDraftVars = {
        kind: "market",
        market,
        side: "buy",
        size: "0.00010",
        mid: "84297",
        slippageBps: 800,
      };
      // 手动推进原生 sheet：复现慢 dismissal（关闭动画未播完）。
      nativeSheetFake.autoSettle = false;
      const { actions, renderer } = await mountOrderActions(
        makeTicket(vars, placementFixture.place),
      );

      await act(async () => {
        void actions.onSide("buy");
      });
      await act(async () => nativeSheetFake.sheet(CONFIRM_SHEET).completePresent());
      await act(async () => {
        confirmButton(renderer.container)();
        await Promise.resolve();
      });
      expect(nativeSheetFake.sheet(CONFIRM_SHEET).dismissCalls).toBe(1);

      // 复现慢 dismissal：结果已暂存但还没露面——toast 通道与触觉都该是空的（defer-until-idle）。
      await act(async () => vi.advanceTimersByTime(2200));
      expect(mocks.notify).not.toHaveBeenCalled();
      // 🔒 铁律 2（SIGLA-641）：提交按下时不震——结果还没露面，这里必须是干净的零。
      expect(hapticCalls()).toEqual(NO_HAPTICS);

      await act(async () => {
        nativeSheetFake.sheet(CONFIRM_SHEET).completeDismiss();
        await Promise.resolve();
      });

      // 结果真正露面那一刻：toast（error 档）与触觉同批发布，且只震一次。
      expect(mocks.notify).toHaveBeenCalledWith(expect.stringMatching(expectedMessage), "error");
      expect(hapticCalls()).toEqual({ ...NO_HAPTICS, error: 1 });
      expect(placementFixture.place).toHaveBeenCalledOnce();
      expect(placementFixture.snapshot()).toEqual(accountBefore);
      // 只有带 effect 的回执动会话：builder 撤销 → refresh；agent 失效 → invalidateAgent(本 agent)。
      expect(mocks.refresh).toHaveBeenCalledTimes(receipt.code === "builder.unapproved" ? 1 : 0);
      expect(mocks.invalidateAgent).toHaveBeenCalledTimes(receipt.code === "agent.invalid" ? 1 : 0);
      if (receipt.code === "agent.invalid") {
        expect(mocks.invalidateAgent).toHaveBeenCalledWith(agentAddress);
      }

      await act(async () => renderer.unmount());
    },
  );

  it.each([
    [
      "accepted",
      {
        status: "accepted",
        finality: "filled",
        tone: "success",
        code: "open.filled",
        params: { side: "buy", size: "0.00020", coin: "BTC", avgPx: "84297" },
      },
      /0\.0002 BTC bought at average price \$84297/i,
      "success",
      { ...NO_HAPTICS, success: 1 },
    ],
    [
      "partial acceptance",
      {
        status: "accepted",
        finality: "working",
        tone: "warning",
        code: "submission.partial",
        params: {},
      },
      /partially accepted.*open orders/i,
      // ADR-0204 决策 2：toast 严重度读回执 `tone`，不再从触觉档反推。
      "warning",
      { ...NO_HAPTICS, impact: 1 },
    ],
    [
      "unknown",
      {
        status: "unknown",
        finality: "failed",
        tone: "warning",
        code: "submission.unknown",
        params: {},
      },
      /result is unknown.*open orders and history/i,
      "warning",
      { ...NO_HAPTICS, error: 1 },
    ],
    // ADR-0187：离线 / 写口未就绪 = 未发出，与拒单分开说，可放心重试。
    [
      "notSent (offline)",
      {
        status: "notSent",
        finality: "failed",
        tone: "error",
        code: "submission.offline",
        params: {},
      },
      /no network connection.*not sent/i,
      "error",
      { ...NO_HAPTICS, error: 1 },
    ],
  ] as const)(
    "无 confirmation 时 %s 即时显示正确类别且不碰 sheet",
    async (_kind, outcome, expected, expectedSeverity, expectedHaptics) => {
      setConfirmBeforeOrder(false);
      const placementFixture = createPlacementFixture(outcome as PerpsOrderReceipt);
      const vars: OrderDraftVars = {
        kind: "market",
        market,
        side: "buy",
        size: "0.00020",
        mid: "84297",
        slippageBps: 800,
      };
      const { actions, renderer } = await mountOrderActions(
        makeTicket(vars, placementFixture.place),
      );

      await act(async () => {
        actions.onSide("buy");
        await Promise.resolve();
      });

      expect(mocks.notify).toHaveBeenCalledWith(expect.stringMatching(expected), expectedSeverity);
      // 触觉与 toast 同批发布、按回执 `finality` 分档，一次动作只一次（SIGLA-641 / ADR-0204）。
      expect(hapticCalls()).toEqual(expectedHaptics);
      expect(placementFixture.place).toHaveBeenCalledOnce();
      expect(nativeSheetFake.sheet(CONFIRM_SHEET).presentCalls).toBe(0);

      await act(async () => renderer.unmount());
    },
  );

  it("blocked-before-dispatch 不开 confirmation、不显示终态反馈、不 placement", async () => {
    const placement = vi.fn(
      async () =>
        ({
          status: "accepted",
          finality: "working",
          tone: "success",
          code: "open.accepted",
          params: {},
        }) satisfies PerpsOrderReceipt,
    );
    const vars: OrderDraftVars = {
      kind: "market",
      market,
      side: "buy",
      size: "",
      mid: "84297",
      slippageBps: 800,
    };
    const { actions, renderer } = await mountOrderActions(makeTicket(vars, placement));

    await act(async () => {
      actions.onSide("buy");
      await Promise.resolve();
    });

    expect(placement).not.toHaveBeenCalled();
    expect(nativeSheetFake.sheet(CONFIRM_SHEET).presentCalls).toBe(0);
    expect(mocks.notify).not.toHaveBeenCalled();
    // 反证「表外零触觉」：门在分派前就挡下了，既没 toast 也没触觉——不是「静默地震一下」。
    expect(hapticCalls()).toEqual(NO_HAPTICS);

    await act(async () => renderer.unmount());
  });
});
