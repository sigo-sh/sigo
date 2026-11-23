import { act, createElement, type ReactNode } from "react";
import { onlineManager } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
} from "@sigla/account";
import { UnresolvedWriteAttempts } from "@sigla/account/testing";
import type { ActiveOutcomeMarket, OutcomeOrderTicketController } from "@sigla/outcome";
import {
  createOutcomeOrderExecutor,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
  OutcomeOrderTicketRuntime,
  seedOutcomeOrderDraft,
} from "@sigla/outcome/testing";
import { asAddress } from "@sigla/shared-kernel";

import { OutcomeOrderForm } from "./OutcomeOrderForm";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const fixture = vi.hoisted(() => ({
  ticket: undefined as unknown,
  focus: vi.fn(),
  haptic: vi.fn(),
  address: undefined as string | undefined,
  /** 表单自持的 TIF sheet 控制器替身：只钉「入口 → 呈现、选中 → 写票据 + 关闭」接线（生命周期归底座测试）。 */
  tifSheet: { present: vi.fn(), confirm: vi.fn(), cancel: vi.fn() },
}));

// Segmented 的 iOS 分支（SwiftUI Picker）不在本测试范围：走 Android JS 件，原生模块给空替身
vi.mock("@expo/ui/swift-ui", () => ({}));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ mutedForeground: "gray", text3: "gray" }),
}));
vi.mock("../../../platform/auth/AuthGate", () => ({ useAuthedAddress: () => fixture.address }));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useHideBalances: () => false,
}));
function linguiMock() {
  // 与 Lingui 编译产物同形：`{name}` 由 descriptor.values 回填，断言才读得到占位后的文案。
  const translate = (
    message: string | { message?: string; id?: string; values?: Record<string, unknown> },
  ) => {
    if (typeof message === "string") return message;
    const template = message.message ?? message.id ?? "";
    return template.replace(/\{(\w+)\}/g, (_, key: string) => String(message.values?.[key] ?? ""));
  };
  return {
    Trans: ({ children, message, id }: { children?: ReactNode; message?: string; id?: string }) =>
      children ?? message ?? id ?? null,
    useLingui: () => ({ _: translate, i18n: { _: translate }, t: translate }),
  };
}
vi.mock("@lingui/react", linguiMock);
vi.mock("@lingui/react/macro", linguiMock);
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../../ui/primitives/segmented/Segmented")),
  Sheet: ({ children }: { children: ReactNode }) => children,
  useSheet: () => fixture.tifSheet,
  isSheetOpen: () => false,
  subscribeSheetIdle: () => () => undefined,
  ...(await vi.importActual("../../../ui/foundation/radius")),
  ...(await vi.importActual("../../../ui/foundation/toneClass")),
  Callout: ({ children, footer, ...props }: { children?: ReactNode; footer?: ReactNode }) =>
    createElement("Callout", props, createElement("Text", null, children), footer),
  Button: ({ children, ...props }: { children: ReactNode }) =>
    createElement("Button", props, createElement("Text", null, children)),
  Field: (props: Record<string, unknown>) => createElement("Field", props),
  PercentSlider: (props: Record<string, unknown>) => createElement("PercentSlider", props),
  SideToggle: (props: Record<string, unknown>) => createElement("SideToggle", props),
}));
vi.mock("../writeHaptics", () => ({ playWriteHaptic: fixture.haptic }));
vi.mock("../orderFormFocus", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../orderFormFocus")>()),
  useOrderFormFocus: () => ({ register: () => () => undefined, focus: fixture.focus }),
}));
vi.mock("../InputRejectionAnnouncer", () => ({ InputRejectionAnnouncer: () => null }));
vi.mock("../TicketRows", () => ({
  TICKET_DASH: "—",
  TicketAvailableRow: (props: Record<string, unknown>) => createElement("AvailableRow", props),
  TicketSummaryRow: (props: Record<string, unknown>) => createElement("SummaryRow", props),
}));
vi.mock("../TicketTifRow", () => ({
  TicketTifRow: (props: Record<string, unknown>) => createElement("TicketTifRow", props),
}));
vi.mock("../TifSheet", () => ({
  TifSheet: (props: Record<string, unknown>) => createElement("TifSheet", props),
}));
vi.mock("../OutcomeOrderTicketContext", () => ({
  useOutcomeOrderTicketContext: () => fixture.ticket,
}));

