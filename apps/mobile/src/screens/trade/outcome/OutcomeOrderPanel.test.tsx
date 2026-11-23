import { act, type ReactNode } from "react";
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

import { OutcomeOrderPanel } from "./OutcomeOrderPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const fixture = vi.hoisted(() => ({
  ticket: undefined as unknown,
  modeSheet: { present: vi.fn(), confirm: vi.fn(), cancel: vi.fn() },
  router: { back: vi.fn(), push: vi.fn() },
  selectTradeTarget: vi.fn(),
  haptic: vi.fn(),
}));

vi.mock("@expo/ui/swift-ui", () => ({}));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("expo-router", () => ({ useRouter: () => fixture.router }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    foreground: "#fff",
    mutedForeground: "#aaa",
    text3: "#888",
    info: "#0ff",
    long: "#0f0",
  }),
}));
vi.mock("../../../platform/market-picker/tradeTarget", () => ({
  useTradeTargetSelection: () => ({ select: fixture.selectTradeTarget, open: vi.fn() }),
}));
vi.mock("./browse/OutcomeBrowseIcon", () => ({ OutcomeBrowseIcon: () => null }));
vi.mock("../writeHaptics", () => ({ playWriteHaptic: fixture.haptic }));
vi.mock("../OutcomeOrderTicketContext", () => ({
  useOutcomeOrderTicketContext: () => fixture.ticket,
}));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/trade-settings")>()),
  useHideBalances: () => false,
  // 长按计时归 packages/trade-settings 自己的测试；这里只钉「长按触发 → 提交」的接线。
  useHoldToConfirm: ({ onConfirm, disabled }: { onConfirm: () => void; disabled?: boolean }) => ({
    progress: 0,
    start: () => {
      if (disabled !== true) onConfirm();
    },
    cancel: () => undefined,
  }),
}));

function linguiMock() {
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

vi.mock("../../../ui", async () => {
  const { createElement: el } = await import("react");
  return {
    supportsLiquidGlass: () => false,
    // 原语只做按键 / 属性透传：渲染与回调语义归各自组件测试。
    Icon: (props: Record<string, unknown>) => el("Icon", props),
    IconButton: (props: Record<string, unknown>) => el("IconButton", props),
    GlassIconButton: (props: Record<string, unknown>) => el("GlassIconButton", props),
    Button: ({ children, ...props }: { children: ReactNode }) =>
      el("Button", props, el("Text", null, children)),
    HoldButton: ({ children, ...props }: { children: ReactNode }) =>
      el("HoldButton", props, el("Text", null, children)),
    Chip: ({ children, ...props }: { children: ReactNode }) =>
      el("Chip", props, el("Text", null, children)),
    Row: (props: Record<string, unknown>) => el("Row", props),
    Field: (props: Record<string, unknown>) => el("Field", props),
    FieldError: ({ children, ...props }: { children: ReactNode }) =>
      el("FieldError", props, el("Text", null, children)),
    ChoiceSheet: (props: Record<string, unknown>) => el("ChoiceSheet", props),
    Callout: ({ children, footer, ...props }: { children?: ReactNode; footer?: ReactNode }) =>
      el("Callout", props, el("Text", null, children), footer),
    Sheet: ({ children }: { children: ReactNode }) => children,
    useSheet: () => fixture.modeSheet,
    isSheetOpen: () => false,
    subscribeSheetIdle: () => () => undefined,
    toneClass: () => "",
  };
});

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

const outcomeMarket = new OutcomeMarket({
  outcomeId: 7003,
  name: "Increase",
  questionName: "FOMC December 2026 rate decision",
  quoteToken: "USDC",
  szDecimals: OUTCOME_SZ_DECIMALS,
  minNotional: 10,
});

const slot = {
  outcomeId: 7003,
  name: "Increase",
  yesCoin: "#70030",
  yesChance: new BigNumber("0.77"),
  noChance: new BigNumber("0.24"),
  volume24h: new BigNumber("1000"),
  noVolume24h: new BigNumber("500"),
  quoteToken: "USDC",
  sides: [
    { binarySide: 0, side: "yes", token: 70030, label: "Yes" },
    { binarySide: 1, side: "no", token: 70031, label: "No" },
  ],
  sideSlugs: ["fomc-increase-yes", "fomc-increase-no"],
};
const activeMarket = {
  outcomeMarket,
  browseMarket: {
    identity: { kind: "question", questionId: 1 },
    questionId: 1,
    fallbackOutcomeId: 7003,
    name: "FOMC December 2026 rate decision",
    category: "economics",
    subCategory: undefined,
    icon: undefined,
    searchKeywords: [],
    settlementDetails: {
      kind: "unavailable",
      title: "FOMC December 2026 rate decision",
    },
    openInterest: new BigNumber("2500"),
    firstYesCoin: "#70030",
    slots: [slot],
  },
  slot,
  side: "yes",
  sideLabel: "Yes",
  chance: new BigNumber("0.77"),
  coin: "#70030",
  slug: "fomc-increase-yes",
} as unknown as ActiveOutcomeMarket;

/** 写口桩：只替换交易所提交；离线预检 / 回读收敛 / 回执分类走 outcome 内核真编排（ADR-0187）。 */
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
      mids: { yes: "0.5", no: "0.5" },
    }),
    executor: createOutcomeOrderExecutor({
      repo: {
        submitOrder: execute,
        resolveOrderAuthority: vi.fn(),
        signerAddress: async () => AGENT,
      },
      readAuthority: undefined,
      market: outcomeMarket,
      isOnline: () => onlineManager.isOnline(),
      unresolved,
    }),
  });
  release = runtime.activate();
  fixture.ticket = runtime.controller;
  return runtime.controller;
}

