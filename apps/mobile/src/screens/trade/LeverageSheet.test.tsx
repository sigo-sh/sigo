// SIGLA-499：sheet 数据装配的三态与快照边界——市场加载中 / 市场不可用 / 有市场时把权威 tier 投影
// 交给 View；换目标币或切账户时容器整体重挂，本地 pending 杠杆与 tier 金额一起重置。
// SIGLA-498：写终态由内核给，本层只渲染——受理即关 sheet，明确拒绝才印红字，未确认印中性提示
// 且 CTA 由成品动作挡住。
// SIGLA-510：目标市场只认 `coin` prop——active market store 一次都不读，active market 变化也
// 改不动已挂载编辑器绑定的 coin；且 `(user, coin)` 权威帧没到之前不挂编辑器（非活动市场入口
// 是第一个 retain 该订阅的人，占位期提交必被内核判 rejected、印出谎报的失败）。
//
// 读写全走真 hook：市场 / tier 由 fake perps runtime 的 multiverse 摆设给出，`(user, coin)` 权威帧经
// `activeAssetData` 推到，`updateLeverage` 由测试 signer 的 exchange 替身作答，回执由内核分类。
import { act, useEffect, type ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider, type TradingGateKind } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { selectPerpMarket } from "@sigla/perps/shell";
import {
  createTestPerpsRuntime,
  PerpMarket,
  type TestPerpsFrame,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, L1ActionError, type Address } from "@sigla/shared-kernel";

import { LeverageSheet } from "./LeverageSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const AVAX = new PerpMarket({
  coin: "AVAX",
  assetIndex: 2,
  szDecimals: 2,
  maxLeverage: 10,
  onlyIsolated: false,
  isDelisted: false,
  marginTiers: [
    { lowerBound: new BigNumber(0), maxLeverage: 10 },
    { lowerBound: new BigNumber(10000), maxLeverage: 5 },
  ],
});

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
  marginTiers: [
    { lowerBound: new BigNumber(0), maxLeverage: 25 },
    { lowerBound: new BigNumber(20000), maxLeverage: 10 },
    { lowerBound: new BigNumber(50000), maxLeverage: 5 },
  ],
});

const { dismissSheetMock } = vi.hoisted(() => ({ dismissSheetMock: vi.fn() }));

const mocks = vi.hoisted(() => ({
  address: "0x0000000000000000000000000000000000000001" as string | undefined,
  // 回执呈现是本测另一接缝：sheet 只把回执原样交 presenter（sheet 面）、按处置关 / 留面。
  notice: null as unknown,
  present: vi.fn(),
  presentBlocked: vi.fn(),
  clear: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Text: "Text",
  View: "View",
}));
// Skeleton 读系统减弱动效（SIGLA-695），真 reanimated 在 jsdom 下 import 即炸 → 走替身 kit。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    i18n: {
      _: (descriptor: string | { id: string; message?: string }) =>
        typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
    },
  }),
  Trans: ({
    id,
    message,
    values,
  }: {
    id: string;
    message?: string;
    values?: Record<string, unknown>;
  }) =>
    (message ?? id).replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? `{${key}}`)),
}));
vi.mock("./useWriteReceiptPresenter", () => ({
  useWriteReceiptPresenter: () => ({
    notice: mocks.notice,
    clear: mocks.clear,
    present: mocks.present,
    presentBlocked: mocks.presentBlocked,
  }),
}));
vi.mock("./WriteResultRow", () => ({ WriteResultRow: () => null }));
vi.mock("../../platform/auth/readIdentityContext", () => ({
  useReadIdentity: () =>
    mocks.address === undefined
      ? { status: "anonymous" }
      : { status: "authenticated", address: mocks.address },
}));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../ui/patterns/loading-panel/LoadingPanel")),
  ...(await vi.importActual("../../ui/primitives/skeleton/Skeleton")),
  SheetHeader: "SheetHeader",
}));
vi.mock("./leverage/LeverageSheetView", () => ({
  LeverageSheetView: (props: Record<string, unknown>) => {
    viewProps.push(props);
    return null;
  },
}));

