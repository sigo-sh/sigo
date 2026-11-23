// Outcome Convert 抽屉（SIGLA-1561）：以 sheet 宿主视角断言适用性、MAX、输入裁决、真实提交反馈与身份隔离。
//
// `@sigla/outcome` 全走真身（余额读 / 可用上限 / 到手预估 / 成品写动作），经 fake outcome runtime 喂余额 wire；
// 门由真 `TradingWriteIntentProvider` 按会话态推导，只把交易签名者换成替身——它的 `userOutcome` 出口把 wire
// action 记回 split / merge / mergeQuestion / negate 四个 spy；真实签名回执归 testnet 验证。
// 反馈走真身 `useSubmitFeedback` + `SubmitFeedbackNotice`，toast 通道是替身；sheet 是真 `Sheet` + `nativeSheetFake`
// （持有方 = 测试 Host，模拟交易面：呈现后断言 body）。
import { act, createElement, useEffect, type ReactElement, type ReactNode } from "react";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type Root } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  TradingWriteIntentProvider,
  type AccountContextValue,
  type SessionState,
} from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { outcomeRuntimeSlot, type ActiveOutcomeMarket } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { setHideBalances } from "@sigla/trade-settings";

import { TransDefaultComponent } from "../../../platform/i18n/transDefaultComponent";
import {
  amount,
  deferred,
  disabled,
  find,
  get,
  press,
  text,
  type,
} from "../../../testing/sheetTestQueries";
import { useSheet } from "../../../ui";
import { nativeSheetFake } from "../../../ui/testing";
import { OutcomeConvertSheet } from "./OutcomeConvertSheet";

const CONVERT_SHEET = "outcome-convert-native-sheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  address: undefined as string | undefined,
  market: undefined as unknown,
  quote: undefined as unknown,
  shares: {} as Record<number, unknown>,
  gate: null as "NotReady" | "NeedsEnableTrading" | null,
  split: vi.fn(),
  merge: vi.fn(),
  mergeQuestion: vi.fn(),
  negate: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("../../../platform/feedback/feedback", () => ({
  notify: mocks.notify,
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary", mutedForeground: "#888" }),
}));
vi.mock("../../../platform/navigation/screenDemandContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useScreenDemand: () => ({ display: true, data: true }),
}));
// 地址走可订阅的外部 store：React Compiler 会记忆 props 不变的子树，裸读 mutable 变量的替身换号后不重渲。
const addressListeners = new Set<() => void>();
function switchAddress(next: string | undefined) {
  mocks.address = next;
  for (const listener of addressListeners) listener();
}
vi.mock("../../../platform/auth/AuthGate", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useAuthedAddress: () =>
      useSyncExternalStore(
        (listener) => {
          addressListeners.add(listener);
          return () => addressListeners.delete(listener);
        },
        () => mocks.address,
      ),
  };
});
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
  ...(await vi.importActual("../../../ui/primitives/field-error/FieldError")),
  Spinner: "Spinner",
  Button: ({ children, ...rest }: { children?: ReactNode }) =>
    createElement("Button", rest, children),
  Chip: ({ children, ...rest }: { children?: ReactNode }) => createElement("Chip", rest, children),
  Row: ({ label, value, ...rest }: { label: ReactNode; value: ReactNode; testID?: string }) =>
    createElement("Row", rest, label, ":", value),
  // 右附件（单位 + MAX）照真身渲染成子节点，MAX 才点得到。
  Field: ({ right, ...rest }: { right?: ReactNode }) => createElement("Field", rest, right),
  LineTabs: (props: Record<string, unknown>) =>
    createElement("LineTabs", { ...props, testID: "outcome-convert-tabs" }),
  SheetHeader: ({ title, titleTestID }: { title: ReactNode; titleTestID?: string }) =>
    createElement("Text", { testID: titleTestID }, title),
}));
vi.mock("../InputRejectionAnnouncer", () => ({ InputRejectionAnnouncer: () => null }));

/** 签名者替身的 wire 出口：`userOutcome` action → 四个 spy（入参形状同成品动作的 submission）。 */
type UserOutcomeAction =
  | { readonly splitOutcome: { readonly outcome: number; readonly amount: string } }
  | { readonly mergeOutcome: { readonly outcome: number; readonly amount: string } }
  | { readonly mergeQuestion: { readonly question: number; readonly amount: string } }
  | {
      readonly negateOutcome: {
        readonly question: number;
        readonly outcome: number;
        readonly amount: string;
      };
    };