const noop = async () => undefined;
const MASTER = asAddress("0x1111111111111111111111111111111111111111");
const AGENT = asAddress("0x2222222222222222222222222222222222222222");
const baseAuth = {
  masterWallet: { address: MASTER, custody: "local" },
  agentWallet: null,
  refreshError: null,
  enable: { pending: false, step: null, phase: null, error: null },
  builderFee: { pending: false, error: null },
  logout: noop,
  canClearLocalAgent: false,
  disconnectAndClearLocalAgent: noop,
  refresh: noop,
  invalidateAgent: noop,
  enableTrading: async () => true,
  cancelEnableTrading: () => undefined,
  approveBuilderFee: noop,
  revokeBuilderFee: noop,
  nextMasterNonce: () => 1788900000000,
  connect: () => undefined,
};
const READY = {
  ...baseAuth,
  state: {
    kind: "Ready",
    masterAddress: MASTER,
    agentAddress: AGENT,
    builderFeeApprovedTenthsOfBp: 5,
  },
} as unknown as AccountContextValue;
const NEEDS_APPROVAL = {
  ...baseAuth,
  state: {
    kind: "NeedsApproval",
    masterAddress: MASTER,
    missing: ["builderFee"],
    agentAddress: AGENT,
  },
} as unknown as AccountContextValue;

const outcomeMarket = new OutcomeMarket({
  outcomeId: 7003,
  name: "Fixture",
  questionName: "Question",
  quoteToken: "USDC",
  szDecimals: OUTCOME_SZ_DECIMALS,
  minNotional: 10,
});
const activeMarket = {
  outcomeMarket,
  side: "yes",
  slot: { name: "Fixture", sides: undefined },
  browseMarket: { slots: [{}] },
} as unknown as ActiveOutcomeMarket;

/** 写口桩：只替换交易所提交；离线预检 / 回读收敛 / 回执分类都走 outcome 内核真编排（ADR-0187）。 */
const execute = vi.fn();
let unresolved = new UnresolvedWriteAttempts(undefined);
let release = () => undefined as void;

function mountTicket(availableQuote = "100"): OutcomeOrderTicketController {
  unresolved = new UnresolvedWriteAttempts(undefined);
  const runtime = new OutcomeOrderTicketRuntime({
    identity: "fixture",
    writerReady: true,
    read: () => ({
      market: outcomeMarket,
      availableQuote: new BigNumber(availableQuote),
      availableShares: { yes: new BigNumber(0), no: new BigNumber(0) },
      mids: { yes: "0.5" },
    }),
    executor: createOutcomeOrderExecutor({
      repo: {
        submitOrder: execute,
        resolveOrderAuthority: vi.fn(),
        signerAddress: async () => AGENT,
      },
      readAuthority: undefined,
      market: outcomeMarket,
      // 与生产壳同一信号（MobileRuntimeProvider 注入 onlineManager）。
      isOnline: () => onlineManager.isOnline(),
      // 会话的未决写尝试账本（ADR-0204）：`unknown` 登记、确认已核实解除。
      unresolved,
    }),
  });
  release = runtime.activate();
  fixture.ticket = runtime.controller;
  return runtime.controller;
}

async function renderForm(auth: AccountContextValue = READY) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <AccountSessionProvider value={auth}>
        <TradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderForm market={activeMarket} />
        </TradingWriteIntentProvider>
      </AccountSessionProvider>,
    ),
  );
  return renderer;
}

function find(container: TestInstance, type: string, testID: string): TestInstance {
  const node = container.queryAll((n) => n.type === type && n.props.testID === testID)[0];
  if (node === undefined) throw new Error(`${type}#${testID} not found`);
  return node;
}
function textContent(node: TestInstance): string {
  return node.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}
const submit = (container: TestInstance) => find(container, "Button", "outcome-order-submit");
const type = async (container: TestInstance, testID: string, value: string) =>
  act(async () => find(container, "Field", testID).props.onChangeText(value));

beforeEach(() => {
  fixture.address = undefined;
  seedOutcomeOrderDraft();
  onlineManager.setOnline(true);
});
afterEach(() => {
  release();
  vi.clearAllMocks();
});

