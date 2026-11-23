// 现货 / Outcomes 挂单卡（SIGLA-513）。判据：
//   ① 每格取的是该支自己的实体字段 + 该支自己的市场 formatter，壳内零金融算术；
//   ② 数量走不抛错的展示 formatter——dust 档不许崩整屏；
//   ③ testID 带 context 前缀：三个来源的 oid 空间会撞，裸 `order-*-<oid>` 归永续卡。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { TradingWriteAction } from "@sigla/account";
import { OutcomeMarket, OutcomeOpenOrder } from "@sigla/outcome/testing";
import type { AccountOpenOrderRow } from "@sigla/portfolio";
import { SpotMarket, SpotOpenOrder } from "@sigla/spot/testing";
import { encodeChaseCloid } from "@sigla/trading-kernel";

import { AccountOrderCardRow } from "./AccountOrderCard";

/** 本卡只收非永续两支（永续走 OrderCardRow）。 */
type NonPerpsRow = Extract<AccountOpenOrderRow, { type: "spot" | "outcomes" }>;

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
function translate(descriptor: { message?: string; id?: string } | string): string {
  if (typeof descriptor === "string") return descriptor;
  return descriptor.message ?? descriptor.id ?? "";
}
vi.mock("@lingui/react", () => ({
  Trans: "Trans",
  useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" }, t: translate }),
}));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/primitives/grid-cell/GridCell")),
  ...(await vi.importActual("../../ui/primitives/card-button/CardButton")),
  Tag: "Tag",
}));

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

function spotRow(size: string): NonPerpsRow {
  return {
    type: "spot",
    side: "sell",
    marketKey: "spot:@1",
    marketLabel: "ETH/USDC",
    market: ETH_SPOT,
    order: new SpotOpenOrder({
      oid: 7,
      coin: "@1",
      side: "sell",
      limitPx: "2500",
      sz: size,
      origSz: "12500",
      timestamp: 1_770_000_000_000,
      orderType: "Limit",
    }),
  };
}

function outcomeRow(size: string): NonPerpsRow {
  return {
    type: "outcomes",
    side: "buy",
    marketKey: "outcome:7003",
    marketLabel: "Will it ship? · Yes",
    market: OUTCOME,
    outcomeSide: "yes",
    outcomeUnit: "Yes",
    order: new OutcomeOpenOrder({
      oid: 7,
      coin: OUTCOME.yesCoin,
      side: "buy",
      limitPrice: "0.4",
      size,
      originalSize: "10",
      timestamp: 1_770_000_000_000,
      orderType: "Limit",
    }),
  };
}

const cancelAction: TradingWriteAction<void, string> = {
  disabled: false,
  isPending: false,
  run: vi.fn(async () => ({ ran: true, result: undefined }) as const),
};
const feedback = {
  cancelOrder: vi.fn(async () => true),
  cancelAllOrders: vi.fn(async () => true),
  terminateTwap: vi.fn(async () => true),
  terminateChase: vi.fn(async () => true),
};

async function render(row: NonPerpsRow) {
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  await act(async () =>
    renderer.render(
      <AccountOrderCardRow row={row} last cancelAction={cancelAction} feedback={feedback} />,
    ),
  );
  return renderer;
}

function value(container: TestInstance, testID: string): string {
  const node = container.queryAll((element) => element.props.testID === testID)[0];
  if (node === undefined) throw new Error(`missing ${testID}`);
  return node
    .queryAll((element) => element.type === "Text")
    .flatMap((element) => element.children.filter((child) => typeof child === "string"))
    .join("|");
}

function tags(container: TestInstance): ReadonlyArray<string> {
  return container
    .queryAll((element) => element.type === "Tag")
    .map((element) => String(element.props.children));
}

