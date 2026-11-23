// 活跃 TWAP 卡市场身份的切市场入口（SIGLA-512）：与挂单卡共用同一 market-navigation 控件，
// 选择目标由 `TwapCardRow` 逐行绑本母单 `TwapOrder.coin`（不从展示名 / logo / assetIndex 反推）。
// 母单不在 openOrders 里（生命周期归 twapStates），故导航证据与 OrderCard 分开跑。
import { act, type ComponentProps } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type TwapOrder } from "@sigla/perps";
import { activePerpMarketStore, PerpMarket, selectPerpMarket } from "@sigla/perps/testing";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { activeSpotMarketStore, selectSpotMarket, SpotMarket } from "@sigla/spot/testing";

import { ScreenDemandContext } from "../../../platform/navigation/screenDemandContext";
import { TwapCard, TwapCardRow, type TwapCardMarket } from "./TwapCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 切市场入口走真 `selectPerpMarket`：写进程级 active-market store，订阅它记下每次真切换
// （等值 no-op 归 store，不记）。每例前把 store 摆回基线，免得上一例停的 coin 吞掉本例的切换。
const PERP_BASELINE = "SOL";
const selected: string[] = [];
selectPerpMarket(PERP_BASELINE);
activePerpMarketStore.subscribe(({ coin }) => {
  if (coin !== null && coin !== PERP_BASELINE) selected.push(coin);
});
function resetPerpSelection(): void {
  selectPerpMarket(PERP_BASELINE);
  selected.length = 0;
}
// spot 写入口是真 `selectSpotMarket`：断言落在活跃 spot 市场 store 上（`@sigla/spot/testing` 的把手）。
const SPOT_BASELINE = "HYPE/USDC";
const activeSpotCoin = () => activeSpotMarketStore.getState().coin;

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
/** 展开 ICU 单花括号占位符：Lingui 运行时会做，mock 不做的话 a11y 名断言只能看到 `{market}`。 */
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
  Trans: "Trans",
  useLingui: () => ({ _: translate, i18n: { _: translate }, t: translate }),
}));
vi.mock("../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
}));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/primitives/grid-cell/GridCell")),
  ...(await vi.importActual("../../../ui/primitives/card-button/CardButton")),
  Coin: "Coin",
  Tag: "Tag",
}));

function perpMarket(coin: string, assetIndex: number, szDecimals: number): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex,
    szDecimals,
    maxLeverage: 20,
    onlyIsolated: false,
    isDelisted: false,
  });
}

const byCoin = new Map([
  ["ETH", perpMarket("ETH", 2, 4)],
  ["BTC", perpMarket("BTC", 1, 5)],
]);

/** 本文件所有既有用例的默认 market 构造：按 coin 查 perp 表，查不到即未解析（SIGLA-1222 判别联合）。 */
function perpCardMarket(coin: string): TwapCardMarket {
  return { kind: "perp", market: byCoin.get(coin) };
}

function spotMarket(name: string, assetIndex: number, wsCoin: string): SpotMarket {
  return new SpotMarket({
    name,
    tokenIdx: assetIndex,
    assetIndex,
    wsCoin,
    szDecimals: 2,
    quote: "USDC",
    quoteTokenIdx: 0,
    tokenId: `0x${name.toLowerCase()}`,
    isCanonical: true,
    isStrict: true,
  });
}

const START_TIME = 1_770_000_000_000;

/** 活跃 TWAP 母单替身（`TwapOrder` 在 perps `.` 门只导出类型，故按结构造）。 */
function twap(coin: string, twapId: number | undefined): TwapOrder {
  return {
    coin,
    side: "buy",
    size: new BigNumber("1"),
    executedSize: new BigNumber("0.5"),
    executedNotional: new BigNumber("1500"),
    totalMinutes: 30,
    randomize: false,
    reduceOnly: false,
    startTime: START_TIME,
    status: "activated",
    isBuy: true,
    hasExecution: true,
    averagePrice: new BigNumber("3000"),
    statusLabel: "Activated",
    isWaitingForTrigger: false,
    ...(twapId === undefined ? {} : { twapId }),
  } satisfies TwapOrder;
}

/** 终止工厂替身：本文件只证导航，终止动作一律不折（按钮置灰，热区互不干扰）。 */
function terminateActionFor() {
  return undefined;
}

const FOCUSED: MarketDataDemand = { display: true, data: true };