describe("OutcomeOrderForm 账户交易门", () => {
  it("NeedsApproval：提交入口 morph 成 Enable trading，点击不进下单 / 签名", async () => {
    mountTicket();
    const renderer = await renderForm(NEEDS_APPROVAL);
    const cta = find(renderer.container, "Button", "outcome-order-gate-action");
    expect(textContent(cta)).toBe("Enable trading");
    expect(
      renderer.container.queryAll((n) => n.props.testID === "outcome-order-submit"),
    ).toHaveLength(0);

    await act(async () => cta.props.onPress());
    expect(execute).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});

describe("OutcomeOrderForm 字段反馈与焦点", () => {
  it("空数量：按钮读内核主原因且可点；点击 = 一次提交尝试，字段亮反馈、聚焦 size、不提交", async () => {
    mountTicket();
    const renderer = await renderForm();
    await type(renderer.container, "outcome-price-input", "50");
    expect(textContent(submit(renderer.container))).toBe("Enter size");
    expect(
      renderer.container.queryAll((n) => n.props.testID === "outcome-size-feedback"),
    ).toHaveLength(0);

    await act(async () => submit(renderer.container).props.onPress());
    expect(find(renderer.container, "Text", "outcome-size-feedback").children).toEqual([
      "Enter an order size",
    ]);
    expect(fixture.focus).toHaveBeenCalledWith("size");
    expect(execute).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("限价缺价：反馈落价格格并聚焦 price", async () => {
    mountTicket();
    const renderer = await renderForm();
    await type(renderer.container, "outcome-size-input", "20");
    expect(textContent(submit(renderer.container))).toBe("Enter price");

    await act(async () => submit(renderer.container).props.onPress());
    expect(find(renderer.container, "Text", "outcome-price-feedback").children).toEqual([
      "Enter a limit price",
    ]);
    expect(fixture.focus).toHaveBeenCalledWith("price");
    await act(async () => renderer.unmount());
  });

  it("余额不足：按钮写主原因，字段下给反馈，不提交", async () => {
    mountTicket("8");
    const renderer = await renderForm();
    await type(renderer.container, "outcome-price-input", "50");
    await type(renderer.container, "outcome-size-input", "100");

    expect(textContent(submit(renderer.container))).toBe("Insufficient balance");
    expect(find(renderer.container, "Text", "outcome-size-feedback").children).toEqual([
      "Insufficient balance",
    ]);
    await act(async () => submit(renderer.container).props.onPress());
    expect(execute).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});

describe("OutcomeOrderForm 提交与回执", () => {
  it("限价买：价格按 ¢ 输入折回概率，提交的是该价 / 该量，成交回执如实展示", async () => {
    mountTicket();
    execute.mockResolvedValue({ status: "filled", cloid: "0x01", totalSz: "20", avgPx: "0.5" });
    const renderer = await renderForm();
    await type(renderer.container, "outcome-price-input", "50");
    await type(renderer.container, "outcome-size-input", "20");

    expect(textContent(submit(renderer.container))).toBe("Buy Yes");
    await act(async () => submit(renderer.container).props.onPress());

    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.[1]).toMatchObject({
      side: "buy",
      outcomeSide: "yes",
      price: "0.5",
      size: "20",
      tif: "Gtc",
    });
    expect(textContent(find(renderer.container, "Text", "outcome-order-result-success"))).toContain(
      "filled 20 shares @ 0.5",
    );
    expect(fixture.haptic).toHaveBeenCalledWith("filled");
    await act(async () => renderer.unmount());
  });

  it("市价买按金额：数量框是 Amount，提交 market 单", async () => {
    seedOutcomeOrderDraft({ orderType: "market", orderBasis: "value" });
    mountTicket();
    execute.mockResolvedValue({ status: "filled", cloid: "0x02", totalSz: "19", avgPx: "0.53" });
    const renderer = await renderForm();
    expect(find(renderer.container, "Field", "outcome-size-input").props.label).toBe("Amount");

    await type(renderer.container, "outcome-size-input", "20");
    await act(async () => submit(renderer.container).props.onPress());
    expect(execute.mock.calls[0]?.[1]).toMatchObject({ side: "buy", tif: "FrontendMarket" });
    expect(textContent(find(renderer.container, "Text", "outcome-order-result-success"))).toContain(
      "filled 19 shares @ 0.53",
    );
    await act(async () => renderer.unmount());
  });

  it("拒单：展示 HL 拒单原因，不当成成功", async () => {
    mountTicket();
    execute.mockResolvedValue({ status: "error", cloid: "0x03", error: "Order has invalid size." });
    const renderer = await renderForm();
    await type(renderer.container, "outcome-price-input", "50");
    await type(renderer.container, "outcome-size-input", "20");
    await act(async () => submit(renderer.container).props.onPress());

    expect(textContent(find(renderer.container, "Text", "outcome-order-result-error"))).toContain(
      "invalid size",
    );
    expect(fixture.haptic).toHaveBeenCalledWith("failed");
    await act(async () => renderer.unmount());
  });

  it("结果未知：只引导核实，不暗示重试", async () => {
    mountTicket();
    execute.mockResolvedValue({ status: "unknown", cloid: "0x04" });
    const renderer = await renderForm();
    await type(renderer.container, "outcome-price-input", "50");
    await type(renderer.container, "outcome-size-input", "20");
    await act(async () => submit(renderer.container).props.onPress());

    const notice = textContent(find(renderer.container, "Text", "outcome-order-result-warning"));
    expect(notice).toContain("unknown");
    expect(notice).not.toMatch(/try again/i);
    // verify 态（ADR-0204）：提交已被内核锁住，面上给「核实」「我已核实」「关闭」。
    expect(find(renderer.container, "Callout", "outcome-order-verify")).toBeDefined();
    expect(fixture.haptic).toHaveBeenCalledWith("failed");

    // 「我已核实」解除该写目标的未决尝试：提示收起、提交解锁。
    await act(async () =>
      find(renderer.container, "Button", "outcome-order-verify-verified").props.onPress(),
    );
    expect(
      renderer.container.queryAll((n) => n.props.testID === "outcome-order-verify"),
    ).toHaveLength(0);
    expect(unresolved.getSnapshot().size).toBe(0);
    await act(async () => renderer.unmount());
  });

  it("断网：当场失败，不调用执行口，联网后也不会补发", async () => {
    mountTicket();
    const renderer = await renderForm();
    await type(renderer.container, "outcome-price-input", "50");
    await type(renderer.container, "outcome-size-input", "20");

    onlineManager.setOnline(false);
    await act(async () => submit(renderer.container).props.onPress());
    expect(textContent(find(renderer.container, "Text", "outcome-order-result-error"))).toContain(
      "No network connection",
    );
    expect(execute).not.toHaveBeenCalled();

    onlineManager.setOnline(true);
    await act(async () => undefined);
    expect(execute).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("重复触发：在途时再点只提交一次", async () => {
    mountTicket();
    let settle: (value: unknown) => void = () => undefined;
    execute.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    const renderer = await renderForm();
    await type(renderer.container, "outcome-price-input", "50");
    await type(renderer.container, "outcome-size-input", "20");

    await act(async () => {
      void submit(renderer.container).props.onPress();
      void submit(renderer.container).props.onPress();
    });
    expect(execute).toHaveBeenCalledOnce();
    await act(async () => settle({ status: "resting", cloid: "0x05", oid: 2 }));
    await act(async () => renderer.unmount());
  });

  it("切买卖方向 / Yes·No：结果行按 runtime 归属隐藏，切回再现", async () => {
    const ticket = mountTicket();
    execute.mockResolvedValue({ status: "resting", cloid: "0x07", oid: 7 });
    const renderer = await renderForm();
    await type(renderer.container, "outcome-price-input", "50");
    await type(renderer.container, "outcome-size-input", "20");
    await act(async () => submit(renderer.container).props.onPress());
    expect(
      renderer.container.queryAll((n) => n.props.testID === "outcome-order-result-success"),
    ).toHaveLength(1);

    await act(async () => ticket.dispatch({ type: "chooseSide", side: "sell" }));
    expect(
      renderer.container.queryAll((n) => String(n.props.testID).startsWith("outcome-order-result")),
    ).toHaveLength(0);

    await act(async () => ticket.dispatch({ type: "chooseSide", side: "buy" }));
    expect(textContent(find(renderer.container, "Text", "outcome-order-result-success"))).toContain(
      "Buy Yes",
    );

    await act(async () => ticket.dispatch({ type: "chooseOutcomeSide", outcomeSide: "no" }));
    expect(
      renderer.container.queryAll((n) => String(n.props.testID).startsWith("outcome-order-result")),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("换 runtime 身份后上一笔结果行清空（回执随实例生灭）", async () => {
    mountTicket();
    execute.mockResolvedValue({ status: "resting", cloid: "0x06", oid: 3 });
    const renderer = await renderForm();
    await type(renderer.container, "outcome-price-input", "50");
    await type(renderer.container, "outcome-size-input", "20");
    await act(async () => submit(renderer.container).props.onPress());
    expect(
      renderer.container.queryAll((n) => n.props.testID === "outcome-order-result-success"),
    ).toHaveLength(1);

    release();
    mountTicket();
    await act(async () =>
      renderer.render(
        <AccountSessionProvider value={READY}>
          <TradingWriteIntentProvider renderExplainer={() => null}>
            <OutcomeOrderForm market={activeMarket} />
          </TradingWriteIntentProvider>
        </AccountSessionProvider>,
      ),
    );
    expect(
      renderer.container.queryAll((n) => String(n.props.testID).startsWith("outcome-order-result")),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("unknown → 重查受理：结果行保留原 Yes 侧名，不是笼统 accepted", async () => {
    unresolved = new UnresolvedWriteAttempts(undefined);
    const readAuthority = vi.fn().mockResolvedValue({ status: "unknown" });
    const runtime = new OutcomeOrderTicketRuntime({
      identity: "fixture-recheck",
      writerReady: true,
      read: () => ({
        market: outcomeMarket,
        availableQuote: new BigNumber("100"),
        availableShares: { yes: new BigNumber(0), no: new BigNumber(0) },
        mids: { yes: "0.5" },
      }),
      executor: createOutcomeOrderExecutor({
        repo: {
          submitOrder: execute,
          resolveOrderAuthority: vi.fn(),
          signerAddress: async () => AGENT,
        },
        readAuthority,
        market: outcomeMarket,
        isOnline: () => true,
        unresolved,
      }),
    });
    release = runtime.activate();
    fixture.ticket = runtime.controller;
    execute.mockResolvedValue({ status: "unknown", cloid: "0x08" });
    seedOutcomeOrderDraft({ price: "0.5", sizeInput: "20" });

    const renderer = await renderForm();
    await act(async () => submit(renderer.container).props.onPress());
    expect(textContent(find(renderer.container, "Text", "outcome-order-result-warning"))).toContain(
      "unknown",
    );
    expect(find(renderer.container, "Callout", "outcome-order-verify")).toBeDefined();

    // 权威态收敛为挂单：重查带原提交主语 → resting + Yes，不是笼统 accepted。
    readAuthority.mockResolvedValue({ status: "existing", orderStatus: "open", oid: 11 });
    await act(async () =>
      find(renderer.container, "Button", "outcome-order-verify-recover").props.onPress(),
    );
    expect(textContent(find(renderer.container, "Text", "outcome-order-result-success"))).toMatch(
      /Buy Yes.*limit order placed/,
    );
    expect(
      textContent(find(renderer.container, "Text", "outcome-order-result-success")),
    ).not.toMatch(/Order accepted/);
    await act(async () => renderer.unmount());
  });
});

describe("OutcomeOrderForm TIF sheet", () => {
  it("限价 TIF 入口呈现表单自持的 sheet；选中写入票据后关闭", async () => {
    const ticket = mountTicket();
    const renderer = await renderForm();

    await act(async () =>
      find(renderer.container, "TicketTifRow", "outcome-order-time-in-force").props.onPress(),
    );
    expect(fixture.tifSheet.present).toHaveBeenCalledOnce();

    await act(async () =>
      find(renderer.container, "TifSheet", "outcome-order-tif").props.onSelect("Alo"),
    );
    expect(ticket.display.getSnapshot().fields.tif).toBe("Alo");
    expect(fixture.tifSheet.confirm).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});