const viewProps: Record<string, unknown>[] = [];

function collectText(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map(collectText).join(" ");
}

/**
 * 脉冲中的骨架色块（`Skeleton` 原语的产物）——加载态的唯一提示，取代旧的 spinner overlay。
 * 身份是「带 Reanimated CSS 动画」（ADR-0150），不认类名。
 */
function pulsingBlocks(container: TestInstance): TestInstance[] {
  return container.queryAll((element) =>
    Boolean((element.props.style as { animationName?: unknown } | undefined)?.animationName),
  );
}

function lastViewProps(): {
  market: PerpMarket;
  leverage: number;
  maxPositionNotional: BigNumber | null;
} {
  const props = viewProps.at(-1);
  expect(props).toBeDefined();
  return props as never;
}

/**
 * 未确认写按 `(user, coin)` 记在模块级 store（SIGLA-498）：每个用例换一个账户地址，互不串扰。
 */
let accountSeq = 0;
function nextAddress(): Address {
  accountSeq += 1;
  return asAddress(`0x${(0x1000 + accountSeq).toString(16).padStart(40, "0")}`);
}

/** `activeAssetData` 权威帧：`(user, coin)` 的杠杆（cross）。 */
function capacityFrame(user: string, coin: string, leverage: number): TestPerpsFrame {
  return {
    method: "activeAssetData",
    params: { user, coin },
    data: {
      user,
      coin,
      leverage: { type: "cross", value: leverage },
      availableToTrade: ["1000", "1000"],
      maxTradeSzs: ["1", "1"],
      markPx: "100",
    },
  };
}

interface HarnessOptions {
  readonly markets?: ReadonlyArray<PerpMarket>;
  /** 市场元数据一直取不回来（`useAllPerpMarkets().isLoading`）。 */
  readonly marketsPending?: boolean;
  /** 已推到的权威帧：`[user, coin, leverage]`；没列的 `(user, coin)` 一直停在只读占位。 */
  readonly authoritative?: ReadonlyArray<readonly [string, string, number]>;
  readonly updateLeverage?: () => Promise<unknown>;
  readonly gateKind?: TradingGateKind;
}

let runtime: TestPerpsRuntime;
let updateLeverage: ReturnType<typeof vi.fn>;
/** 交易页当前停在哪个 perp market；用例改它再重渲，模拟「下单面停在 / 切到别的市场」。 */
let activeCoin: string | undefined;

/** 经真 active market 写口把交易页切到 `coin`（真 store）。 */
function ActiveMarket({ coin }: { readonly coin: string | undefined }) {
  useEffect(() => {
    if (coin !== undefined) selectPerpMarket(coin);
  }, [coin]);
  return null;
}

function harness(options: HarnessOptions = {}): (node: ReactElement) => ReactElement {
  updateLeverage = vi.fn(
    options.updateLeverage ??
      (() => Promise.resolve({ status: "ok", response: { type: "default" } })),
  );
  runtime = createTestPerpsRuntime({
    ...(options.marketsPending
      ? { info: { allPerpMetas: () => new Promise(() => undefined) } }
      : { markets: options.markets ?? [AVAX, ETH] }),
    frames: (options.authoritative ?? []).map(([user, coin, leverage]) =>
      capacityFrame(user, coin, leverage),
    ),
  });
  const gateKind = options.gateKind ?? "Ready";
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function wrap(node) {
    const account = mocks.address === undefined ? null : asAddress(mocks.address);
    const signer = createTestTradingSigner({
      ...(account === null ? {} : { accountAddress: account }),
      exchange: { updateLeverage },
    });
    return (
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, runtime)]}>
          <TestAccountProvider account={account} signer={signer}>
            <TradingWriteIntentAdapterProvider
              gateKind={gateKind}
              guard={() => gateKind === "Ready"}
              requestEnableTrading={() => undefined}
              connect={() => undefined}
            >
              <ActiveMarket coin={activeCoin} />
              {node}
            </TradingWriteIntentAdapterProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>
    );
  };
}

