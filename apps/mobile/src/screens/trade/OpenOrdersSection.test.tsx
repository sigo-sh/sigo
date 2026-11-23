// Trade 屏挂单区（SIGLA-513）。判据：
//   ① 行按**订单所属 context** 分派渲染与撤单动作——Type 选项不是无数据接线的装饰控件；
//   ② 徽标 / 卡片 / 空态 / 撤单共用同一份可见投影：被筛掉的单一行都不渲染；
//   ③ 「筛完零命中」与「账户零挂单」是两种反馈，前者带清空条件入口；
//   ④ 永续卡的杠杆 tag 只在同 coin 有非空持仓时给（SIGLA-885）。
import { act, type ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  AccountSessionProvider,
  TradingWriteIntentProvider,
  type AccountContextValue,
} from "@sigla/account";
import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime, OutcomeMarket, OutcomeOpenOrder } from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import {
  AccountSummary,
  createTestPerpsRuntime,
  Order,
  PerpMarket,
  Position,
} from "@sigla/perps/testing";
import type { AccountOpenOrderRow, AccountOpenOrdersProjection } from "@sigla/portfolio";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime, SpotMarket, SpotOpenOrder } from "@sigla/spot/testing";

import { OpenOrdersSection } from "./OpenOrdersSection";
import type { OpenOrdersProjectionRead } from "./useOpenOrdersProjection";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
function translate(descriptor: { message?: string; id?: string } | string): string {
  if (typeof descriptor === "string") return descriptor;
  return descriptor.message ?? descriptor.id ?? "";
}
vi.mock("@lingui/react", () => ({
  Trans: "Trans",
  useLingui: () => ({ _: translate, i18n: { _: translate }, t: translate }),
}));

/**
 * 账户摘要摆设：真 `useAccountSummary` 经 fake perps runtime 读到；`positions` 按 coin 给杠杆，
 * `isFlat` 摆成零仓位（已平空仓）。永续撤单动作走真 `useCancelOrderActions`（未登录会话）。
 */
const accountState: {
  positions: ReadonlyArray<{ coin: string; leverage: number; isFlat: boolean }>;
} = { positions: [] };
function accountSummary(): AccountSummary {
  return new AccountSummary({
    address: asAddress("0x0000000000000000000000000000000000000001"),
    accountValue: "1000",
    totalMarginUsed: "0",
    withdrawable: "1000",
    positions: accountState.positions.map(
      (p) =>
        new Position({
          coin: p.coin,
          signedSize: p.isFlat ? "0" : "1",
          entryPrice: "180",
          leverage: p.leverage,
          marginMode: "cross",
        }),
    ),
  });
}
const sheetMocks = vi.hoisted(() => ({
  present: vi.fn(async () => ({ status: "cancelled" as const })),
  cancel: vi.fn(),
}));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/primitives/button/Button")),
  // 行动作 sheet 归本区（ADR-0233）：只看交出的主体；生命周期归 ui/infra/sheet 的用例。
  useSheetWith: () => ({
    controller: { present: vi.fn(), confirm: vi.fn(), cancel: sheetMocks.cancel },
    subject: null,
    present: sheetMocks.present,
  }),
}));
vi.mock("./AccountOrderCard", () => ({ AccountOrderCardRow: "AccountOrderCardRow" }));
vi.mock("./positions/OrderCard", () => ({ OrderCardRow: "OrderCardRow" }));
vi.mock("./positions/OrderActionSheet", () => ({ OrderActionSheet: "OrderActionSheet" }));

const SOL = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});
const ETH_SPOT = new SpotMarket({
  name: "ETH",
  tokenIdx: 4,
  assetIndex: 1,
  wsCoin: "@1",
  szDecimals: 4,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0xabc",
  isCanonical: false,
  isStrict: true,
});
const OUTCOME = new OutcomeMarket({
  outcomeId: 7003,
  name: "Yes",
  questionName: "Will it ship?",
  quoteToken: "USDC",
  szDecimals: 2,
  minNotional: 1,
});

