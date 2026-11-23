// Edit Order 面装配（SIGLA-514 → 同屏改价改量）：两格草稿 → 内核联合计划器 → 唯一成品写动作 → 三档反馈。
//
// 本文件钉的是**编排**，不是视觉：
//   - 提交出去的 body 逐字来自 `prepareOpenOrderModify`（改了哪格动哪格，两格同改只发一次 modify；
//     asset / 方向 / reduce-only / TIF 或 trigger spec / cloid 原样保留）；
//   - 可改矩阵决定面内渲染哪几格；noop / 非法草稿确认键置灰，不支持的类型 / TIF 行内说明；
//   - 门挡下、结果未确认两档反馈都不关面且草稿可改正；
//   - 权威投影里目标 oid 消失 ⇒ 收面（本地草稿不是权威订单状态）。
// 计划器与市场实体一律用真件——把它们 mock 掉就等于把「壳没有自己算价格/数量」这条也测没了。
// 写动作也是真件：`useModifyOrderActions` 跑在 fake perps runtime + `TestAccountProvider` 的 signer 上，
// 提交 body 落在 `exchange.modify` 替身上，三态回执由替身的 resolve / reject 决定。
import { act, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider, type TradingGateKind } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot, type OrderFields } from "@sigla/perps";
import {
  createTestPerpsRuntime,
  hlRejectError,
  hlTransportError,
  Order,
  PerpMarket,
} from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { PerpOrderModifySheet } from "./PerpOrderModifySheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const BTC = new PerpMarket({
  coin: "BTC",
  assetIndex: 1,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

const mocks = vi.hoisted(() => ({
  rows: [] as unknown[],
  /** HL `modify` 替身：成品写动作唯一的出网口，提交 body 与回执都在这里。 */
  modify: vi.fn<(params: unknown) => Promise<unknown>>(),
  gateKind: "Ready" as TradingGateKind,
  notify: vi.fn(),
  onClose: vi.fn(),
  hapticError: vi.fn(),
  hapticImpact: vi.fn(),
}));

const ACCEPTED = { status: "ok", response: { type: "default" } };
/** HL 明确拒绝 ⇒ 内核归 rejected。 */
const rejectWith = (message: string) => Promise.reject(hlRejectError(message));
/** 传输层异常不带 HL 裁决 ⇒ 内核归 unknown。 */
const lostWith = (message: string) => Promise.reject(hlTransportError(message));
/**
 * 永不落地的请求：把这一笔钉在「在飞」。⚠️ 在飞登记是进程级的（按 oid + body 去重），钉住的 oid
 * 后面的用例再发同一份 body 会直接复用这条永不落地的 promise——在飞用例各用独立 oid。
 */
const inFlight = () => new Promise<never>(() => undefined);
vi.mock("../../useOpenOrdersProjection", () => ({
  useOpenOrdersProjection: () => ({ projection: { visibleRows: mocks.rows } }),
}));
vi.mock("../../../../platform/auth/readIdentityContext", () => ({
  useReadIdentity: () => ({ status: "authenticated", address: "0xabc" }),
}));
vi.mock("../../../../platform/feedback/feedback", () => ({ notify: mocks.notify }));
vi.mock("../../../../platform/haptics/haptics", () => ({
  hapticError: mocks.hapticError,
  hapticImpact: mocks.hapticImpact,
}));
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../../ui/patterns/loading-panel/LoadingPanel")),
  Spinner: "Spinner",
  SheetHeader: "SheetHeader",
  Button: "Button",
  // 值节点要真渲染出来，摘要的原值 / 新值锚点才查得到。
  Row: ({ value }: { value: ReactNode }) => value,
  Field: "Field",
  Tag: "Tag",
}));

/** Lingui 运行时替身：宏展开后只剩 `_(descriptor)`，取源文本并展开 ICU 单花括号占位符。 */
function translate(
  descriptor: { message?: string; id?: string; values?: Record<string, unknown> } | string,
): string {
  if (typeof descriptor === "string") return descriptor;
  const message = descriptor.message ?? descriptor.id ?? "";
  const values = descriptor.values ?? {};
  return message.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole,
  );
}
vi.mock("@lingui/react", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({ _: translate, i18n: { _: translate }, t: translate }),
}));