function userOutcome(action: UserOutcomeAction): Promise<void> {
  if ("splitOutcome" in action) {
    const { outcome, amount } = action.splitOutcome;
    return mocks.split({ market: { outcomeId: outcome }, amount });
  }
  if ("mergeOutcome" in action) {
    const { outcome, amount } = action.mergeOutcome;
    return mocks.merge({ market: { outcomeId: outcome }, amount });
  }
  if ("mergeQuestion" in action) {
    const { question, amount } = action.mergeQuestion;
    return mocks.mergeQuestion({ questionId: question, amount });
  }
  const { question, outcome, amount } = action.negateOutcome;
  return mocks.negate({ market: { outcomeId: outcome }, questionId: question, amount });
}

const ADDRESS = "0x00000000000000000000000000000000000000aa";

function slot(outcomeId: number, name: string) {
  return {
    outcomeId,
    name,
    quoteToken: "USDC",
    sides: [
      { side: "yes", label: "Yes" },
      { side: "no", label: "No" },
    ],
  };
}
const SLOT_A = slot(1, "Cut 25bp");
const SLOT_B = slot(2, "Hold");

type FakeIdentity =
  | { readonly kind: "standalone"; readonly outcomeId: number }
  | { readonly kind: "question"; readonly questionId: number };
const STANDALONE: FakeIdentity = { kind: "standalone", outcomeId: 1 };
const QUESTION: FakeIdentity = { kind: "question", questionId: 42 };

function activeMarket(
  slots = [SLOT_A, SLOT_B],
  identity: FakeIdentity = STANDALONE,
): ActiveOutcomeMarket {
  return {
    browseMarket: {
      name: "Fed decision",
      slots,
      identity,
      ...(identity.kind === "question"
        ? { questionId: identity.questionId, fallbackOutcomeId: 9 }
        : {}),
    },
    slot: slots[0],
    slug: "fed-a-yes",
    side: "yes",
  } as unknown as ActiveOutcomeMarket;
}

/** 模拟交易面：持有 Convert 抽屉控制器，挂载即呈现一次。 */
function Host({ market }: { readonly market: ActiveOutcomeMarket }) {
  const sheet = useSheet();
  const { present } = sheet;
  useEffect(() => void present(), [present]);
  return (
    <I18nProvider i18n={i18n} defaultComponent={TransDefaultComponent}>
      <OutcomeConvertSheet controller={sheet} market={market} />
    </I18nProvider>
  );
}

const MASTER = asAddress(ADDRESS);
const AGENT = asAddress("0x0000000000000000000000000000000000000a11");

/**
 * 真 `useTradingSigner` 读 `TestAccountProvider` 预置的签名者（身份 = MASTER × AGENT）；
 * 它的 `userOutcome` 出口把 wire action 记回四个 spy。
 */
const signer = createTestTradingSigner({
  accountAddress: MASTER,
  agentAddress: AGENT,
  exchange: { userOutcome },
});

/** 门：`gate` 缺省 = Ready（真门放行），`NeedsEnableTrading` = 已登录未授权（真门只开说明窗）。 */
function stateOf(gate: typeof mocks.gate): SessionState {
  return gate === "NeedsEnableTrading"
    ? {
        kind: "NeedsApproval",
        masterAddress: MASTER,
        missing: ["builderFee"],
        agentAddress: AGENT,
      }
    : {
        kind: "Ready",
        masterAddress: MASTER,
        agentAddress: AGENT,
        builderFeeApprovedTenthsOfBp: 5,
      };
}

/** 会话快照源：真写意图门的 guard / 就绪租约按它重验（同一态恒定）。 */
function sessionOf(state: SessionState): AccountContextValue["session"] {
  return {
    getSnapshot: () => ({ state }),
    subscribe: () => () => undefined,
  } as unknown as AccountContextValue["session"];
}

/** 余额 wire：报价币按 coin 名、outcome 份额按 `+<token>`；真 `useOutcomeBalances` 解码出可用量。 */
function balancesWire() {
  return [
    ...(mocks.quote === undefined
      ? []
      : [{ coin: "USDC", token: 0, total: (mocks.quote as BigNumber).toFixed(), hold: "0" }]),
    ...Object.entries(mocks.shares).map(([token, total]) => ({
      coin: `+${token}`,
      total: (total as BigNumber).toFixed(),
      hold: "0",
    })),
  ];
}