/** 订阅在微任务里建立、帧随后推到（含 rAF 合帧）；真时钟下等一拍宏任务再读。 */
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

/**
 * 首个挂编辑器的用例要冷加载 fake runtime 的取数链，固定等一拍在 CI 负载下不够（nightly 实测红）；
 * 预期会挂 View 时按条件等它挂上（上限 2s），预期不挂的用例传 `expectView: false` 只等一拍。
 */
async function renderSheet(
  wrap: (node: ReactElement) => ReactElement,
  coin: string,
  renderer = createRoot({ textComponentTypes: ["Text"] }),
  { expectView = true }: { expectView?: boolean } = {},
) {
  const mountedBefore = viewProps.length;
  await act(async () =>
    renderer.render(wrap(<LeverageSheet coin={coin} onClose={dismissSheetMock} />)),
  );
  await flush();
  for (let tick = 0; expectView && viewProps.length === mountedBefore && tick < 100; tick += 1) {
    await flush();
  }
  return renderer;
}

function resetMocks() {
  viewProps.length = 0;
  mocks.address = nextAddress();
  mocks.notice = null;
  mocks.present.mockReset();
  mocks.presentBlocked.mockReset();
  mocks.clear.mockReset();
  dismissSheetMock.mockReset();
  activeCoin = undefined;
}