function order(overrides: Partial<OrderFields> = {}): Order {
  return new Order({
    oid: 900,
    coin: "BTC",
    side: "buy",
    limitPrice: "60000",
    size: "0.001",
    originalSize: "0.002",
    timestamp: 1_770_000_000_000,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
    ...overrides,
  });
}

function byTestId(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

type Field = "price" | "size";
type SummaryRow = Field | "value";

/** 写动作的真装配：fake perps runtime → 测试会话（预置 signer）→ 门适配（kind 由用例摆）。 */
function Harness({ children }: { readonly children: ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  const [runtime] = useState(() => createTestPerpsRuntime({ markets: [{ coin: "BTC" }] }));
  const [signer] = useState(() => createTestTradingSigner({ exchange: { modify: mocks.modify } }));
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(perpsRuntimeSlot, runtime),
        ]}
      >
        <TestAccountProvider signer={signer}>
          <TradingWriteIntentAdapterProvider
            gateKind={mocks.gateKind}
            guard={() => mocks.gateKind === "Ready"}
            requestEnableTrading={() => undefined}
            connect={() => undefined}
          >
            {children}
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 已提交的 modify body（`exchange.modify` 收到的第 n 笔，去掉 SDK 包装只留 oid / order）。 */
function sentBodies(): unknown[] {
  return mocks.modify.mock.calls.map(([params]) => {
    const { oid, order } = params as { oid: number; order: unknown };
    return { oid, order };
  });
}

function render(o: Order, extra: ReadonlyArray<Order> = []) {
  mocks.rows = [o, ...extra].map((item) => ({ type: "perps", order: item, market: BTC }));
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  const tree = (sheets: ReactNode) => <Harness>{sheets}</Harness>;
  act(() => {
    renderer.render(tree(<PerpOrderModifySheet oid={o.oid} onClose={mocks.onClose} />));
  });
  const input = (field: Field) => byTestId(renderer.container, `order-modify-input-${field}`);
  const type = (field: Field, text: string) => act(() => input(field)?.props.onChangeText(text));
  const confirmBtn = () => byTestId(renderer.container, "order-modify-confirm");
  const confirm = () => act(() => confirmBtn()?.props.onPress());
  const textOf = (testID: string) => {
    const node = byTestId(renderer.container, testID);
    return node === undefined ? undefined : String(node.props.children);
  };
  const errorText = () => textOf("order-modify-error");
  /** 摘要某行 `→` 右侧的新值；该格未改 / 草稿非法时不出。 */
  const nextText = (row: SummaryRow) => textOf(`order-modify-next-${row}`);
  /** 摘要某行的原值。 */
  const currentText = (row: SummaryRow) => textOf(`order-modify-current-${row}`);
  const draft = (field: Field) => String(input(field)?.props.value);
  /** 同一棵树里换一组面（收敛 / 并列别的 oid 用）。 */
  const rerender = (sheets: ReactNode) => act(() => renderer.render(tree(sheets)));
  return {
    renderer,
    input,
    type,
    confirmBtn,
    confirm,
    errorText,
    nextText,
    currentText,
    draft,
    rerender,
  };
}

afterEach(() => {
  mocks.modify.mockReset();
  mocks.notify.mockReset();
  mocks.onClose.mockReset();
  mocks.hapticError.mockReset();
  mocks.hapticImpact.mockReset();
  mocks.gateKind = "Ready";
  mocks.rows = [];
});

describe("PerpOrderModifySheet 面形", () => {
  it("照稿：标题 Edit Order，方向 tag 取 directionLabel，确认键文案 Confirm Changes", () => {
    const view = render(order({ side: "sell", reduceOnly: true }));

    const header = view.renderer.container.queryAll((el) => el.type === "SheetHeader")[0];
    expect(header?.props.title).toBe("Edit Order");
    const tags = view.renderer.container
      .queryAll((el) => el.type === "Tag")
      .map((el) => String(el.props.children));
    expect(tags).toEqual(["Close Long", "Limit"]);
    expect(view.confirmBtn()?.props.accessibilityLabel).toBe("Confirm Changes");
    act(() => view.renderer.unmount());
  });

  it("两格可改：Price / Size 同屏，草稿预填原值，单位走右槽", () => {
    const view = render(order());

    expect(view.draft("price")).toBe("60000");
    expect(view.draft("size")).toBe("0.001");
    expect(view.input("price")?.props.unit).toBe("USDC");
    expect(view.input("size")?.props.label).toBe("Size");
    expect(view.input("size")?.props.unit).toBe("BTC");
    act(() => view.renderer.unmount());
  });

  it("Stop Market（保护价不可改）：只渲染 Size 格，摘要 Price 行印 Market", () => {
    const view = render(
      order({
        orderType: "Stop Market",
        triggerCondition: "Price above 90000",
        triggerPrice: "90000",
        limitPrice: "92000",
        tif: null,
      }),
    );

    expect(view.input("price")).toBeUndefined();
    expect(view.input("size")).toBeDefined();
    expect(view.currentText("price")).toBe("Market");
    act(() => view.renderer.unmount());
  });
});

describe("PerpOrderModifySheet 提交 body", () => {
  it("同时改价改量：一次 modify、一份 body 同换 p 与 s，其余原样保留", async () => {
    mocks.modify.mockResolvedValue(ACCEPTED);
    const view = render(order({ reduceOnly: true }));

    view.type("price", "61234");
    view.type("size", "0.004");
    view.confirm();
    await act(async () => undefined);

    expect(sentBodies()).toEqual([
      {
        oid: 900,
        // 61234 经键入门放行、计划器原样出 body（超 5 sig figs 的 61234.5678 现在键入期就被拒，SIGLA-1151）。
        order: { a: 1, b: true, p: "61234", s: "0.004", r: true, t: { limit: { tif: "Gtc" } } },
      },
    ]);
    act(() => view.renderer.unmount());
  });

  it("只改量：限价原样回填（不会把价格一起改掉）", async () => {
    mocks.modify.mockResolvedValue(ACCEPTED);
    const view = render(order());

    view.type("size", "0.004");
    view.confirm();
    await act(async () => undefined);

    expect(sentBodies()[0]).toEqual({
      oid: 900,
      order: { a: 1, b: true, p: "60000", s: "0.004", r: false, t: { limit: { tif: "Gtc" } } },
    });
    act(() => view.renderer.unmount());
  });

  it("Stop Limit 改量：limitPx 回填真实限价、trigger spec 与 triggerPx 一字不动", async () => {
    mocks.modify.mockResolvedValue(ACCEPTED);
    const view = render(
      order({
        orderType: "Stop Limit",
        triggerCondition: "Price above 90000",
        triggerPrice: "90000",
        limitPrice: "50000",
        tif: null,
      }),
    );

    view.type("size", "0.004");
    view.confirm();
    await act(async () => undefined);

    expect(sentBodies()[0]).toMatchObject({
      order: {
        p: "50000",
        s: "0.004",
        t: { trigger: { isMarket: false, triggerPx: "90000", tpsl: "sl" } },
      },
    });
    act(() => view.renderer.unmount());
  });
});

describe("PerpOrderModifySheet 计划器分支", () => {
  it("刚打开（两格皆原值）：确认键置灰，摘要不出新值", () => {
    const view = render(order());

    expect(view.confirmBtn()?.props.disabled).toBe(true);
    expect(view.nextText("price")).toBeUndefined();
    expect(view.nextText("size")).toBeUndefined();
    expect(view.nextText("value")).toBeUndefined();
    act(() => view.renderer.unmount());
  });

  it("规整后与原值等价：确认键置灰，一个 modify 都不发", async () => {
    const view = render(order());

    // 60000.00001 键入期即被拒（SIGLA-1151）→ 草稿停在预填的 60000 = 与原值等价。
    view.type("price", "60000.00001");
    view.confirm();
    await act(async () => undefined);

    expect(view.confirmBtn()?.props.disabled).toBe(true);
    expect(mocks.modify).not.toHaveBeenCalled();
    expect(view.nextText("price")).toBeUndefined();
    act(() => view.renderer.unmount());
  });

  it.each(["", "0", "abc"])("非法草稿 %o：确认键置灰、不发、草稿留着可改正", async (raw) => {
    const view = render(order());

    view.type("price", raw);
    view.confirm();
    await act(async () => undefined);

    expect(view.confirmBtn()?.props.disabled).toBe(true);
    expect(mocks.modify).not.toHaveBeenCalled();
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(view.draft("price")).toBe(raw === "abc" ? "" : raw);
    act(() => view.renderer.unmount());
  });

  it("另一格合法也不放行：sub-lot 归零的量不许当成 0 发出去", async () => {
    const view = render(order());

    view.type("price", "61000");
    view.type("size", "0.00000");
    view.confirm();
    await act(async () => undefined);

    expect(view.confirmBtn()?.props.disabled).toBe(true);
    expect(mocks.modify).not.toHaveBeenCalled();
    act(() => view.renderer.unmount());
  });

  it("不支持的 TIF：行内说明原因，确认键置灰", () => {
    const view = render(order({ tif: null }));

    expect(view.errorText()).toBe("Modifying this TIF order is not supported");
    expect(view.confirmBtn()?.props.disabled).toBe(true);
    act(() => view.renderer.unmount());
  });

  it("摘要：变了的格印 原值 → 将要提交的新值（tick 规整看得见），Order Value 同步", () => {
    const view = render(order());

    view.type("price", "61234");

    expect(view.currentText("price")).toBe("$60,000");
    expect(view.nextText("price")).toBe("$61,234");
    expect(view.nextText("size")).toBeUndefined();
    // 原值与卡面同源：HL 口径 limitPx × origSz（60000 × 0.002，不随成交递减）。
    expect(view.currentText("value")).toBe("$120.00");
    // 改单 = 撤旧挂新，新单 origSz 就是提交的 s ⇒ 61234 × 0.001（计划器给的 notional，壳不裸算）。
    expect(view.nextText("value")).toBe("$61.23");
    act(() => view.renderer.unmount());
  });
});

describe("PerpOrderModifySheet 结果反馈", () => {
  it("HL 受理：提示已修改 + 关面（权威回读由内核 invalidate 触发）", async () => {
    mocks.modify.mockResolvedValue(ACCEPTED);
    const view = render(order());

    view.type("price", "61000");
    view.confirm();
    await act(async () => undefined);

    expect(mocks.notify.mock.calls).toEqual([["Order modified", "info"]]);
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
    // HL 已受理但未终结 ⇒ 轻冲击（成功档是成交才有的重量）。
    expect(mocks.hapticImpact).toHaveBeenCalledOnce();
    expect(mocks.hapticError).not.toHaveBeenCalled();
    act(() => view.renderer.unmount());
  });

  it("门挡下：给门文案、不关面、不宣称已提交", async () => {
    // 门文案取两壳同一张穷尽表（ADR-0204）；`NotReady` 由 run() 自己开登录 sheet，表里无声。
    mocks.gateKind = "Resolving";
    const view = render(order());

    view.type("price", "61000");
    view.confirm();
    await act(async () => undefined);

    expect(view.errorText()).toBe("Checking trading readiness. Please wait.");
    expect(mocks.modify).not.toHaveBeenCalled();
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
    // 动作根本没跑出去（ran:false）⇒ 无结果落地，触觉零（触觉不进分支链之前）。
    expect(mocks.hapticError).not.toHaveBeenCalled();
    expect(mocks.hapticImpact).not.toHaveBeenCalled();
    act(() => view.renderer.unmount());
  });

  it("HL 明确拒绝：给出可理解原因、不关面、草稿留着改正", async () => {
    mocks.modify.mockImplementation(() => rejectWith("Order price cannot be more than 80% away"));
    const view = render(order());

    view.type("price", "61000");
    view.confirm();
    await act(async () => undefined);

    expect(view.errorText()).toBe("Order price cannot be more than 80% away");
    expect(view.draft("price")).toBe("61000");
    expect(mocks.onClose).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
    // 被拒 = 结果落地（面内 inline error 是可见反馈），无 toast 也震。
    expect(mocks.hapticError).toHaveBeenCalledOnce();
    expect(mocks.hapticImpact).not.toHaveBeenCalled();
    act(() => view.renderer.unmount());
  });

  it("HL 拒绝 ALO 改单穿价：剥掉 bbo 盘口尾巴，与官方逐字一致（SIGLA-1266）", async () => {
    mocks.modify.mockImplementation(() =>
      rejectWith(
        "Error placing new order during modify: Post only order would have immediately matched, bbo was 0.003689@0.003696.",
      ),
    );
    const view = render(order());

    view.type("price", "61000");
    view.confirm();
    await act(async () => undefined);

    expect(view.errorText()).toBe(
      "Error placing new order during modify: Post only order would have immediately matched",
    );
    act(() => view.renderer.unmount());
  });

  it("结果未确认（unknown）：不宣称失败、不催重试，指向权威表并收面", async () => {
    // unknown 会把该 oid 登记进进程级未确认表（30s 收敛窗）：用独立 oid，免得锁住后面用例的 900。
    mocks.modify.mockImplementation(() => lostWith("Network request failed"));
    const view = render(order({ oid: 910 }));

    view.type("price", "61000");
    view.confirm();
    await act(async () => undefined);

    expect(mocks.notify.mock.calls).toEqual([
      ["We couldn't confirm this modification. Check Open orders or Order history.", "error"],
    ]);
    // 收面（本地草稿不是权威状态）；面上不留「失败」字样。
    expect(mocks.onClose).toHaveBeenCalledTimes(1);
    expect(view.errorText()).toBeUndefined();
    // 结果不明归失败档（与文案「去查挂单和历史」同口径）。
    expect(mocks.hapticError).toHaveBeenCalledOnce();
    expect(mocks.hapticImpact).not.toHaveBeenCalled();
    act(() => view.renderer.unmount());
  });

  it("unknown 未收敛期间：同一 oid 的确认键锁死，一发都不发", async () => {
    // 先让 920 落一次 unknown（进程级未确认表登记，权威挂单没收敛前不清），再重开同一 oid 的面。
    mocks.modify.mockImplementation(() => lostWith("Network request failed"));
    const first = render(order({ oid: 920 }));
    first.type("price", "61000");
    first.confirm();
    await act(async () => undefined);
    act(() => first.renderer.unmount());
    mocks.modify.mockClear();

    const view = render(order({ oid: 920 }));
    view.type("price", "61000");
    view.confirm();
    await act(async () => undefined);

    expect(mocks.modify).not.toHaveBeenCalled();
    expect(view.confirmBtn()?.props.disabled).toBe(true);
    act(() => view.renderer.unmount());
  });

  it("别的 oid 未确认：本面照常可提交（不搞全局锁）", async () => {
    mocks.modify.mockImplementation(() => lostWith("Network request failed"));
    const other = render(order({ oid: 921 }));
    other.type("price", "61000");
    other.confirm();
    await act(async () => undefined);
    act(() => other.renderer.unmount());
    mocks.modify.mockReset();
    mocks.modify.mockResolvedValue(ACCEPTED);

    const view = render(order());
    view.type("price", "61000");
    view.confirm();
    await act(async () => undefined);

    expect(sentBodies().map((body) => (body as { oid: number }).oid)).toEqual([900]);
    act(() => view.renderer.unmount());
  });

  it("本 oid 有改单在飞：确认键进 pending 态，挡住重复提交", async () => {
    mocks.modify.mockImplementation(inFlight);
    const view = render(order({ oid: 930 }));

    view.type("price", "61000");
    view.confirm();
    await act(async () => undefined);

    expect(mocks.modify).toHaveBeenCalledTimes(1);
    expect(view.confirmBtn()?.props.disabled).toBe(true);
    act(() => view.renderer.unmount());
  });

  it("别的 oid 在飞：本面照常可提交（不搞全局锁）", async () => {
    // 901 的面先发出去并钉在飞，再把 900 的面并列挂进同一棵树。
    mocks.modify.mockImplementation(inFlight);
    const other = order({ oid: 901 });
    const view = render(other, [order()]);
    view.type("price", "61000");
    view.confirm();
    await act(async () => undefined);
    expect(mocks.modify).toHaveBeenCalledTimes(1);
    view.rerender(
      <>
        <PerpOrderModifySheet oid={901} onClose={mocks.onClose} />
        <PerpOrderModifySheet oid={900} onClose={mocks.onClose} />
      </>,
    );

    const inputs = (field: Field) =>
      view.renderer.container.queryAll(
        (element) => element.props.testID === `order-modify-input-${field}`,
      );
    act(() => inputs("price")[1]?.props.onChangeText("61000"));
    const confirms = view.renderer.container.queryAll(
      (element) => element.props.testID === "order-modify-confirm",
    );

    expect(confirms[0]?.props.disabled).toBe(true);
    expect(confirms[1]?.props.disabled).toBe(false);
    act(() => view.renderer.unmount());
  });
});

// ── code review 认下的输入面硬点（SIGLA-514）────────────────────────────────────
describe("PerpOrderModifySheet 草稿输入", () => {
  it("逗号小数分隔符归一成小数点，不是被 strip 掉（否则 1,5 会变成十倍的 15）", async () => {
    mocks.modify.mockResolvedValue(ACCEPTED);
    const view = render(order());

    view.type("price", "1,5");

    expect(view.draft("price")).toBe("1.5");
    expect(view.nextText("price")).toBe("$1.5");
    view.confirm();
    await act(async () => undefined);
    expect(sentBodies()[0]).toMatchObject({ order: { p: "1.5" } });
    act(() => view.renderer.unmount());
  });

  it("键入期接纳门：BTC szDecimals=5 ⇒ 价格 1 位小数 / size 5 位小数，非法键入草稿不变", () => {
    const view = render(order());

    view.type("price", "6000.5");
    expect(view.draft("price")).toBe("6000.5");
    for (const invalid of ["6000.55", "6000.5.1"]) {
      view.type("price", invalid);
      expect(view.draft("price")).toBe("6000.5");
    }
    // 逗号先归一再判：de-DE 键盘的 `1,55` 归一成 1.55 后同样被拒；`1,5` 放行
    view.type("price", "1,55");
    expect(view.draft("price")).toBe("6000.5");
    view.type("price", "1,5");
    expect(view.draft("price")).toBe("1.5");

    view.type("size", "0.12345");
    expect(view.draft("size")).toBe("0.12345");
    view.type("size", "0.123456");
    expect(view.draft("size")).toBe("0.12345");
    act(() => view.renderer.unmount());
  });

  it("摘要两侧同一支 size formatter（不能一边带千分位一边不带）", () => {
    const big = order({ size: "1200000", originalSize: "1200000" });
    const view = render(big);

    view.type("size", "1300000");

    expect(view.currentText("size")).toBe("1,200,000.00000 BTC");
    expect(view.nextText("size")).toBe("1,300,000.00000 BTC");
    act(() => view.renderer.unmount());
  });

  it("提交期冻结输入：草稿不许漂离已经签出去的那份 body", async () => {
    mocks.modify.mockImplementation(inFlight);
    const view = render(order({ oid: 931 }));
    view.type("price", "61000");
    view.confirm();
    await act(async () => undefined);

    expect(view.input("price")?.props.editable).toBe(false);
    expect(view.input("size")?.props.editable).toBe(false);
    act(() => view.renderer.unmount());
  });

  it("本 oid 已有改单在飞：确认彻底不算数，一发都不发", async () => {
    // 按钮已置灰，这里挡的是「灰之前落下的第二下」：`createTradingWriteAction.run()` 对 in-flight
    // 回的是**不带 reason** 的 `{ ran: false }`，放它走完一圈只会把面上已有的说明洗成空白。
    mocks.modify.mockImplementation(inFlight);
    const view = render(order({ oid: 932 }));

    view.type("price", "61000");
    view.confirm();
    await act(async () => undefined);
    view.confirm();
    await act(async () => undefined);

    // 只有第一下真发出去；第二下既不再发 modify，也不收面。
    expect(mocks.modify).toHaveBeenCalledTimes(1);
    expect(mocks.onClose).not.toHaveBeenCalled();
    act(() => view.renderer.unmount());
  });
});

describe("PerpOrderModifySheet 权威收敛", () => {
  it("目标 oid 从权威投影消失（改单落地换了新 oid / 被撤 / 成交）→ 收面", () => {
    const view = render(order());
    expect(mocks.onClose).not.toHaveBeenCalled();

    mocks.rows = [];
    view.rerender(<PerpOrderModifySheet oid={900} onClose={mocks.onClose} />);

    expect(mocks.onClose).toHaveBeenCalledTimes(1);
    act(() => view.renderer.unmount());
  });

  it("挂单还没到就零命中：那一帧不算「没了」，刚点开的面不许自己消失", () => {
    const view = render(order());
    mocks.rows = [];
    const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
    act(() => {
      renderer.render(
        <Harness>
          <PerpOrderModifySheet oid={900} onClose={mocks.onClose} />
        </Harness>,
      );
    });

    expect(mocks.onClose).not.toHaveBeenCalled();
    act(() => renderer.unmount());
    act(() => view.renderer.unmount());
  });
});
