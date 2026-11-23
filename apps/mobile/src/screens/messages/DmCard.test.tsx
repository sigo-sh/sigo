// 私信分享卡片（SIGLA-2145，mobile）：五种卡渲染快照与实时入口；卡片不依赖导航（onOpen 回调归页面）。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DmCard as DmCardModel } from "@sigla/social";

import { DmCard } from "./DmCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return {
    useLingui: () => ({
      _: translate,
      t: translate,
      i18n: { _: translate, locale: "en-US" },
    }),
  };
});
vi.mock("../../ui", () => ({
  Icon: "Icon",
  Tag: "Tag",
  toneClass: () => "",
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#000" }),
}));

const SNAPSHOT = "2026-11-09T10:00:00.000Z";
const PUBLISHED = "01KS1G1A0000000000000000BX";

let renderer: ReturnType<typeof createRoot>;
beforeEach(() => {
  renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
});

function texts(container: TestInstance): string[] {
  return container
    .queryAll((element) => element.type === "Text" || element.type === "Tag")
    .map((element) =>
      Array.isArray(element.props.children)
        ? element.props.children.join("")
        : String(element.props.children ?? ""),
    )
    .filter((text) => text !== "");
}

function render(card: DmCardModel, onOpen = vi.fn()) {
  act(() => renderer.render(<DmCard card={card} onOpen={onOpen} />));
  return { onOpen };
}

const CARD_KINDS: ReadonlyArray<[string, DmCardModel, string]> = [
  [
    "position",
    {
      kind: "position",
      ref: "BTC",
      payload: {
        kind: "position",
        snapshotAt: SNAPSHOT,
        coin: "BTC",
        displayName: "BTC-USD",
        isLong: true,
        leverage: 5,
        roePct: "5.1",
        entryPrice: "60000",
        markPrice: "63060",
      },
    },
    "+5.1%",
  ],
  [
    "order",
    {
      kind: "order",
      ref: "42",
      payload: {
        kind: "order",
        snapshotAt: SNAPSHOT,
        coin: "ETH",
        displayName: "ETH-USD",
        isBuy: true,
        directionLabel: "Long",
        orderType: "Limit",
        size: "2",
        originalSize: "2",
        price: "2500",
        triggerPrice: null,
        isTrigger: false,
        isTrailingStop: false,
        reduceOnly: false,
        closesEntirePosition: false,
      },
    },
    "5,000.00 USDC",
  ],
  [
    "market",
    {
      kind: "market",
      ref: "BTC",
      payload: {
        kind: "market",
        snapshotAt: SNAPSHOT,
        coin: "BTC",
        displayName: "BTC-USD",
        markPrice: "63060",
        oraclePrice: "63000",
        change24hPct: "2.1",
        volume24hUsd: "1200000",
        openInterestUsd: "900000",
        fundingRatePct: "0.001",
      },
    },
    "$1,200,000.00",
  ],
  [
    "bot_run",
    {
      kind: "bot_run",
      ref: "run_1",
      payload: {
        kind: "bot_run",
        snapshotAt: SNAPSHOT,
        botId: "bot_1",
        botName: "Trend bot",
        runId: "run_1",
        title: "Chat",
        status: "completed",
        model: "deepseek-v3",
        startedAt: "2026-11-09T09:59:00.000Z",
        inputTokens: 1200,
        outputTokens: 340,
        costUsd: "0.012",
      },
    },
    "1,540",
  ],
  [
    "strategy",
    {
      kind: "strategy",
      ref: PUBLISHED,
      payload: {
        kind: "strategy",
        snapshotAt: SNAPSHOT,
        publishedId: PUBLISHED,
        publishedAt: "2026-11-01T00:00:00.000Z",
        title: "EMA trend BTC 4h",
        summary: null,
        authorName: "alice",
        versionNumber: 3,
        backtestReturnPct: "12.5",
        backtestMaxDrawdownPct: "-4.2",
        backtestTrades: 41,
        unpublished: false,
      },
    },
    "EMA trend BTC 4h",
  ],
];

describe("DmCard", () => {
  it.each(CARD_KINDS)("%s 卡渲染关键字段并给实时入口", (kind, card, expected) => {
    const { onOpen } = render(card);
    const view = renderer.container as unknown as {
      queryAll: (predicate: (element: TestInstance) => boolean) => TestInstance[];
    };
    expect(view.queryAll((element) => element.props.testID === "dm-card")).toHaveLength(1);
    expect(texts(renderer.container)).toContain(expected);
    expect(texts(renderer.container)).toContain("Snapshot, not live data.");
    const live = view.queryAll((element) => element.props.testID === "dm-card-live")[0]!;
    act(() => live.props.onPress());
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(kind).toBeTruthy();
  });

  it("已下架策略：标 Unpublished，不给实时入口", () => {
    render({
      kind: "strategy",
      ref: PUBLISHED,
      payload: {
        kind: "strategy",
        snapshotAt: SNAPSHOT,
        publishedId: PUBLISHED,
        publishedAt: "2026-11-01T00:00:00.000Z",
        title: "EMA trend BTC 4h",
        summary: null,
        authorName: null,
        versionNumber: 1,
        backtestReturnPct: null,
        backtestMaxDrawdownPct: null,
        backtestTrades: null,
        unpublished: true,
      },
    });
    expect(texts(renderer.container)).toContain("Unpublished");
    const view = renderer.container as unknown as {
      queryAll: (predicate: (element: TestInstance) => boolean) => TestInstance[];
    };
    expect(view.queryAll((element) => element.props.testID === "dm-card-live")).toHaveLength(0);
  });
});