function renderRows(twaps: TwapOrder[], demand: MarketDataDemand = FOCUSED) {
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  act(() => renderer.render(rows(twaps, demand)));
  return renderer;
}

function rows(twaps: TwapOrder[], demand: MarketDataDemand) {
  return (
    <ScreenDemandContext value={demand}>
      {twaps.map((tw, i) => (
        <TwapCardRow
          key={tw.twapId ?? `${tw.coin}-${tw.startTime}`}
          twap={tw}
          market={perpCardMarket(tw.coin)}
          last={i === twaps.length - 1}
          terminateActionFor={
            terminateActionFor as unknown as ComponentProps<
              typeof TwapCardRow
            >["terminateActionFor"]
          }
          feedback={
            {
              cancelOrder: vi.fn(),
              terminateTwap: vi.fn(),
            } as unknown as ComponentProps<typeof TwapCardRow>["feedback"]
          }
        />
      ))}
    </ScreenDemandContext>
  );
}

/** 入口 testID 与面板的行 key 同口径：有 twapId 用它，缺了退 `<coin>-<startTime>`。 */
function marketEntry(container: TestInstance, rowKey: number | string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === `twap-market-${rowKey}`);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing market entry: ${rowKey}`);
  return match;
}

describe("TwapCardRow 市场身份切市场入口（SIGLA-512）", () => {
  afterEach(() => {
    resetPerpSelection();
    selectSpotMarket(SPOT_BASELINE);
  });

  it("press 把本母单 canonical coin 交给 selectMarket", () => {
    const renderer = renderRows([twap("ETH", 7)]);

    act(() => marketEntry(renderer.container, 7).props.onPress());

    expect(selected).toEqual(["ETH"]);
    act(() => renderer.unmount());
  });

  it("多行：连点两个不同市场的母单入口依次交出各自 coin，不闭包错绑到最后一行", () => {
    const renderer = renderRows([twap("ETH", 7), twap("BTC", 8)]);

    act(() => marketEntry(renderer.container, 7).props.onPress());
    act(() => marketEntry(renderer.container, 8).props.onPress());

    expect(selected).toEqual(["ETH", "BTC"]);
    act(() => renderer.unmount());
  });

  it("点当前同币也走同一入口：卡片不加同币分支，等值 no-op 归 store（第二下不再切）", () => {
    const renderer = renderRows([twap("BTC", 9)]);

    act(() => marketEntry(renderer.container, 9).props.onPress());
    act(() => marketEntry(renderer.container, 9).props.onPress());

    expect(selected).toEqual(["BTC"]);
    expect(activePerpMarketStore.getState().coin).toBe("BTC");
    act(() => renderer.unmount());
  });

  it("入口有 button role + `Switch to <displayName>` a11y 名 + canonical 可见名", () => {
    const renderer = renderRows([twap("ETH", 10)]);

    const entry = marketEntry(renderer.container, 10);
    expect(entry.props.accessibilityRole).toBe("button");
    expect(entry.props.accessibilityLabel).toBe("Switch to ETH-USDC");
    const label = entry.queryAll((element) => element.type === "Text")[0];
    expect(label?.props.children).toBe("ETH-USDC");
    act(() => renderer.unmount());
  });

  it("market 未解析：不发布可点击入口，未知 coin 不进 canonical selection", () => {
    const renderer = renderRows([twap("WIF", 11)]);

    const entry = marketEntry(renderer.container, 11);
    expect(entry.type).toBe("Text");
    expect(entry.props.accessibilityRole).toBeUndefined();
    expect(entry.props.onPress).toBeUndefined();
    expect(entry.props.children).toBe("WIF-USD");
    expect(selected).toEqual([]);
    act(() => renderer.unmount());
  });

  it("缺 twapId 的母单（终止不了）仍可切市场：导航不吃 Terminate 的可用性", () => {
    const renderer = renderRows([twap("ETH", undefined)]);

    act(() => marketEntry(renderer.container, `ETH-${START_TIME}`).props.onPress());

    expect(selected).toEqual(["ETH"]);
    act(() => renderer.unmount());
  });

  it("两条都缺 twapId 的母单：入口 testID 不塌成同一个，各点各的市场", () => {
    // 塌成同一个（如统一写死 `unknown`）时 Maestro 的 `tapOn: id:` 会点到先渲染的那行 = 切错市场。
    const renderer = renderRows([twap("ETH", undefined), twap("BTC", undefined)]);

    act(() => marketEntry(renderer.container, `BTC-${START_TIME}`).props.onPress());
    act(() => marketEntry(renderer.container, `ETH-${START_TIME}`).props.onPress());

    expect(selected).toEqual(["BTC", "ETH"]);
    act(() => renderer.unmount());
  });

  it("导航热区不吞行内 Terminate：终止按钮不在入口子树内", () => {
    const renderer = renderRows([twap("ETH", 12)]);

    const entry = marketEntry(renderer.container, 12);
    expect(entry.queryAll((element) => element.props.testID === "twap-terminate-12")).toHaveLength(
      0,
    );
    act(() => renderer.unmount());
  });
});

/** spot 母单替身：coin 用 HL `@NNN` 语法，与 perp 的裸 symbol 区分（SIGLA-1222）。 */
function spotTwap(coin: string, twapId: number): TwapOrder {
  return {
    coin,
    side: "buy",
    size: new BigNumber("1200"),
    executedSize: new BigNumber("600"),
    executedNotional: new BigNumber("300"),
    totalMinutes: 30,
    randomize: false,
    reduceOnly: false,
    startTime: START_TIME,
    status: "activated",
    isBuy: true,
    hasExecution: true,
    averagePrice: new BigNumber("0.5"),
    statusLabel: "Activated",
    isWaitingForTrigger: false,
    twapId,
  } satisfies TwapOrder;
}

function renderSpotRow(market: TwapCardMarket, twapId = 30) {
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  act(() =>
    renderer.render(
      <ScreenDemandContext value={FOCUSED}>
        <TwapCardRow
          twap={spotTwap("@107", twapId)}
          market={market}
          last
          terminateActionFor={
            terminateActionFor as unknown as ComponentProps<
              typeof TwapCardRow
            >["terminateActionFor"]
          }
          feedback={
            {
              cancelOrder: vi.fn(),
              terminateTwap: vi.fn(),
            } as unknown as ComponentProps<typeof TwapCardRow>["feedback"]
          }
        />
      </ScreenDemandContext>,
    ),
  );
  return renderer;
}

/** 卡内是否出现某段文本（Running Time 格的 `hh:mm:ss / runtime`）。 */
function hasText(container: TestInstance, needle: string): boolean {
  return container
    .queryAll((element) => element.type === "Text")
    .some((element) => {
      const children: unknown = element.props.children;
      return typeof children === "string" && children.includes(needle);
    });
}

/** 某段文本**逐字**命中的次数（区分「数值已填」vs「仍是兜底 —」，不能用 includes，会被别的格撞到）。 */
function countExactText(container: TestInstance, needle: string): number {
  return container
    .queryAll((element) => element.type === "Text")
    .filter((element) => element.props.children === needle).length;
}

describe("TwapCard spot 母单展示（SIGLA-1222：mobile 活跃 spot TWAP 卡曾只认永续）", () => {
  beforeEach(() => {
    selectSpotMarket(SPOT_BASELINE);
  });

  afterEach(() => {
    resetPerpSelection();
    selectSpotMarket(SPOT_BASELINE);
  });

  it("已解析 spot 市场：标题印 displayName、可点切到 selectSpotMarket（不碰 perps selectMarket）、数量单位走 base 显示名、均价不再印 —", () => {
    const purr = spotMarket("PURR", 107, "@107");
    const renderer = renderSpotRow({ kind: "spot", market: purr });

    const entry = marketEntry(renderer.container, 30);
    expect(entry.props.accessibilityRole).toBe("button");
    const label = entry.queryAll((element) => element.type === "Text")[0];
    expect(label?.props.children).toBe(purr.displayName);

    act(() => entry.props.onPress());
    expect(activeSpotCoin()).toBe("@107");
    expect(selected).toEqual([]);

    expect(hasText(renderer.container, purr.baseDisplayName)).toBe(true);
    // 只剩 Trigger Price / Max-Min Price 两格恒 —（spot 读模型不发布），Executed/Total 与 Average Price 已不是 —。
    expect(countExactText(renderer.container, "—")).toBe(2);
    act(() => renderer.unmount());
  });

  it("spot 市场未解析：标题回退裸 coin（不带永续的 -USD 后缀）、不可点、数值全退回 —", () => {
    const renderer = renderSpotRow({ kind: "spot", market: undefined });

    const entry = marketEntry(renderer.container, 30);
    expect(entry.type).toBe("Text");
    expect(entry.props.accessibilityRole).toBeUndefined();
    expect(entry.props.onPress).toBeUndefined();
    expect(entry.props.children).toBe("@107");
    expect(activeSpotCoin()).toBe(SPOT_BASELINE);
    // Executed/Total、Average Price 退回 —，叠上恒 — 的 Trigger/Max-Min 两格，共四格。
    expect(countExactText(renderer.container, "—")).toBe(4);
    act(() => renderer.unmount());
  });
});

describe("TwapCard 运行时长时钟受屏级展示需求门控", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("展示需求为假：不注册 interval", () => {
    vi.useFakeTimers({ now: START_TIME + 60_000 });
    const renderer = renderRows([twap("ETH", 21)], { display: false, data: true });

    expect(vi.getTimerCount()).toBe(0);
    act(() => renderer.unmount());
  });

  it("多张卡共用一个秒级时钟，逐秒推进运行时长", () => {
    vi.useFakeTimers({ now: START_TIME + 60_000 });
    const renderer = renderRows([twap("ETH", 22), twap("BTC", 23)]);

    expect(vi.getTimerCount()).toBe(1);
    expect(hasText(renderer.container, "00:01:00")).toBe(true);
    act(() => vi.advanceTimersByTime(1000));
    expect(hasText(renderer.container, "00:01:01")).toBe(true);

    act(() => renderer.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });

  it("恢复展示：立刻按当前时间补一次，不等下一个 tick", () => {
    vi.useFakeTimers({ now: START_TIME + 60_000 });
    const tw = [twap("ETH", 24)];
    const renderer = renderRows(tw, { display: false, data: true });

    vi.setSystemTime(START_TIME + 300_000);
    act(() => renderer.render(rows(tw, FOCUSED)));

    expect(hasText(renderer.container, "00:05:00")).toBe(true);
    act(() => renderer.unmount());
  });
});

describe("TwapCard 未触发母单（SIGLA-1142）", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 带 trigger 的未触发母单：HL `twapStates` 项 trigger 非 null ⇒ `isWaitingForTrigger`。 */
  function waitingTwap(twapId: number): TwapOrder {
    return Object.assign(twap("ETH", twapId), {
      isWaitingForTrigger: true,
      triggerPrice: new BigNumber("128.07"),
      stopPrice: new BigNumber("130"),
    });
  }

  it("未触发：Running Time 印 Untriggered 不读秒，进度条停 0，Trigger / Max·Min 印实际值", () => {
    vi.useFakeTimers({ now: START_TIME + 60_000 });
    const renderer = renderRows([waitingTwap(41)]);

    expect(hasText(renderer.container, "Untriggered")).toBe(true);
    expect(hasText(renderer.container, "00:01:00")).toBe(false);
    act(() => vi.advanceTimersByTime(10_000));
    expect(hasText(renderer.container, "Untriggered")).toBe(true);
    expect(hasText(renderer.container, "00:01:10")).toBe(false);
    const bar = renderer.container.queryAll(
      (element) => (element.props.style as { width?: string } | undefined)?.width === "0%",
    );
    expect(bar.length).toBeGreaterThan(0);
    expect(countExactText(renderer.container, "128.07")).toBe(1);
    expect(countExactText(renderer.container, "130.00")).toBe(1);
    act(() => renderer.unmount());
  });

  it("不带 trigger 的母单：照常读秒，Trigger / Max·Min 印 —", () => {
    vi.useFakeTimers({ now: START_TIME + 60_000 });
    const renderer = renderRows([twap("ETH", 42)]);

    expect(hasText(renderer.container, "00:01:00")).toBe(true);
    expect(hasText(renderer.container, "Untriggered")).toBe(false);
    act(() => vi.advanceTimersByTime(1000));
    expect(hasText(renderer.container, "00:01:01")).toBe(true);
    expect(countExactText(renderer.container, "—")).toBe(2);
    act(() => renderer.unmount());
  });
});

// 只读形态（SIGLA-989：vault 详情看的是别人的 TWAP）。
describe("TwapCard 只读形态", () => {
  it("不给 onTerminate / onSelectMarket：无 Terminate 按钮、无任何可点热区", () => {
    const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
    act(() => {
      renderer.render(<TwapCard twap={twap("ETH", 7)} market={perpCardMarket("ETH")} last />);
    });

    expect(
      renderer.container.queryAll((element) => element.props.testID === "twap-terminate-7"),
    ).toHaveLength(0);
    expect(renderer.container.queryAll((element) => element.type === "Pressable")).toHaveLength(0);
    act(() => renderer.unmount());
  });
});