const perpRow: AccountOpenOrderRow = {
  type: "perps",
  side: "buy",
  marketKey: "perp:SOL",
  marketLabel: "SOL-USD",
  market: SOL,
  order: new Order({
    oid: 1,
    coin: "SOL",
    side: "buy",
    limitPrice: "180",
    size: "2",
    originalSize: "4",
    timestamp: 300,
    reduceOnly: false,
    orderType: "Limit",
    triggerCondition: "N/A",
    triggerPrice: "0",
    tif: "Gtc",
    isPositionTpsl: false,
  }),
};
const spotRow: AccountOpenOrderRow = {
  type: "spot",
  side: "sell",
  marketKey: "spot:@1",
  marketLabel: "ETH/USDC",
  market: ETH_SPOT,
  order: new SpotOpenOrder({
    oid: 2,
    coin: "@1",
    side: "sell",
    limitPx: "2500",
    sz: "1",
    origSz: "1",
    timestamp: 100,
    orderType: "Limit",
  }),
};
const outcomeRow: AccountOpenOrderRow = {
  type: "outcomes",
  side: "buy",
  marketKey: "outcome:7003",
  marketLabel: "Will it ship? · Yes",
  market: OUTCOME,
  outcomeSide: "yes",
  outcomeUnit: "Yes",
  order: new OutcomeOpenOrder({
    oid: 3,
    coin: OUTCOME.yesCoin,
    side: "buy",
    limitPrice: "0.4",
    size: "10",
    originalSize: "10",
    timestamp: 200,
    orderType: "Limit",
  }),
};

const onChange = vi.fn();
const onClearFilters = vi.fn();

function readWith(
  projection: Partial<AccountOpenOrdersProjection>,
  values: Partial<OpenOrdersProjectionRead["values"]> = {},
  flags: { hasActiveFilters?: boolean; hasActiveMarket?: boolean; isLoading?: boolean } = {},
): OpenOrdersProjectionRead {
  const visibleRows = projection.visibleRows ?? [];
  return {
    values: { type: "all", side: "all", market: "all", ordering: null, ...values },
    projection: {
      visibleRows,
      matchingCount: visibleRows.length,
      totalCount: projection.totalCount ?? visibleRows.length,
      isFilteredEmpty: projection.isFilteredEmpty ?? false,
      marketOptions: projection.marketOptions ?? [],
    },
    hasActiveMarket: flags.hasActiveMarket ?? true,
    hasActiveFilters: flags.hasActiveFilters ?? false,
    isLoading: flags.isLoading ?? false,
    onChange,
    onClearFilters,
  };
}

const noop = async () => undefined;
/**
 * 现货 / outcome 撤单动作走真 `useCancelSpotOrderActions` / `useCancelOutcomeOrderActions`：
 * 未登录会话 + 真写意图门 + fake spot / outcome runtime。
 */
const SIGNED_OUT = {
  state: { kind: "SignedOut" },
  masterWallet: null,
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
} as unknown as AccountContextValue;

function withSpot(element: ReactElement): ReactElement {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
          bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime()),
          bindRuntime(
            perpsRuntimeSlot,
            createTestPerpsRuntime({ accountSummary: accountSummary() }),
          ),
        ]}
      >
        <AccountSessionProvider value={SIGNED_OUT}>
          <TradingWriteIntentProvider renderExplainer={() => null}>
            {element}
          </TradingWriteIntentProvider>
        </AccountSessionProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

async function render(read: OpenOrdersProjectionRead) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      withSpot(
        <OpenOrdersSection
          address="0x0000000000000000000000000000000000000001"
          read={read}
          feedback={{
            cancelOrder: vi.fn(async () => true),
            cancelAllOrders: vi.fn(async () => true),
            terminateTwap: vi.fn(async () => true),
            terminateChase: vi.fn(async () => true),
          }}
        />,
      ),
    ),
  );
  // 账户摘要在订阅建立后推到，读侧按帧合并：等过一帧。
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  return renderer;
}