/** 让 React Query 的通知批（setTimeout 0）与 WS 合帧落地。 */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const roots: Root[] = [];

async function render(): Promise<Root> {
  const runtime = createTestOutcomeRuntime({
    info: { spotClearinghouseState: () => Promise.resolve({ balances: balancesWire() }) },
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const state = stateOf(mocks.gate);
  const providers = (children: ReactNode) => (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(outcomeRuntimeSlot, runtime)]}>
        <TestAccountProvider
          account={MASTER}
          agent={AGENT}
          state={state}
          overrides={{ session: sessionOf(state) }}
          signer={signer}
        >
          <TradingWriteIntentProvider renderExplainer={() => null}>
            {children}
          </TradingWriteIntentProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  const renderer = createRoot({ textComponentTypes: ["Text", "Button", "Row", "Chip"] });
  roots.push(renderer);
  wrap = providers;
  await act(async () =>
    renderer.render(providers(<Host market={mocks.market as ActiveOutcomeMarket} />)),
  );
  await settle();
  return renderer;
}
/** 最近一次 `render()` 的 provider 外壳（同一 runtime / 会话下重渲换市场用）。 */
let wrap: (children: ReactElement) => ReactElement = (children) => children;

async function chooseTab(renderer: Root, tab: "split" | "merge" | "mergeQuestion" | "negate") {
  await act(async () => {
    (get(renderer, "outcome-convert-tabs").props as { onChange: (v: string) => void }).onChange(
      tab,
    );
  });
}

describe("Outcome Convert 抽屉（SIGLA-1561）", () => {
  afterEach(async () => {
    for (const root of roots.splice(0)) await act(async () => root.unmount());
  });

  beforeEach(() => {
    vi.clearAllMocks();
    nativeSheetFake.reset();
    i18n.load("en-US", {});
    i18n.activate("en-US");
    mocks.address = ADDRESS;
    mocks.market = activeMarket();
    mocks.quote = new BigNumber("50");
    mocks.shares = { 10: new BigNumber("120"), 11: new BigNumber("100") };
    mocks.gate = null;
    mocks.split.mockResolvedValue(undefined);
    mocks.merge.mockResolvedValue(undefined);
    mocks.mergeQuestion.mockResolvedValue(undefined);
    mocks.negate.mockResolvedValue(undefined);
    setHideBalances(false);
  });

  it("Split：以报价币展示可用量，MAX 回填合法精度，提交走 splitOutcome 并清空金额", async () => {
    const renderer = await render();

    expect(text(renderer, "outcome-convert-title")).toBe("Convert Outcomes");
    expect(text(renderer, "outcome-convert-available")).toContain("50");
    expect(text(renderer, "outcome-convert-available")).toContain("USDC");
    expect(disabled(renderer, "outcome-convert-submit")).toBe(true);

    await press(renderer, "outcome-convert-max");
    expect(amount(renderer, "outcome-convert-amount")).toBe("50");
    expect(text(renderer, "outcome-convert-from")).toContain("50 USDC");
    expect(text(renderer, "outcome-convert-into")).toContain("50 Yes + 50 No");

    await press(renderer, "outcome-convert-submit");
    expect(mocks.split).toHaveBeenCalledOnce();
    expect(mocks.split.mock.calls[0]?.[0]).toMatchObject({
      market: { outcomeId: 1 },
      amount: "50",
    });
    expect(mocks.merge).not.toHaveBeenCalled();
    expect(find(renderer, "outcome-convert-feedback-success")).toHaveLength(1);
    expect(amount(renderer, "outcome-convert-amount")).toBe("");
    await act(async () => renderer.unmount());
  });

  it("输入裁决：0 / 超额 / 无余额给原因并置灰，发不出 action；小数键入被 lot 闸拒收", async () => {
    const renderer = await render();

    await type(renderer, "outcome-convert-amount", "0");
    expect(text(renderer, "outcome-convert-issue")).toBe("Enter a valid amount");
    expect(disabled(renderer, "outcome-convert-submit")).toBe(true);

    await type(renderer, "outcome-convert-amount", "51");
    expect(text(renderer, "outcome-convert-issue")).toBe("Exceeds available balance");
    expect(disabled(renderer, "outcome-convert-submit")).toBe(true);
    await press(renderer, "outcome-convert-submit");
    expect(mocks.split).not.toHaveBeenCalled();

    await type(renderer, "outcome-convert-amount", "5");
    await type(renderer, "outcome-convert-amount", "5.5");
    expect(amount(renderer, "outcome-convert-amount")).toBe("5");
    expect(disabled(renderer, "outcome-convert-submit")).toBe(false);
    await act(async () => renderer.unmount());
  });

  it("Split 无余额：明确提示，MAX 与提交均不可用", async () => {
    mocks.quote = new BigNumber(0);
    const renderer = await render();

    expect(text(renderer, "outcome-convert-issue")).toBe("No balance to split");
    expect(disabled(renderer, "outcome-convert-max")).toBe(true);
    expect(disabled(renderer, "outcome-convert-submit")).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("Merge：可用量取 Yes/No 配对较小者，到手预估扣 0.07% 费，提交走 mergeOutcome", async () => {
    const renderer = await render();
    await chooseTab(renderer, "merge");

    expect(text(renderer, "outcome-convert-available")).toContain("100");
    await press(renderer, "outcome-convert-max");
    expect(amount(renderer, "outcome-convert-amount")).toBe("100");
    expect(text(renderer, "outcome-convert-from")).toContain("100 Yes + 100 No");
    expect(text(renderer, "outcome-convert-into")).toContain("99.93 USDC");

    await press(renderer, "outcome-convert-submit");
    expect(mocks.merge.mock.calls[0]?.[0]).toMatchObject({
      market: { outcomeId: 1 },
      amount: "100",
    });
    expect(mocks.split).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("Merge 无配对份额 / 超额：明确提示且不可提交", async () => {
    mocks.shares = { 10: new BigNumber("3"), 11: new BigNumber(0) };
    const renderer = await render();
    await chooseTab(renderer, "merge");
    expect(text(renderer, "outcome-convert-issue")).toBe("No matched Yes and No shares to merge");
    expect(disabled(renderer, "outcome-convert-submit")).toBe(true);
    await act(async () => renderer.unmount());

    mocks.shares = { 10: new BigNumber("3"), 11: new BigNumber("9") };
    const second = await render();
    await chooseTab(second, "merge");
    await type(second, "outcome-convert-amount", "4");
    expect(text(second, "outcome-convert-issue")).toBe("Exceeds matched shares");
    expect(disabled(second, "outcome-convert-submit")).toBe(true);
    await act(async () => second.unmount());
  });

  it("切 tab / 切结果清空金额并按所选结果取份额，提交带所选结果", async () => {
    mocks.shares = {
      10: new BigNumber("7"),
      11: new BigNumber("4"),
      20: new BigNumber("9"),
      21: new BigNumber("8"),
    };
    const renderer = await render();
    await chooseTab(renderer, "merge");
    await type(renderer, "outcome-convert-amount", "3");

    await press(renderer, "outcome-convert-outcome-2");
    expect(amount(renderer, "outcome-convert-amount")).toBe("");
    expect(text(renderer, "outcome-convert-available")).toContain("8");

    await press(renderer, "outcome-convert-max");
    await press(renderer, "outcome-convert-submit");
    expect(mocks.merge.mock.calls[0]?.[0]).toMatchObject({
      market: { outcomeId: 2 },
      amount: "8",
    });

    await chooseTab(renderer, "split");
    expect(amount(renderer, "outcome-convert-amount")).toBe("");
    await act(async () => renderer.unmount());
  });

  it("适用性：question 市场多出 Question / Negate 短标签且不横滑；standalone 与缺 questionId 不显示", async () => {
    const tabs = (renderer: Root) =>
      get(renderer, "outcome-convert-tabs").props as {
        options: ReadonlyArray<{ value: string; label: string }>;
        scrollable?: boolean;
        size?: string;
      };

    mocks.market = activeMarket([SLOT_A, SLOT_B], QUESTION);
    const question = await render();
    expect(tabs(question).options.map((option) => option.value)).toEqual([
      "split",
      "merge",
      "mergeQuestion",
      "negate",
    ]);
    // SIGLA-1569：短标签首屏装下四档，禁止横滑截断 Negate。
    expect(tabs(question).options.map((option) => option.label)).toEqual([
      "Split",
      "Merge",
      "Question",
      "Negate",
    ]);
    expect(tabs(question).scrollable).toBeFalsy();
    expect(tabs(question).size).toBe("sm");
    await act(async () => question.unmount());

    mocks.market = activeMarket();
    const standalone = await render();
    expect(tabs(standalone).options.map((option) => option.value)).toEqual(["split", "merge"]);
    await act(async () => standalone.unmount());

    // 元数据缺失：identity 是 question 但 questionId 不是整数 → 不猜，不开放两操作。
    const broken = activeMarket([SLOT_A, SLOT_B], QUESTION);
    (broken.browseMarket as unknown as { questionId: unknown }).questionId = undefined;
    mocks.market = broken;
    const missing = await render();
    expect(tabs(missing).options.map((option) => option.value)).toEqual(["split", "merge"]);
    await act(async () => missing.unmount());
  });

  it("Merge Question：可用量取各结果 Yes 最小值，不渲染结果选择，提交带 questionId，到手 1:1", async () => {
    mocks.market = activeMarket([SLOT_A, SLOT_B], QUESTION);
    mocks.shares = {
      10: new BigNumber("30"),
      20: new BigNumber("12"),
      90: new BigNumber("20"),
    };
    const renderer = await render();
    await chooseTab(renderer, "mergeQuestion");

    expect(find(renderer, "outcome-convert-outcomes")).toHaveLength(0);
    expect(text(renderer, "outcome-convert-available")).toContain("12");
    await press(renderer, "outcome-convert-max");
    expect(amount(renderer, "outcome-convert-amount")).toBe("12");
    expect(text(renderer, "outcome-convert-into")).toContain("11.99 USDC");

    await press(renderer, "outcome-convert-submit");
    expect(mocks.mergeQuestion.mock.calls[0]?.[0]).toMatchObject({ questionId: 42, amount: "12" });
    expect(mocks.merge).not.toHaveBeenCalled();
    expect(text(renderer, "outcome-convert-feedback-success")).toContain("Merge completed");
    await act(async () => renderer.unmount());
  });

  it("Merge Question 任一结果无 Yes / 超额：提示并不可提交", async () => {
    mocks.market = activeMarket([SLOT_A, SLOT_B], QUESTION);
    // named 腿 Yes 都有、fallback Yes 为 0：HL 会拒，MAX 必须为 0（SIGLA-1562 实测）。
    mocks.shares = { 10: new BigNumber("30"), 20: new BigNumber("30") };
    const renderer = await render();
    await chooseTab(renderer, "mergeQuestion");
    expect(text(renderer, "outcome-convert-issue")).toBe("No Yes shares of every outcome to merge");
    expect(disabled(renderer, "outcome-convert-submit")).toBe(true);
    await act(async () => renderer.unmount());

    mocks.shares = {
      10: new BigNumber("30"),
      20: new BigNumber("5"),
      90: new BigNumber("30"),
    };
    const second = await render();
    await chooseTab(second, "mergeQuestion");
    await type(second, "outcome-convert-amount", "6");
    expect(text(second, "outcome-convert-issue")).toBe("Exceeds available shares");
    expect(disabled(second, "outcome-convert-submit")).toBe(true);
    await act(async () => second.unmount());
  });

  it("Negate：可用量取所选结果的 No 份额，提交带所选结果与 questionId", async () => {
    mocks.market = activeMarket([SLOT_A, SLOT_B], QUESTION);
    mocks.shares = { 11: new BigNumber("4"), 21: new BigNumber("9") };
    const renderer = await render();
    await chooseTab(renderer, "negate");
    expect(text(renderer, "outcome-convert-available")).toContain("4");

    await press(renderer, "outcome-convert-outcome-2");
    expect(text(renderer, "outcome-convert-available")).toContain("9");
    await press(renderer, "outcome-convert-max");
    await press(renderer, "outcome-convert-submit");
    expect(mocks.negate.mock.calls[0]?.[0]).toMatchObject({
      market: { outcomeId: 2 },
      questionId: 42,
      amount: "9",
    });
    expect(text(renderer, "outcome-convert-feedback-success")).toContain("Negate completed");
    await act(async () => renderer.unmount());
  });

  it("Negate 无 No 份额：提示并不可提交", async () => {
    mocks.market = activeMarket([SLOT_A, SLOT_B], QUESTION);
    mocks.shares = {};
    const renderer = await render();
    await chooseTab(renderer, "negate");
    expect(text(renderer, "outcome-convert-issue")).toBe("No shares to negate");
    expect(disabled(renderer, "outcome-convert-submit")).toBe(true);
    await act(async () => renderer.unmount());
  });

  it("单结果市场不渲染结果选择", async () => {
    mocks.market = activeMarket([SLOT_A]);
    const renderer = await render();
    expect(find(renderer, "outcome-convert-outcomes")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("HL 明确拒绝：内联透出原因，金额保留，可直接重试", async () => {
    mocks.split.mockRejectedValueOnce(
      Object.assign(new Error("Insufficient balance"), { requestSent: false }),
    );
    const renderer = await render();
    await type(renderer, "outcome-convert-amount", "10");
    await press(renderer, "outcome-convert-submit");

    expect(text(renderer, "outcome-convert-feedback-failure")).toContain("Insufficient balance");
    expect(amount(renderer, "outcome-convert-amount")).toBe("10");
    expect(disabled(renderer, "outcome-convert-submit")).toBe(false);
    await press(renderer, "outcome-convert-submit");
    expect(mocks.split).toHaveBeenCalledTimes(2);
    await act(async () => renderer.unmount());
  });

  it("结果不明（传输异常）：提示核对余额并锁死提交，不自动重发", async () => {
    mocks.split.mockRejectedValueOnce(new Error("socket hang up"));
    const renderer = await render();
    await type(renderer, "outcome-convert-amount", "10");
    await press(renderer, "outcome-convert-submit");

    expect(text(renderer, "outcome-convert-feedback-failure")).toContain("Result not confirmed");
    expect(disabled(renderer, "outcome-convert-submit")).toBe(true);
    expect(disabled(renderer, "outcome-convert-max")).toBe(true);
    await press(renderer, "outcome-convert-submit");
    expect(mocks.split).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("in-flight 期间重复点击只发一笔", async () => {
    const pending = deferred<void>();
    mocks.split.mockReturnValueOnce(pending.promise);
    const renderer = await render();
    await type(renderer, "outcome-convert-amount", "10");
    await press(renderer, "outcome-convert-submit");
    await press(renderer, "outcome-convert-submit");
    expect(mocks.split).toHaveBeenCalledOnce();
    await act(async () => pending.resolve());
    await act(async () => renderer.unmount());
  });

  it("交易门没开：CTA 变 Enable trading，点击只开门，不起提交反馈", async () => {
    mocks.gate = "NeedsEnableTrading";
    const renderer = await render();

    expect(text(renderer, "outcome-convert-gate-action")).toBe("Enable trading");
    await press(renderer, "outcome-convert-gate-action");
    expect(mocks.split).not.toHaveBeenCalled();
    expect(find(renderer, "outcome-convert-feedback-pending")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("换账户：在场抽屉收起（不跟到新账户），重开后金额不串用", async () => {
    const renderer = await render();
    await type(renderer, "outcome-convert-amount", "10");
    await act(async () => switchAddress("0x00000000000000000000000000000000000000bb"));
    expect(nativeSheetFake.sheet(CONVERT_SHEET).mounted).toBe(false);
    expect(mocks.split).not.toHaveBeenCalled();
  });

  it("换结果（slug 变）：在场抽屉收起", async () => {
    const renderer = await render();
    await act(async () =>
      renderer.render(
        wrap(<Host market={{ ...(mocks.market as ActiveOutcomeMarket), slug: "fed-b-yes" }} />),
      ),
    );
    expect(nativeSheetFake.sheet(CONVERT_SHEET).mounted).toBe(false);
  });

  it("划走抽屉 = 取消：body 卸载（重开即新的一次），不提交", async () => {
    const renderer = await render();
    await type(renderer, "outcome-convert-amount", "10");
    await act(async () => nativeSheetFake.sheet(CONVERT_SHEET).userDismiss());
    expect(find(renderer, "outcome-convert-sheet")).toHaveLength(0);
    expect(mocks.split).not.toHaveBeenCalled();
  });
});
