import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot, type ActiveOutcomeMarket } from "@sigla/outcome";
import {
  createTestOutcomeRuntime,
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
} from "@sigla/outcome/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import { OutcomeOrderBookPanel } from "./OutcomeOrderBookPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// 行情 feed 的展示层按 rAF 合帧（node 环境没有 rAF）：用 setTimeout 驱动，settle 里一并落地。
vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) =>
  setTimeout(() => callback(performance.now()), 0),
);
vi.stubGlobal("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) =>
  clearTimeout(handle),
);

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
}));

vi.mock("../../../../ui", async () => ({}));
vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: unknown }) => children,
  useLingui: () => ({
    t: (descriptor: TemplateStringsArray | { message: string }) =>
      typeof descriptor === "object" && "message" in descriptor
        ? descriptor.message
        : descriptor[0],
  }),
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ children }: { children?: unknown }) => children ?? null,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
    t: (descriptor: TemplateStringsArray | { message: string }) =>
      typeof descriptor === "object" && "message" in descriptor
        ? descriptor.message
        : descriptor[0],
  }),
}));
vi.mock("../../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../OutcomeOrderTicketContext", () => ({
  useOutcomeOrderTicketContext: () => ({ dispatch: mocks.dispatch }),
}));
vi.mock("../../OrderBookGroupingSelector", () => ({
  OrderBookGroupingSelector: () => null,
  OrderBookGroupingSheet: () => null,
  OrderBookStatePlaceholder: (props: Record<string, unknown>) =>
    createElement("OrderBookStatePlaceholder", props),
  projectOrderBookGrouping: () => undefined,
}));
vi.mock("./OrderBookPanel", () => ({
  OrderBookPanel: (props: Record<string, unknown>) => createElement("OrderBookPanel", props),
}));

const outcomeMarket = new OutcomeMarket({
  outcomeId: 7,
  name: "Fed cut",
  questionName: "Fed cut",
  quoteToken: "USDC",
  szDecimals: OUTCOME_SZ_DECIMALS,
  minNotional: OUTCOME_MIN_NOTIONAL,
});
const market = { outcomeMarket, side: "no", chance: undefined } as unknown as ActiveOutcomeMarket;

type Level = { readonly px: string; readonly sz: string };

/** 让 React Query 的通知批（setTimeout 0）与 WS 合帧落地。 */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/** 真盘口读模型：Yes 簿（`#70`）的分组帧 + 未分组 raw 帧经 WS 替身推入，No 侧由内核镜像投影。 */
async function renderPanel(book: {
  readonly raw?: { readonly bids: ReadonlyArray<Level>; readonly asks: ReadonlyArray<Level> };
  readonly grouped?: { readonly bids: ReadonlyArray<Level>; readonly asks: ReadonlyArray<Level> };
}) {
  const subscriptions = new FakeSubscriptionClient();
  const runtime = createTestOutcomeRuntime({ subscriptions });
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <RuntimeRegistryProvider create={() => [bindRuntime(outcomeRuntimeSlot, runtime)]}>
        <OutcomeOrderBookPanel market={market} />
      </RuntimeRegistryProvider>,
    ),
  );
  // 订阅异步建立：先让 WS 订阅落地再推帧。
  await settle();
  const levels = (side: ReadonlyArray<Level>) => side.map((level) => ({ ...level, n: 1 }));
  await act(async () => {
    if (book.raw !== undefined) {
      subscriptions.push(
        "l2Book",
        { coin: outcomeMarket.yesCoin },
        {
          coin: outcomeMarket.yesCoin,
          time: 1,
          levels: [levels(book.raw.bids), levels(book.raw.asks)],
        },
      );
    }
    if (book.grouped !== undefined) {
      subscriptions.pushRaw("l2", {
        s: {
          coin: outcomeMarket.yesCoin,
          time: 1,
          levels: [levels(book.grouped.bids), levels(book.grouped.asks)],
        },
      });
    }
  });
  await settle();
  return renderer;
}

describe("OutcomeOrderBookPanel", () => {
  beforeEach(() => {
    mocks.dispatch.mockClear();
  });

  it("点盘口价位 = takeBookLevel：把该档价 / 量 / 列 / 单位原样交给票据", async () => {
    const levels = { asks: [{ px: "0.7", sz: "1" }], bids: [{ px: "0.6", sz: "1" }] };
    const renderer = await renderPanel({ raw: levels, grouped: levels });

    const panel = renderer.container.queryAll((node) => node.type === "OrderBookPanel")[0];
    act(() =>
      panel?.props.onPickLevel({
        level: { px: "0.42", total: "30", totalQuote: "12.6" },
        side: "ask",
        column: "price",
        unit: "base",
      }),
    );

    expect(mocks.dispatch).toHaveBeenCalledWith({
      type: "takeBookLevel",
      level: {
        level: { px: "0.42", total: "30" },
        side: "ask",
        column: "price",
        unit: "base",
      },
    });
    await act(async () => renderer.unmount());
  });

  it("raw 空簿：档位区走 No orders 空态，不挂骨架；有档位市场仍走 ready", async () => {
    const empty = await renderPanel({ raw: { asks: [], bids: [] } });
    const emptyPanel = empty.container.queryAll((node) => node.type === "OrderBookPanel")[0];
    expect(emptyPanel?.props.book.status).toBe("unready");
    const emptySlot = emptyPanel?.props.book.placeholder(undefined) as {
      props: { testID?: string; children?: { props?: { children?: unknown } } };
    };
    expect(emptySlot.props.testID).toBe("outcome-order-book-empty");
    const emptyCopy = emptySlot.props.children?.props?.children as { props?: { message?: string } };
    expect(emptyCopy?.props?.message ?? emptyCopy).toEqual(expect.stringMatching(/No orders/));
    await act(async () => empty.unmount());

    const levels = { asks: [{ px: "0.55", sz: "2" }], bids: [{ px: "0.45", sz: "3" }] };
    const ready = await renderPanel({ raw: levels, grouped: levels });
    const readyPanel = ready.container.queryAll((node) => node.type === "OrderBookPanel")[0];
    expect(readyPanel?.props.book.status).toBe("ready");
    // No 侧 = Yes 簿镜像：Yes 买一 0.45 → No 卖一 0.55，Yes 卖一 0.55 → No 买一 0.45。
    expect(readyPanel?.props.book.snapshot.asks[0]?.px).toBe("0.55");
    expect(readyPanel?.props.book.snapshot.bids[0]?.px).toBe("0.45");
    const skeleton = readyPanel?.props.book.placeholder(undefined);
    expect(skeleton?.type).toEqual(expect.any(Function));
    expect(skeleton?.type.name ?? String(skeleton?.type)).toContain("OrderBookStatePlaceholder");
    await act(async () => ready.unmount());
  });

  it("raw 未到：仍走骨架占位，不提前空态", async () => {
    const renderer = await renderPanel({});
    const panel = renderer.container.queryAll((node) => node.type === "OrderBookPanel")[0];
    const slot = panel?.props.book.placeholder(undefined);
    expect(slot?.type.name ?? String(slot?.type)).toContain("OrderBookStatePlaceholder");
    await act(async () => renderer.unmount());
  });
});