function ofType(container: TestInstance, type: string): ReadonlyArray<TestInstance> {
  return container.queryAll((element) => element.type === type);
}

function query(container: TestInstance, testID: string): TestInstance | undefined {
  return container.queryAll((element) => element.props.testID === testID)[0];
}

/**
 * 屏上的文案：`t` 走替身直接落成字符串；`<Trans>` 被 Lingui macro 编译成带 `message` 的元素
 * （不是字符串叶子），故两处都收。
 */
function texts(container: TestInstance): ReadonlyArray<string> {
  return [
    ...container
      .queryAll((element) => element.type === "Text")
      .flatMap((element) => element.children.filter((child) => typeof child === "string")),
    ...container
      .queryAll((element) => element.type === "Trans")
      .map((element) => String(element.props.message ?? element.props.id ?? "")),
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
  accountState.positions = [];
});

describe("OpenOrdersSection 跨 context 行分派", () => {
  it("多行挂单全部挂载，列表高度交给内容而不是固定一张卡", async () => {
    const rows = [perpRow, spotRow, outcomeRow, { ...perpRow, marketKey: "perp:SOL-2" }];
    const renderer = await render(readWith({ visibleRows: rows }));

    expect(ofType(renderer.container, "OrderCardRow")).toHaveLength(2);
    expect(ofType(renderer.container, "AccountOrderCardRow")).toHaveLength(2);
    await act(async () => renderer.unmount());
  });

  it("三支挂单各由自己 context 的卡与撤单动作渲染", async () => {
    const renderer = await render(readWith({ visibleRows: [perpRow, spotRow, outcomeRow] }));

    // 永续走信息最全的既有卡；现货 / Outcomes 走账户级卡。
    expect(ofType(renderer.container, "OrderCardRow")).toHaveLength(1);
    const accountCards = ofType(renderer.container, "AccountOrderCardRow");
    expect(accountCards.map((card) => card.props.row.type)).toEqual(["spot", "outcomes"]);

    // 撤单动作按行归属折出：现货问现货（真 spot 撤单动作，行有 market ⇒ 不判「市场不可用」）、
    // outcome 问 outcome，且带上 outcomeSide。
    const spotCancel = accountCards[0]?.props.cancelAction as
      { readonly run: unknown; readonly reason?: string } | undefined;
    expect(spotCancel?.run).toBeTypeOf("function");
    expect(spotCancel?.reason).not.toBe("unavailableMarket");
    const outcomeCancel = accountCards[1]?.props.cancelAction as
      { readonly run: unknown; readonly reason?: string } | undefined;
    expect(outcomeCancel?.run).toBeTypeOf("function");
    expect(outcomeCancel?.reason).not.toBe("unavailableMarket");
    await act(async () => renderer.unmount());
  });

  it("被筛掉的挂单一行都不渲染，也不折它的撤单动作", async () => {
    const renderer = await render(
      readWith(
        { visibleRows: [perpRow], totalCount: 3 },
        { type: "perps" },
        { hasActiveFilters: true },
      ),
    );

    expect(ofType(renderer.container, "OrderCardRow")).toHaveLength(1);
    expect(ofType(renderer.container, "AccountOrderCardRow")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("末行不画分隔线，其余行画", async () => {
    const renderer = await render(readWith({ visibleRows: [perpRow, spotRow] }));

    expect(ofType(renderer.container, "OrderCardRow")[0]?.props.last).toBe(false);
    expect(ofType(renderer.container, "AccountOrderCardRow")[0]?.props.last).toBe(true);
    await act(async () => renderer.unmount());
  });
});

describe("OpenOrdersSection 永续卡杠杆 tag", () => {
  it("同 coin 有持仓 → 传持仓杠杆", async () => {
    accountState.positions = [{ coin: "SOL", leverage: 10, isFlat: false }];
    const renderer = await render(readWith({ visibleRows: [perpRow] }));

    expect(ofType(renderer.container, "OrderCardRow")[0]?.props.leverage).toBe(10);
    await act(async () => renderer.unmount());
  });

  it("无持仓或持仓已平空 → 不传杠杆（挂单本身不带这条事实）", async () => {
    const empty = await render(readWith({ visibleRows: [perpRow] }));
    expect(ofType(empty.container, "OrderCardRow")[0]?.props.leverage).toBeUndefined();
    await act(async () => empty.unmount());

    accountState.positions = [{ coin: "SOL", leverage: 10, isFlat: true }];
    const flat = await render(readWith({ visibleRows: [perpRow] }));
    expect(ofType(flat.container, "OrderCardRow")[0]?.props.leverage).toBeUndefined();
    await act(async () => flat.unmount());
  });
});

describe("OpenOrdersSection 两类空态", () => {
  it("账户确实没有挂单 → 基础空态，不出「无匹配」", async () => {
    const renderer = await render(readWith({ visibleRows: [], totalCount: 0 }));

    expect(query(renderer.container, "orders-filtered-empty")).toBeUndefined();
    expect(texts(renderer.container)).toContain("No open orders");
    await act(async () => renderer.unmount());
  });

  it("行还没齐时两句空态都不印（零行不等于账户没有挂单）", async () => {
    const renderer = await render(
      readWith({ visibleRows: [], totalCount: 0 }, {}, { isLoading: true }),
    );

    expect(texts(renderer.container)).not.toContain("No open orders");
    expect(query(renderer.container, "orders-filtered-empty")).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("账户有挂单但组合条件零命中 → 「无匹配」+ 清除条件入口", async () => {
    const renderer = await render(
      readWith(
        { visibleRows: [], totalCount: 3, isFilteredEmpty: true },
        { type: "spot" },
        { hasActiveFilters: true },
      ),
    );

    expect(query(renderer.container, "orders-filtered-empty")).toBeDefined();
    expect(texts(renderer.container)).not.toContain("No open orders");
    expect(texts(renderer.container)).toContain("No open orders match the current filters");
    await act(async () =>
      query(renderer.container, "orders-filtered-empty-clear")?.props.onPress(),
    );
    expect(onClearFilters).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });
});

describe("OpenOrdersSection 行动作 sheet 归本区（SIGLA-1913）", () => {
  it("一只 sheet 服务全部永续行：行交出的主体原样呈现", async () => {
    const renderer = await render(readWith({ visibleRows: [perpRow, spotRow] }));

    expect(ofType(renderer.container, "OrderActionSheet")).toHaveLength(1);
    const [row] = ofType(renderer.container, "OrderCardRow");
    await act(async () => row?.props.onOpenSheet({ kind: "modify", oid: 42 }));

    expect(sheetMocks.present).toHaveBeenCalledWith({ kind: "modify", oid: 42 });
    await act(async () => renderer.unmount());
  });

  it("账户地址一变即收起在场的改单 / 详情 sheet", async () => {
    const read = readWith({ visibleRows: [perpRow] });
    const renderer = await render(read);
    const before = sheetMocks.cancel.mock.calls.length;

    await act(async () =>
      renderer.render(
        withSpot(
          <OpenOrdersSection
            address="0x0000000000000000000000000000000000000002"
            read={read}
            feedback={{
              cancelOrder: vi.fn(async () => true),
              cancelAllOrders: vi.fn(async () => true),
              terminateTwap: vi.fn(async () => true),
              terminateChase: vi.fn(async () => true),
            }}
          />,
        ),
      ),
    );

    expect(sheetMocks.cancel.mock.calls.length).toBeGreaterThan(before);
    await act(async () => renderer.unmount());
  });
});