async function renderPanel(auth: AccountContextValue = READY) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <AccountSessionProvider value={auth}>
        <TradingWriteIntentProvider renderExplainer={() => null}>
          <OutcomeOrderPanel market={activeMarket} />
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
function query(container: TestInstance, type: string, testID: string): TestInstance[] {
  return container.queryAll((n) => n.type === type && n.props.testID === testID);
}
function textContent(node: TestInstance): string {
  return node.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}
const amountText = (container: TestInstance) =>
  textContent(find(container, "Text", "outcome-order-amount"));
const blockedText = (container: TestInstance) => {
  const node = query(container, "Text", "outcome-order-blocked")[0];
  return node === undefined ? null : textContent(node);
};
const pressKey = async (container: TestInstance, key: string) => {
  await act(async () => find(container, "Pressable", `outcome-order-key-${key}`).props.onPress());
};
const hold = async (container: TestInstance) => {
  const button = find(container, "HoldButton", "outcome-order-hold");
  await act(async () => button.props.onHoldStart());
};

beforeEach(() => {
  seedOutcomeOrderDraft();
  onlineManager.setOnline(true);
  fixture.modeSheet.present.mockReset();
  fixture.modeSheet.present.mockResolvedValue({ status: "cancelled" });
  fixture.modeSheet.confirm.mockReset();
  fixture.modeSheet.cancel.mockReset();
});
afterEach(() => {
  release();
  vi.clearAllMocks();
});