describe("AccountOrderCard", () => {
  it("spot Chase 腿（按 cloid 解码判）Type tag 印 Chase，wire orderType 恒 Limit（SIGLA-1316）", async () => {
    const startedAt = Date.UTC(2026, 0, 2);
    const cloid = encodeChaseCloid({
      startedAt,
      nonce: 1,
      totalSize: "1",
      szDecimals: ETH_SPOT.szDecimals,
      reduceOnly: false,
      legIndex: 0,
    });
    const row: NonPerpsRow = {
      type: "spot",
      side: "sell",
      marketKey: "spot:@1",
      marketLabel: "ETH/USDC",
      market: ETH_SPOT,
      order: new SpotOpenOrder({
        oid: 7,
        coin: "@1",
        side: "sell",
        limitPx: "2500",
        sz: "1",
        origSz: "1",
        timestamp: startedAt + 1_000,
        orderType: "Limit",
        cloid,
      }),
    };
    const renderer = await render(row);

    expect(tags(renderer.container)).toEqual(["Sell", "Chase"]);
    await act(async () => renderer.unmount());
  });

  it("现货：价 / 量 / 名义额各走现货市场自己的 formatter，量带千分位", async () => {
    const renderer = await render(spotRow("12500"));

    expect(value(renderer.container, "order-price-spot-7")).toContain("2,500");
    expect(value(renderer.container, "order-size-spot-7")).toContain("12,500.0000 ETH");
    expect(value(renderer.container, "order-original-size-spot-7")).toContain("12,500.0000 ETH");
    // 名义额 = 实体自己的 `orderValue`（2500 × 12500），单位取现货报价 token。
    expect(value(renderer.container, "order-value-spot-7")).toContain("USDC");
    await act(async () => renderer.unmount());
  });

  it("Outcomes：份额走 outcome 市场自己的 formatter，单位固定 shares（slot 名可能是协议模板名），价印美分", async () => {
    const renderer = await render(outcomeRow("10"));

    expect(value(renderer.container, "order-size-outcomes-7")).toContain("10.00 shares");
    expect(value(renderer.container, "order-price-outcomes-7")).toContain("40.0¢");
    expect(value(renderer.container, "order-value-outcomes-7")).toContain("USDC");
    // 同一市场买 Yes / 买 No 靠结果侧标签分辨。
    const tags = renderer.container.queryAll((element) => element.type === "Tag");
    expect(tags.map((tag) => tag.children.join(""))).toContain("Yes");
    await act(async () => renderer.unmount());
  });

  it("sub-lot 份额不抛错（展示 formatter 而不是面向下单的那个）", async () => {
    // 面向下单的 `formatSize` 在截断为 0 时抛 RangeError，会崩整个交易屏。
    expect(() => OUTCOME.formatSize("0.001")).toThrow();

    const renderer = await render(outcomeRow("0.001"));

    expect(value(renderer.container, "order-size-outcomes-7")).toContain("0.00 shares");
    await act(async () => renderer.unmount());
  });

  it("testID 带 context 前缀，不与同 oid 的永续卡撞", async () => {
    const renderer = await render(spotRow("1"));

    expect(
      renderer.container.queryAll((element) => element.props.testID === "order-7"),
    ).toHaveLength(0);
    expect(
      renderer.container.queryAll((element) => element.props.testID === "order-spot-7"),
    ).toHaveLength(1);
    await act(async () => renderer.unmount());
  });

  it("撤单走注入的成品动作与固定反馈通道", async () => {
    const renderer = await render(spotRow("1"));

    const button = renderer.container.queryAll(
      (element) => element.props.testID === "order-cancel-spot-7",
    )[0];
    await act(async () => button?.props.onPress());
    expect(feedback.cancelOrder).toHaveBeenCalledWith(cancelAction);
    await act(async () => renderer.unmount());
  });

  it("Cancel 行在 flex-row 容器内：flex-1 按钮在列容器里会于重布局后塌成 0 高（SIGLA-1563）", async () => {
    const renderer = await render(spotRow("1"));

    const actions = renderer.container.queryAll(
      (element) => element.props.testID === "order-actions-spot-7",
    )[0];
    expect(String(actions?.props.className)).toContain("flex-row");
    await act(async () => renderer.unmount());
  });
});