describe("LeverageSheet", () => {
  beforeEach(resetMocks);

  it("市场还在加载时只出脉冲骨架，不渲染任何 tier 文案或数值", async () => {
    const renderer = await renderSheet(harness({ marketsPending: true }), "AVAX", undefined, {
      expectView: false,
    });

    // 加载态不再叠 spinner（SIGLA-643）：脉冲的骨架自己就说明「在加载」。
    expect(renderer.container.queryAll((e) => e.type === "ActivityIndicator")).toHaveLength(0);
    expect(pulsingBlocks(renderer.container).length).toBeGreaterThan(0);
    expect(viewProps).toHaveLength(0);
    // 骨架只占高度：标题恒在（高度不随数据到达变，否则 dynamic sizing 会二次 snap），
    // 但一个数字都不准漏——预置的杠杆值会被当成用户的选择（SIGLA-510）。
    expect(renderer.container.queryAll((e) => e.type === "SheetHeader")).toHaveLength(1);
    expect(collectText(renderer.container)).not.toMatch(/\d/);
    await act(async () => renderer.unmount());
  });

  it("取数落地却没有该 coin 的市场时出不可用文案，而不是无限 spinner", async () => {
    const renderer = await renderSheet(harness(), "GHOST", undefined, { expectView: false });

    expect(renderer.container.queryAll((e) => e.type === "ActivityIndicator")).toHaveLength(0);
    // 不可用 ≠ 在加载：占位块必须静止，脉冲会暗示「马上就有内容」。
    expect(pulsingBlocks(renderer.container)).toHaveLength(0);
    expect(collectText(renderer.container)).toContain(
      "Market data is unavailable, so leverage can't be adjusted.",
    );
    expect(viewProps).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("有市场时把该市场的权威 tier 投影交给 View", async () => {
    const user = mocks.address as string;
    const renderer = await renderSheet(harness({ authoritative: [[user, "AVAX", 10]] }), "AVAX");

    const props = lastViewProps();
    expect(props.market.coin).toBe("AVAX");
    expect(props.leverage).toBe(10);
    expect(props.maxPositionNotional?.toFixed()).toBe("10000");
    await act(async () => renderer.unmount());
  });

  it("换目标币后杠杆与 tier 金额一起换到新币，不出现新币配旧杠杆", async () => {
    const user = mocks.address as string;
    const wrap = harness({
      authoritative: [
        [user, "ETH", 25],
        [user, "AVAX", 10],
      ],
    });
    const renderer = await renderSheet(wrap, "ETH");
    expect(lastViewProps().maxPositionNotional?.toFixed()).toBe("20000");

    await renderSheet(wrap, "AVAX", renderer);

    const props = lastViewProps();
    expect(props.market.coin).toBe("AVAX");
    expect(props.leverage).toBe(10);
    expect(props.maxPositionNotional?.toFixed()).toBe("10000");
    await act(async () => renderer.unmount());
  });

  it("切账户后 pending 杠杆按新账户权威态重置", async () => {
    const owner = mocks.address as string;
    const other = nextAddress();
    const wrap = harness({
      authoritative: [
        [owner, "ETH", 25],
        [other, "ETH", 10],
      ],
    });
    const renderer = await renderSheet(wrap, "ETH");
    expect(lastViewProps().leverage).toBe(25);

    mocks.address = other;
    await renderSheet(wrap, "ETH", renderer);

    const props = lastViewProps();
    expect(props.leverage).toBe(10);
    expect(props.maxPositionNotional?.toFixed()).toBe("50000");
    await act(async () => renderer.unmount());
  });

  // ADR-0311：回执 → presenter（sheet 面）→ 处置；分类在内核，文案映射另测。
  async function confirm(options: Omit<HarnessOptions, "authoritative"> = {}) {
    const user = mocks.address as string;
    const renderer = await renderSheet(
      harness({ ...options, authoritative: [[user, "AVAX", 10]] }),
      "AVAX",
    );
    // 选一个与权威值不同的杠杆才可提交（值没变 = unchanged）。
    await act(async () =>
      (lastViewProps() as unknown as { onChange: (v: number) => void }).onChange(5),
    );
    await act(async () => {
      (lastViewProps() as unknown as { onConfirm: () => void }).onConfirm();
    });
    await flush();
    return renderer;
  }

  it.each([
    {
      name: "受理 ⇒ 关 sheet",
      reply: () => Promise.resolve({ status: "ok", response: { type: "default" } }),
      status: "accepted",
      code: "tradingMode.leverageUpdated",
      disposition: "close",
    },
    {
      name: "HL 拒 ⇒ 留面可重试",
      reply: () => Promise.reject(new L1ActionError("rejected", "Invalid leverage")),
      status: "rejected",
      code: "tradingMode.rejected",
      disposition: "retry",
    },
    {
      name: "结果不明 ⇒ 留面",
      reply: () => Promise.reject(new Error("socket hang up")),
      status: "unknown",
      code: "tradingMode.unconfirmed",
      disposition: "verify",
    },
  ] as const)("$name", async ({ reply, status, code, disposition }) => {
    mocks.present.mockReturnValue(disposition);
    const renderer = await confirm({ updateLeverage: reply });

    expect(updateLeverage).toHaveBeenCalledWith(
      expect.objectContaining({ asset: 0, isCross: true, leverage: 5 }),
    );
    expect(mocks.clear).toHaveBeenCalled();
    expect(mocks.present).toHaveBeenCalledWith(
      expect.objectContaining({ status, code }),
      expect.any(String),
    );
    if (disposition === "close") expect(dismissSheetMock).toHaveBeenCalledTimes(1);
    else expect(dismissSheetMock).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("门挡下 ⇒ presentBlocked，不呈现回执、不关 sheet", async () => {
    const renderer = await confirm({ gateKind: "NeedsEnableTrading" });

    expect(mocks.presentBlocked).toHaveBeenCalledWith({ kind: "gate", gate: "NeedsEnableTrading" });
    expect(mocks.present).not.toHaveBeenCalled();
    expect(updateLeverage).not.toHaveBeenCalled();
    expect(dismissSheetMock).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("未确认的写尚未收敛（无本次结果行）⇒ 中性提示，Confirm 由成品动作禁用", async () => {
    // 先发一次结果不明的写：(user, coin) 记为未确认，权威帧仍是 10× ⇒ 尚未收敛。
    mocks.present.mockReturnValue("verify");
    const renderer = await confirm({
      updateLeverage: () => Promise.reject(new Error("socket hang up")),
    });

    expect(collectText(renderer.container)).toContain("We couldn't confirm this update.");
    expect(lastViewProps()).toMatchObject({ disabled: true });
    await act(async () => renderer.unmount());
  });
});

describe("LeverageSheet 目标市场绑定（SIGLA-510）", () => {
  beforeEach(resetMocks);

  it("目标市场只认 coin prop，与 active market 无关", async () => {
    // active market 停在 AVAX（下单面停在 AVAX），编辑器开的是 ETH 持仓。
    const user = mocks.address as string;
    const wrap = harness({ authoritative: [[user, "ETH", 25]] });
    activeCoin = "AVAX";
    const renderer = await renderSheet(wrap, "ETH");

    expect(lastViewProps().market.coin).toBe("ETH");
    expect(lastViewProps().leverage).toBe(25);
    await act(async () => renderer.unmount());
  });

  it("已挂载的编辑器不因 active market 变化改绑到另一个 coin", async () => {
    const user = mocks.address as string;
    const wrap = harness({ authoritative: [[user, "ETH", 25]] });
    activeCoin = "AVAX";
    const renderer = await renderSheet(wrap, "ETH");
    expect(lastViewProps().market.coin).toBe("ETH");

    // 交易页切到别的市场：sheet 已经挂着，绑定的 coin 不许跟着走。
    activeCoin = "BTC";
    await renderSheet(wrap, "ETH", renderer);

    const props = lastViewProps();
    expect(props.market.coin).toBe("ETH");
    // 标题属于一个 coin、tier 金额属于另一个 coin 的混合帧不得出现。
    expect(props.maxPositionNotional?.toFixed()).toBe("20000");
    await act(async () => renderer.unmount());
  });

  it("目标 coin 在 multiverse 里就能开，与主 DEX 列表 / 当前市场无关", async () => {
    // markets 只给 ETH（AVAX 不在场）——照样按 prop 解析得到 ETH。
    const user = mocks.address as string;
    const renderer = await renderSheet(
      harness({ markets: [ETH], authoritative: [[user, "ETH", 25]] }),
      "ETH",
    );

    expect(lastViewProps().market.coin).toBe("ETH");
    await act(async () => renderer.unmount());
  });
});

describe("LeverageSheet 权威帧就绪闸（SIGLA-510）", () => {
  beforeEach(resetMocks);

  it("权威帧没到时只出脉冲骨架，不挂可提交的编辑器", async () => {
    // 占位期提交注定被内核判 rejected（补不齐未编辑维度），CTA 一秒都不该可点。
    const renderer = await renderSheet(harness({ authoritative: [] }), "ETH", undefined, {
      expectView: false,
    });

    expect(renderer.container.queryAll((e) => e.type === "ActivityIndicator")).toHaveLength(0);
    expect(pulsingBlocks(renderer.container).length).toBeGreaterThan(0);
    expect(viewProps).toHaveLength(0);
    // 占位杠杆绝不能漏进骨架：那正是这道闸要挡的「用户从没选过的数」。
    expect(renderer.container.queryAll((e) => e.type === "SheetHeader")).toHaveLength(1);
    expect(collectText(renderer.container)).not.toMatch(/\d/);
    await act(async () => renderer.unmount());
  });

  it("权威帧落地后 pending 种在权威值上，而不是占位值", async () => {
    // 权威说 25×——编辑器只准从 25× 起步；帧到之前一直是骨架。
    const user = mocks.address as string;
    const wrap = harness();
    const renderer = await renderSheet(wrap, "ETH", undefined, { expectView: false });
    expect(viewProps).toHaveLength(0);

    await act(async () => {
      runtime.sdk.push(
        "activeAssetData",
        { user, coin: "ETH" },
        capacityFrame(user, "ETH", 25).data,
      );
    });
    await flush();

    const props = lastViewProps();
    expect(props.market.coin).toBe("ETH");
    expect(props.leverage).toBe(25);
    await act(async () => renderer.unmount());
  });
});