describe("OutcomeOrderPanel —— 自定义键盘与 BigNumber 契约", () => {
  it("/testing 门 seed 金额；键盘只写字符串草稿，金额 / 派付由内核裁决", async () => {
    seedOutcomeOrderDraft({ orderType: "market", orderBasis: "value", valueInput: "25" });
    mountTicket();
    const renderer = await renderPanel();

    expect(amountText(renderer.container)).toBe("25");
    expect(textContent(find(renderer.container, "Text", "outcome-order-payout"))).toMatch(/\$\d/);

    // 键盘只往草稿里追加字符；不会把数字转成 number 再算。
    await pressKey(renderer.container, "0");
    expect(amountText(renderer.container)).toBe("250");
    await pressKey(renderer.container, "delete");
    expect(amountText(renderer.container)).toBe("25");

    await act(async () => renderer.unmount());
  });

  it("空金额：长按不可用，给一句话说明", async () => {
    mountTicket();
    const renderer = await renderPanel();

    expect(amountText(renderer.container)).toBe("0");
    expect(blockedText(renderer.container)).toBe("Enter an amount");
    expect(find(renderer.container, "HoldButton", "outcome-order-hold").props.disabled).toBe(true);

    await hold(renderer.container);
    expect(execute).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("超余额：长按不可用，说明 Insufficient balance", async () => {
    mountTicket("100");
    const renderer = await renderPanel();
    for (const key of ["9", "9", "9"]) await pressKey(renderer.container, key);

    expect(blockedText(renderer.container)).toBe("Insufficient balance");
    expect(find(renderer.container, "HoldButton", "outcome-order-hold").props.disabled).toBe(true);
    await hold(renderer.container);
    expect(execute).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("超精度：第三位小数被键盘拒，草稿不越界并说明精度上限", async () => {
    mountTicket();
    const renderer = await renderPanel();
    for (const key of ["1", "dot", "2", "3", "4"]) await pressKey(renderer.container, key);

    expect(amountText(renderer.container)).toBe("1.23");
    expect(textContent(find(renderer.container, "Text", "outcome-order-input-notice"))).toContain(
      "at most 2 decimal places",
    );
    expect(find(renderer.container, "HoldButton", "outcome-order-hold").props.disabled).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("快捷金额：+$25 叠加到草稿；Max 取可用余额", async () => {
    mountTicket("33.729");
    const renderer = await renderPanel();

    await act(async () =>
      find(renderer.container, "Chip", "outcome-order-quick-25").props.onPress(),
    );
    expect(amountText(renderer.container)).toBe("25");
    await act(async () =>
      find(renderer.container, "Chip", "outcome-order-quick-max").props.onPress(),
    );
    expect(amountText(renderer.container)).toBe("33.72");
    await act(async () => renderer.unmount());
  });
});

describe("OutcomeOrderPanel —— 交易模式", () => {
  it("默认 Market（无价格框）；选 Limit 后露出价格输入，选回 Market 收起", async () => {
    mountTicket();
    const renderer = await renderPanel();
    expect(query(renderer.container, "Field", "outcome-order-price-input")).toHaveLength(0);

    fixture.modeSheet.present.mockResolvedValueOnce({ status: "confirmed", value: "limit" });
    await act(async () =>
      find(renderer.container, "IconButton", "outcome-order-mode-trigger").props.onPress(),
    );
    expect(query(renderer.container, "Field", "outcome-order-price-input")).toHaveLength(1);

    fixture.modeSheet.present.mockResolvedValueOnce({ status: "confirmed", value: "market" });
    await act(async () =>
      find(renderer.container, "IconButton", "outcome-order-mode-trigger").props.onPress(),
    );
    expect(query(renderer.container, "Field", "outcome-order-price-input")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("Limit 缺价：长按不可用，说明 Enter price", async () => {
    seedOutcomeOrderDraft({ orderType: "limit", orderBasis: "size", sizeInput: "10" });
    mountTicket();
    const renderer = await renderPanel();

    expect(query(renderer.container, "Field", "outcome-order-price-input")).toHaveLength(1);
    expect(blockedText(renderer.container)).toBe("Enter price");
    await act(async () => renderer.unmount());
  });
});

describe("OutcomeOrderPanel —— 提交回执", () => {
  it("成交：展示 filled 回执并按 finality 震一次", async () => {
    mountTicket();
    execute.mockResolvedValue({ status: "filled", cloid: "0x01", totalSz: "46", avgPx: "0.54" });
    const renderer = await renderPanel();
    for (const key of ["2", "5"]) await pressKey(renderer.container, key);
    await hold(renderer.container);

    expect(execute).toHaveBeenCalledOnce();
    expect(textContent(find(renderer.container, "Text", "outcome-order-result-success"))).toContain(
      "filled 46 shares @ 0.54",
    );
    expect(fixture.haptic).toHaveBeenCalledWith("filled");
    await act(async () => renderer.unmount());
  });

  it("挂单：resting 也是成功回执", async () => {
    mountTicket();
    execute.mockResolvedValue({ status: "resting", cloid: "0x02", oid: 9 });
    const renderer = await renderPanel();
    fixture.modeSheet.present.mockResolvedValueOnce({ status: "confirmed", value: "limit" });
    await act(async () =>
      find(renderer.container, "IconButton", "outcome-order-mode-trigger").props.onPress(),
    );
    await act(async () =>
      find(renderer.container, "Field", "outcome-order-price-input").props.onChangeText("50"),
    );
    for (const key of ["2", "0"]) await pressKey(renderer.container, key);
    await hold(renderer.container);

    expect(textContent(find(renderer.container, "Text", "outcome-order-result-success"))).toContain(
      "limit order placed",
    );
    await act(async () => renderer.unmount());
  });

  it("失败：拒单原因如实展示，不当成功", async () => {
    mountTicket();
    execute.mockResolvedValue({ status: "error", cloid: "0x03", error: "Order has invalid size." });
    const renderer = await renderPanel();
    for (const key of ["2", "5"]) await pressKey(renderer.container, key);
    await hold(renderer.container);

    expect(textContent(find(renderer.container, "Text", "outcome-order-result-error"))).toContain(
      "invalid size",
    );
    expect(fixture.haptic).toHaveBeenCalledWith("failed");
    await act(async () => renderer.unmount());
  });

  it("结果未知：只引导核实，再长按不重发；我已核实解除锁", async () => {
    mountTicket();
    execute.mockResolvedValue({ status: "unknown", cloid: "0x04" });
    const renderer = await renderPanel();
    for (const key of ["2", "5"]) await pressKey(renderer.container, key);
    await hold(renderer.container);

    const notice = textContent(find(renderer.container, "Text", "outcome-order-result-warning"));
    expect(notice).toContain("unknown");
    expect(notice).not.toMatch(/try again/i);
    expect(query(renderer.container, "Callout", "outcome-order-verify")).toHaveLength(1);

    // 未决锁压过草稿：按钮仍可长按，但提交被挡下，不会重发。
    await hold(renderer.container);
    expect(execute).toHaveBeenCalledOnce();

    await act(async () =>
      find(renderer.container, "Button", "outcome-order-verify-verified").props.onPress(),
    );
    expect(unresolved.getSnapshot().size).toBe(0);
    await act(async () => renderer.unmount());
  });
});
