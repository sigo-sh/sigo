// 线程卡片 `kind → 组件`（SIGLA-1821）：hl.* 按 kind 渲染；本版不认识的 kind（含旧名研究 tool 的旧 kind）走兜底卡、不崩。
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type StrategyBacktestCard } from "@sigla/agent-tooling";
import { botRuntimeSlot, type BotOwnerSession } from "@sigla/bot";
import { createTestBotRuntime } from "@sigla/bot/testing";
import { connectorsRuntimeSlot } from "@sigla/connectors";
import { executionTargetRuntimeSlot, type DesktopThreadCard } from "@sigla/execution-target";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import type {
  HlAccountCard,
  HlCandlesCard,
  HlFillsCard,
  HlMarketCard,
  HlMarketsCard,
  HlOrdersCard,
  HlPerformanceCard,
  HlTradersCard,
} from "@sigla/trade-execution";

import { type ThreadCard } from "../threadCards";
import { BotDesktopThreadCard } from "./BotDesktopCards";
import { BotThreadCard } from "./BotThreadCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("expo-image", () => ({ Image: "ExpoImage" }));
const desktop = vi.hoisted(() => ({
  /** `GET /desktop-nodes` 的线上 JSON；undefined = 永不落定。 */
  nodes: undefined as { nodes: Record<string, unknown>[] } | undefined,
}));
const reconnectFlow = vi.hoisted(() => ({
  /** `GET /connections/drafts/:draftId` 的草稿状态。 */
  draftStatus: "pending" as "pending" | "active",
  openAuth: vi.fn(),
}));
vi.mock("../../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../../platform/feedback/feedback", () => ({ notify: vi.fn() }));
vi.mock("@lingui/react", () => {
  const translate = (
    message: { message?: string; id?: string; values?: Record<string, string> } | string,
  ) =>
    typeof message === "string"
      ? message
      : (message.message ?? message.id ?? "").replace(
          /\{(\w+)\}/g,
          (_match, key: string) => message.values?.[key] ?? `{${key}}`,
        );
  return {
    useLingui: () => ({
      _: translate,
      i18n: {
        _: translate,
        locale: "en-US",
        number: (value: number) => String(value),
        // 固定到时分（UTC），断言不受机器时区影响
        date: (value: Date) => value.toISOString().slice(11, 16),
      },
    }),
    Trans: (props: { message?: string; id?: string; values?: Record<string, string> }) =>
      translate(props),
  };
});
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888", long: "#0f0", short: "#f00", foreground: "#fff" }),
}));
vi.mock("../../../../platform/bot/artifactFile", () => ({
  artifactPreviewUri: vi.fn(),
  shareArtifactBlob: vi.fn(),
}));
vi.mock("../../../../ui", () => ({
  Blockie: "Blockie",
  Button: "Button",
  ChatAssetCard: "ChatAssetCard",
  FieldError: "FieldError",
  Icon: "Icon",
  SignedText: "SignedText",
  Sparkline: "Sparkline",
  Spinner: "Spinner",
  Stat: "Stat",
  toneClass: (tone: string | undefined) => `tone-${tone ?? "default"}`,
}));
vi.mock("../../../users/UserAvatar", () => ({ UserAvatar: "UserAvatar" }));
const push = vi.fn();
vi.mock("expo-router", () => ({ useRouter: () => ({ push }) }));
vi.mock("expo-web-browser", () => ({ openAuthSessionAsync: reconnectFlow.openAuth }));
const openTrader = vi.fn();
vi.mock("../../../../platform/navigation/useOpenTrader", () => ({
  useOpenTrader: () => openTrader,
}));
const openCard = vi.fn();
vi.mock("./useOpenBotCard", () => ({ useOpenBotCard: () => openCard }));
vi.mock("./hl/signedFigure", () => ({
  signedFigure: (value: string, suffix: string) => ({
    text: `${value.startsWith("-") ? "" : "+"}${value}${suffix}`,
    tone: value.startsWith("-") ? "short" : "long",
  }),
}));
vi.mock("../chatCopy", () => ({
  useResearchToolLabel: () => (tool: string) =>
    tool === "hl__get_account" ? "Account overview" : tool,
}));

const SESSION: BotOwnerSession = {
  status: "ready",
  apiOrigin: "https://api.testnet.sigla.pro",
  walletAddress: "0xabc",
  userId: "u-1",
  sessionPresent: true,
  signedOutReason: null,
  revision: 1,
  walletEpoch: 0,
};

const ACCOUNT: HlAccountCard = {
  kind: "hl.account",
  network: "testnet",
  equityUsd: "1234.56",
  unrealizedPnlUsd: "-3.20",
  withdrawableUsd: "225.00",
  positions: [
    { coin: "BTC", side: "long", size: "0.1", unrealizedPnlUsd: "1.25", roePct: "18.3291" },
    { coin: "ETH", side: "short", size: "2", unrealizedPnlUsd: null, roePct: null },
  ],
};

let root: Root | null = null;

// 真 hook 跑在假 apps/bot 上（ADR-0323 §5）：电脑镜像 / 停命令 / Reconnect 授权与草稿都是线上 JSON 路由，请求入参在 `fake.calls` 断言；
// 没摆的端点（如产物字节）永不落定。
const fake = createTestBotRuntime({
  routes: {
    "GET /desktop-nodes": () =>
      desktop.nodes === undefined ? new Promise<never>(() => undefined) : desktop.nodes,
    "POST /desktop-nodes/:nodeId/commands/:commandId/stop": () => undefined,
    "POST /connections/:connectorId/authorize": () => ({
      draftId: "draft-1",
      authorizeUrl: "https://auth.test/authorize",
    }),
    "GET /connections/drafts/:draftId": () => ({
      draft: {
        draftId: "draft-1",
        connectorId: "google_calendar",
        status: reconnectFlow.draftStatus,
        connectionId: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
        reconnected: true,
        failure: null,
        externalAccount: null,
        alias: "work",
      },
    }),
  },
});
let restoreFetch: () => void = () => undefined;

/** Query + bot runtime 的壳（每次渲染一个新 QueryClient，用例之间不串缓存）。 */
function Wrap({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(botRuntimeSlot, fake.runtime),
          bindRuntime(connectorsRuntimeSlot, fake.runtime),
          bindRuntime(executionTargetRuntimeSlot, fake.runtime),
        ]}
      >
        {children}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 让已发出的请求落定、界面跟上。 */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

beforeEach(() => {
  root = null;
  fake.calls.length = 0;
  restoreFetch = fake.installFetch();
  desktop.nodes = undefined;
  reconnectFlow.draftStatus = "pending";
  reconnectFlow.openAuth.mockReset();
  // 认证会话一直开着（所有者还在授权页）：结果只从草稿状态得知
  reconnectFlow.openAuth.mockReturnValue(new Promise(() => undefined));
});

afterEach(() => {
  act(() => root?.unmount());
  restoreFetch();
});

function renderCard(card: ThreadCard, session?: BotOwnerSession, botId?: string) {
  act(() => {
    root = createRoot();
    root.render(
      <Wrap>
        <BotThreadCard card={card} session={session} botId={botId} />
      </Wrap>,
    );
  });
  return root!.container;
}

/** 每个 Text 宿主下的全部文字（含 `<Trans>` 渲染出的串），按 Text 用 " | " 连接。 */
function textOf(node: ReturnType<typeof renderCard>): string {
  const collect = (child: TestInstance | string): string =>
    typeof child === "string" ? child : child.children.map(collect).join("");
  return node
    .queryAll((child) => child.type === "Text")
    .map(collect)
    .join(" | ");
}

/** 资产卡替身收到的 `subtitle`（`<Trans>` 元素，替身 Trans 是纯函数）渲染出的文字。 */
function renderSubtitle(props: Record<string, unknown> | undefined): string {
  const element = props?.["subtitle"] as { type: (p: unknown) => string; props: unknown };
  return element.type(element.props);
}

describe("BotThreadCard（mobile）", () => {
  it("hl.account：摘要照抄 tool 串、testnet 带标签、未实现盈亏带符号；逐行仓位资产卡，读不到盈亏的行不显示数值", () => {
    const tree = renderCard(ACCOUNT);
    expect(
      tree.queryAll((node) => node.props["testID"] === "bot-card-hl.account:testnet"),
    ).not.toHaveLength(0);
    const text = textOf(tree);
    expect(text).toContain("Hyperliquid account");
    expect(text).toContain("Testnet");
    expect(text).toContain("Equity 1234.56 USD · Withdrawable 225.00 USD");
    expect(tree.queryAll((node) => node.type === "SignedText")[0]?.props).toMatchObject({
      text: "-3.20 USD",
      tone: "short",
    });
    const rows = tree.queryAll((node) => node.type === "ChatAssetCard").map((node) => node.props);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      testID: "bot-card-hl.account-position:BTC",
      sym: "BTC",
      title: "BTC · Long",
      value: { text: "+1.25 USD (18.3291%)", tone: "long" },
    });
    (rows[0]?.["onPress"] as () => void)();
    expect(openCard).toHaveBeenLastCalledWith(
      expect.objectContaining({ href: "/(tabs)/trade", scrollToPositions: true }),
    );
    expect(rows[1]).toMatchObject({
      testID: "bot-card-hl.account-position:ETH",
      title: "ETH · Short",
    });
    expect(rows[1]).not.toHaveProperty("value");
  });

  it("历史线程里旧名研究 tool 的旧 kind 卡走兜底卡：人话名缺席时原样显示 tool 名，不崩", () => {
    const tree = renderCard({ kind: "unknown", cardKind: "order", tool: "retired_read" });
    expect(textOf(tree)).toBe("retired_read | This card can't be shown in this version of Sigla.");
  });

  it("computer.artifact（SIGLA-2210）渲染产物卡：字段照抄、图片走预览位，不再落兜底卡", () => {
    const tree = renderCard(
      {
        kind: "computer.artifact",
        artifactId: "art-1",
        name: "Funding",
        fileName: "funding.png",
        mime: "image/png",
        sizeBytes: 142 * 1024,
        preview: true,
        executionTarget: { kind: "computer" },
      },
      SESSION,
      "bot-1",
    );
    expect(textOf(tree)).toContain("Funding");
    expect(textOf(tree)).toContain("142 KB");
    expect(textOf(tree)).not.toContain("This card can't be shown in this version of Sigla.");
    expect(tree.queryAll((node) => node.props["testID"] === "bot-artifact-art-1")).not.toHaveLength(
      0,
    );
  });

  it("云电脑卡在卡头标执行端（SIGLA-2244）：桌面节点复用同一渲染位", () => {
    const artifact: ThreadCard = {
      kind: "computer.artifact",
      artifactId: "art-1",
      name: "Funding",
      fileName: "funding.png",
      mime: "image/png",
      sizeBytes: 7,
      preview: false,
      executionTarget: { kind: "computer" },
    };
    expect(textOf(renderCard(artifact))).toContain("On the cloud computer");
    act(() => root?.unmount());
    expect(
      textOf(
        renderCard({
          ...artifact,
          executionTarget: { kind: "desktop", nodeId: "node-1", name: "Studio Mac" },
        }),
      ),
    ).toContain("On Studio Mac");
  });

  it("认不出的执行端（解码为 null）不标、不崩，卡片照常渲染", () => {
    const tree = renderCard({
      kind: "computer.artifact",
      artifactId: "art-1",
      name: "Funding",
      fileName: "funding.png",
      mime: "image/png",
      sizeBytes: 7,
      preview: false,
      executionTarget: null,
    });
    expect(textOf(tree)).not.toContain("On the cloud computer");
    expect(textOf(tree)).toContain("This card can't be shown in this version of Sigla.");
  });

  it("未知 kind 走兜底卡：只显示 tool 人话名 + 说明，不渲染任何字段", () => {
    const tree = renderCard({ kind: "unknown", cardKind: "pm.outcome", tool: "hl__get_account" });
    expect(
      tree.queryAll(
        (node) => node.props["testID"] === "bot-card-unknown:hl__get_account:pm.outcome",
      ),
    ).not.toHaveLength(0);
    expect(textOf(tree)).toBe(
      "Account overview | This card can't be shown in this version of Sigla.",
    );
  });
});

describe("BotThreadCard（mobile）× core.settings（SIGLA-1934）", () => {
  it("标题是设置项名称 + 打开设置副标，点按 push 对应 overlay", () => {
    const tree = renderCard({ kind: "core.settings", target: "bot.models" });
    const [row] = tree.queryAll((node) => node.type === "ChatAssetCard").map((node) => node.props);
    expect(row).toMatchObject({
      testID: "bot-card-core.settings:bot.models",
      title: "Models",
      subtitle: "Open in Settings",
    });
    (row?.["onPress"] as () => void)();
    expect(openCard).toHaveBeenLastCalledWith({ href: "/bot-models", method: "push" });
  });
});

describe("BotThreadCard（mobile）× connection.reconnect（SIGLA-2393）", () => {
  const CARD: ThreadCard = {
    kind: "connection.reconnect",
    connectionId: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0",
    connectorId: "google_calendar",
    title: "Google Calendar",
    alias: "work",
  };

  it("有会话：Reconnect 就地对这个连接发起重新授权；Manage 进连接详情", async () => {
    const tree = renderCard(CARD, SESSION);
    expect(textOf(tree)).toContain("Google Calendar · work");
    const [button] = tree.queryAll((node) => node.props["testID"] === "bot-card-reconnect-button");
    await act(async () => (button!.props["onPress"] as () => void)());
    await vi.waitFor(() =>
      expect(fake.calls).toContainEqual(
        expect.objectContaining({
          method: "POST",
          path: "/connections/google_calendar/authorize",
          body: { bots: [], client: "mobile", connection: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0" },
        }),
      ),
    );
    await settle();
    const [manage] = tree.queryAll((node) => node.props["testID"] === "bot-card-reconnect-manage");
    act(() => (manage!.props["onPress"] as () => void)());
    expect(push).toHaveBeenCalledWith({
      pathname: "/bot-connection",
      params: { connection: "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0" },
    });
  });

  it("落成后不再给 Reconnect；没有会话只出 Manage", async () => {
    reconnectFlow.draftStatus = "active";
    const done = renderCard(CARD, SESSION);
    const [button] = done.queryAll((node) => node.props["testID"] === "bot-card-reconnect-button");
    await act(async () => (button!.props["onPress"] as () => void)());
    await settle();
    expect(textOf(done)).toContain("Reconnected. Your bots can use this account again.");
    expect(
      done.queryAll((node) => node.props["testID"] === "bot-card-reconnect-button"),
    ).toHaveLength(0);
    act(() => root?.unmount());
    const anonymous = renderCard(CARD);
    expect(
      anonymous.queryAll((node) => node.props["testID"] === "bot-card-reconnect-button"),
    ).toHaveLength(0);
  });
});

describe("BotThreadCard（mobile）× hl.markets / hl.market（SIGLA-1822）", () => {
  const MARKETS: HlMarketsCard = {
    kind: "hl.markets",
    network: "testnet",
    marketType: "spot",
    markets: [
      { coin: "@107", base: "HYPE", quote: "USDC", markPx: "40.5", change24hPct: "3.8462" },
      { coin: "@200", base: null, quote: null, markPx: "1", change24hPct: null },
    ],
  };

  function cardProps(tree: ReturnType<typeof renderCard>) {
    return tree.queryAll((node) => node.type === "ChatAssetCard").map((node) => node.props);
  }

  it("hl.markets：逐行资产卡，BASE/QUOTE（清洗不过退回 coin）+ Spot / Testnet 标签，点按进 spot 看图面", () => {
    const rows = cardProps(renderCard(MARKETS));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      testID: "bot-card-hl.markets-row:@107",
      sym: "HYPE",
      title: "HYPE/USDC · Spot · Testnet",
      subtitle: "40.5",
      value: { text: "+3.8462%", tone: "long" },
    });
    expect(rows[1]).toMatchObject({ sym: "@200", title: "@200 · Spot · Testnet" });
    expect(rows[1]).not.toHaveProperty("value");
    (rows[0]?.["onPress"] as () => void)();
    expect(openCard).toHaveBeenCalledWith(
      expect.objectContaining({ href: "/chart", target: { kind: "spot", locator: "@107" } }),
    );
  });

  it("hl.market：perp 副标题 mark · funding · spread，mainnet 无标签", () => {
    const market: HlMarketCard = {
      kind: "hl.market",
      network: "mainnet",
      marketType: "perp",
      coin: "BTC",
      base: null,
      quote: null,
      markPx: "81726",
      change24hPct: "-0.5722",
      fundingHourlyPct: "-0.0443",
      spreadPct: "0.0012",
    };
    expect(cardProps(renderCard(market))[0]).toMatchObject({
      testID: "bot-card-hl.market:mainnet:perp:BTC",
      title: "BTC",
      subtitle: "81726 · Funding -0.0443% · Spread 0.0012%",
      value: { text: "-0.5722%", tone: "short" },
    });
  });
});

describe("BotThreadCard（mobile）× hl.orders / hl.fills（SIGLA-1823）", () => {
  const ORDERS: HlOrdersCard = {
    kind: "hl.orders",
    network: "testnet",
    status: "history",
    orders: [
      {
        marketType: "spot",
        coin: "@107",
        base: "HYPE",
        quote: "USDC",
        oid: 4101,
        side: "buy",
        orderType: "Limit",
        size: "1",
        px: "2400",
        status: "canceled",
      },
      {
        marketType: "perp",
        coin: "ETH",
        base: null,
        quote: null,
        oid: 4100,
        side: "sell",
        orderType: "Limit",
        size: "0.5",
        px: "2400",
        status: "open",
      },
    ],
    totalOrders: 4,
    twaps: [
      {
        marketType: "perp",
        coin: "BTC",
        base: null,
        quote: null,
        twapId: 70,
        side: "buy",
        size: "0.01",
        executedSize: "0.002",
        minutes: 30,
      },
    ],
  };

  function cardProps(tree: ReturnType<typeof renderCard>) {
    return tree.queryAll((node) => node.type === "ChatAssetCard").map((node) => node.props);
  }

  it("hl.orders：TWAP 进度行 + 逐单资产卡（非 open 状态照抄 HL 原值），余下笔数提示，点按进看图面", () => {
    const tree = renderCard(ORDERS);
    const rows = cardProps(tree);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      testID: "bot-card-hl.orders-twap:70",
      sym: "BTC",
      title: "BTC · TWAP · Buy · Testnet",
      subtitle: "0.002 / 0.01 · 30m",
    });
    expect(rows[1]).toMatchObject({
      sym: "HYPE",
      title: "HYPE/USDC · Buy · Limit · Spot · Testnet",
      subtitle: "1 @ 2400 · canceled",
    });
    expect(rows[2]).toMatchObject({
      title: "ETH · Sell · Limit · Testnet",
      subtitle: "0.5 @ 2400",
    });
    expect(tree.queryAll((node) => node.type === "Text").map((node) => node.children)).toEqual([
      ["2 more"],
    ]);
    (rows[1]?.["onPress"] as () => void)();
    expect(openCard).toHaveBeenCalledWith(
      expect.objectContaining({ href: "/chart", target: { kind: "spot", locator: "@107" } }),
    );
  });

  it("hl.fills：perp 行带符号净盈亏，spot 行以 quote 计价；空复盘不出卡", () => {
    const fills: HlFillsCard = {
      kind: "hl.fills",
      network: "mainnet",
      days: 7,
      perp: [{ coin: "ETH", fills: 2, volumeUsd: "1440.05", netPnlUsd: "-3.29" }],
      spot: [{ coin: "@107", base: "HYPE", quote: "USDC", fills: 2, volume: "60.10" }],
      perpNetPnlUsd: "-3.29",
    };
    const rows = cardProps(renderCard(fills));
    expect(rows[0]).toMatchObject({
      testID: "bot-card-hl.fills-perp:ETH",
      title: "ETH",
      subtitle: "Volume 1440.05 USD",
      value: { text: "-3.29 USD", tone: "short" },
    });
    expect(rows[1]).toMatchObject({ title: "HYPE/USDC · Spot", subtitle: "Volume 60.10 USDC" });
    act(() => root?.unmount());
    expect(cardProps(renderCard({ ...fills, perp: [], spot: [] }))).toEqual([]);
  });
});

describe("BotThreadCard（mobile）× hl.candles / hl.performance（SIGLA-1824）", () => {
  const CANDLES: HlCandlesCard = {
    kind: "hl.candles",
    network: "testnet",
    marketType: "spot",
    coin: "@107",
    base: "HYPE",
    quote: "USDC",
    interval: "1h",
    closes: ["40.1", "40.8", "40.5"],
    periodChangePct: "-1.0000",
    periodHighPx: "40.8",
    periodLowPx: "39.9",
  };

  it("hl.candles：资产卡标题 BASE/QUOTE · 周期 · 标签，副标高低照抄，走势线随涨跌着色，点按进看图面", () => {
    const tree = renderCard(CANDLES);
    const [row] = tree.queryAll((node) => node.type === "ChatAssetCard").map((node) => node.props);
    expect(row).toMatchObject({
      testID: "bot-card-hl.candles:testnet:spot:@107:1h",
      sym: "HYPE",
      title: "HYPE/USDC · 1h · Spot · Testnet",
      value: { text: "-1.0000%", tone: "short" },
    });
    expect(textOf(tree)).toBe("");
    expect(renderSubtitle(row)).toBe("High 40.8 · Low 39.9");
    const chart = row?.["chart"] as { props: { values: number[]; color: string } };
    expect(chart.props).toMatchObject({ values: [40.1, 40.8, 40.5], color: "#f00" });
    (row?.["onPress"] as () => void)();
    expect(openCard).toHaveBeenLastCalledWith(expect.objectContaining({ href: "/chart" }));
  });

  it("hl.candles：不足两根不画线、无涨跌不出值；没有涨跌时走势线用中性色", () => {
    const tree = renderCard({ ...CANDLES, closes: ["40.1"], periodChangePct: null });
    const [row] = tree.queryAll((node) => node.type === "ChatAssetCard").map((node) => node.props);
    expect(row).not.toHaveProperty("chart");
    expect(row).not.toHaveProperty("value");
    const flat = renderCard({ ...CANDLES, periodChangePct: null });
    const [flatRow] = flat
      .queryAll((node) => node.type === "ChatAssetCard")
      .map((node) => node.props);
    expect((flatRow?.["chart"] as { props: { color: string } }).props.color).toBe("#888");
  });

  it("hl.performance：区间标签 + 价值 / 回撤 / 成交额照抄，盈亏带符号与百分比，点按进 Portfolio", () => {
    const performance: HlPerformanceCard = {
      kind: "hl.performance",
      network: "testnet",
      range: "allTime",
      accountValueUsd: "100.25",
      pnlUsd: "5.25",
      pnlChangePct: null,
      maxDrawdownPct: "4.0000",
      volumeUsd: "1200.00",
    };
    const tree = renderCard(performance);
    const [row] = tree.queryAll((node) => node.type === "ChatAssetCard").map((node) => node.props);
    expect(row).toMatchObject({
      testID: "bot-card-hl.performance:testnet:allTime",
      title: "Portfolio performance · All-time · Testnet",
      value: { text: "+5.25 USD", tone: "long" },
    });
    expect(row).not.toHaveProperty("sym");
    expect(renderSubtitle(row)).toBe(
      "Value 100.25 USD · Max drawdown 4.0000% · Volume 1200.00 USD",
    );
    (row?.["onPress"] as () => void)();
    expect(openCard).toHaveBeenLastCalledWith({ href: "/(tabs)/portfolio", method: "navigate" });
  });
});

describe("BotThreadCard（mobile）× strategy.backtest（SIGLA-1876）", () => {
  const BACKTEST: StrategyBacktestCard = {
    kind: "strategy.backtest",
    backtestId: "11111111-1111-4111-8111-111111111111",
    strategyId: "22222222-2222-4222-8222-222222222222",
    strategyName: "BTC RSI dip",
    versionNumber: 3,
    coin: "BTC",
    interval: "4h",
    leverage: 2,
    from: "2025-01-01T00:00:00.000Z",
    to: "2025-11-01T00:00:00.000Z",
    truncated: false,
    status: "completed",
    totalReturnPct: "12.4000",
    maxDrawdownPct: "8.2000",
    winRatePct: "55.0000",
    tradeCount: 18,
    buyAndHoldReturnPct: "-9.1000",
    liquidations: 0,
    equity: ["10000", "10420.5", "9800", "11240"],
    error: null,
  };
  const TEST_ID = "bot-card-strategy.backtest:11111111-1111-4111-8111-111111111111";

  it("完成：标题 币 · 周期 · 杠杆 · 区间、副行 策略名 · vN，4 个数 Return / Max drawdown / Win rate / Trades，权益迷你线随收益着色，不可点", () => {
    const tree = renderCard(BACKTEST);
    const [card] = tree.queryAll((node) => node.props["testID"] === TEST_ID);
    expect(card?.type).toBe("View");
    const text = textOf(tree);
    // 区间「last N months」走 `<Plural>`，lingui 替身不求值，只断言前缀
    expect(text).toContain("BTC · 4h · 2× · ");
    expect(text).toContain("BTC RSI dip · v3");
    expect(text).not.toContain("Buy & hold");
    expect(text).not.toContain("Shorter than requested");
    const stats = tree
      .queryAll((node) => node.type === "Stat")
      .map((node) => [node.props["label"], node.props["value"]]);
    expect(stats).toEqual([
      ["Return", "+12.40%"],
      ["Max drawdown", "8.20%"],
      ["Win rate", "55.00%"],
      ["Trades", "18"],
    ]);
    expect(tree.queryAll((node) => node.type === "Stat")[0]?.props["tone"]).toBe("long");
    expect(tree.queryAll((node) => node.type === "Sparkline")[0]?.props).toMatchObject({
      values: [10000, 10420.5, 9800, 11240],
      color: "#0f0",
    });
    expect(tree.queryAll((node) => node.type === "Pressable")).toHaveLength(0);
  });

  it("被截断时注明；被强平过时标出次数", () => {
    const text = textOf(renderCard({ ...BACKTEST, truncated: true, liquidations: 2 }));
    expect(text).toContain("Shorter than requested");
    expect(text).toContain("Liquidated 2×");
  });

  it("失败：写人话（错误码留在完整报告），不显示指标、不画线", () => {
    const tree = renderCard({
      ...BACKTEST,
      status: "failed",
      totalReturnPct: null,
      maxDrawdownPct: null,
      winRatePct: null,
      tradeCount: null,
      buyAndHoldReturnPct: null,
      liquidations: null,
      equity: [],
      error: { code: "runtime_error", line: 4, column: 7 },
    });
    const text = textOf(tree);
    expect(text).toContain("Backtest failed");
    expect(text).toContain("Script error");
    expect(text).not.toContain("runtime_error");
    expect(tree.queryAll((node) => node.type === "Stat")).toHaveLength(0);
    expect(tree.queryAll((node) => node.type === "Sparkline")).toHaveLength(0);
  });
});

describe("BotThreadCard（mobile）× hl.traders（SIGLA-2109）", () => {
  it("wire 上的第三方文本带 untrusted 标记：显示前剥掉，不把标记漏到界面", () => {
    const wrapped =
      '<<<untrusted_content id="x">>>\nWhale Fund\n<<<end_untrusted_content id="x">>>';
    const tree = renderCard({
      kind: "hl.traders",
      network: "testnet",
      window: "week",
      metric: "pnl",
      rows: [
        {
          rank: 1,
          address: "0x" + "11".repeat(20),
          leaderboardName: wrapped,
          user: null,
          pnlUsd: "1",
          roiPct: "0.1",
          volumeUsd: "1",
          accountValueUsd: "1",
        },
      ],
    });
    const text = textOf(tree);
    expect(text).toContain("Whale Fund");
    expect(text).not.toContain("untrusted_content");
  });

  it("hl.traders（SIGLA-2109）：标题带窗口 + 指标、逐行排名 / 身份 / PnL / ROI，点行进交易员页，底部进 Leaderboard", () => {
    const traders: HlTradersCard = {
      kind: "hl.traders",
      network: "testnet",
      window: "week",
      metric: "pnl",
      rows: [
        {
          rank: 1,
          address: "0x" + "11".repeat(20),
          leaderboardName: "Whale Fund",
          user: {
            userId: "user-1",
            username: "leo",
            displayName: "Leo",
            avatar: { kind: "preset", id: "default" },
          },
          pnlUsd: "1840000.00",
          roiPct: "0.0920",
          volumeUsd: "45000000.00",
          accountValueUsd: "20000000.00",
        },
        {
          rank: 2,
          address: "0x" + "22".repeat(20),
          leaderboardName: null,
          user: null,
          pnlUsd: "-71233.00",
          roiPct: "-0.0410",
          volumeUsd: "1200000.00",
          accountValueUsd: "1800000.00",
        },
      ],
    };
    const tree = renderCard(traders);
    const text = textOf(tree);
    expect(text).toContain("Top traders");
    expect(text).toContain("7D PnL");
    expect(text).toContain("Leaderboard");
    expect(text).toContain("Leo");
    expect(text).toContain("@leo · 0x1111…1111");
    expect(text).toContain("Not on Sigla");
    expect(text).toContain("See full leaderboard");
    const pnl = tree.queryAll((node) => node.type === "SignedText");
    expect(pnl.map((node) => node.props["text"])).toEqual(["$1,840,000.00", "-$71,233.00"]);
    expect(tree.queryAll((node) => node.type === "UserAvatar")).toHaveLength(1);
    expect(tree.queryAll((node) => node.type === "Blockie")).toHaveLength(1);

    const firstRow = tree.queryAll(
      (node) => node.props["testID"] === `bot-card-hl.traders-row:${traders.rows[0]!.address}`,
    )[0]!;
    act(() => firstRow.props["onPress"]());
    expect(openTrader).toHaveBeenCalledWith({ address: traders.rows[0]!.address });
    const all = tree.queryAll((node) => node.props["testID"] === "bot-card-hl.traders-all")[0]!;
    act(() => all.props["onPress"]());
    expect(push).toHaveBeenCalledWith("/leaderboard");
  });
});

describe("BotDesktopThreadCard（mobile，SIGLA-2261）", () => {
  const TARGET = { kind: "desktop", nodeId: "node-1", name: "Studio Mac" } as const;

  function renderDesktop(
    card: DesktopThreadCard,
    session?: BotOwnerSession,
    showTargetLabel?: boolean,
  ) {
    act(() => {
      root = createRoot();
      root.render(
        <Wrap>
          <BotDesktopThreadCard
            card={card}
            session={session ?? null}
            {...(showTargetLabel === undefined ? {} : { showTargetLabel })}
          />
        </Wrap>,
      );
    });
    return root!.container;
  }

  function byTestID(tree: ReturnType<typeof renderDesktop>, testID: string): TestInstance[] {
    return tree.queryAll((node) => node.props["testID"] === testID);
  }

  beforeEach(() => {
    push.mockReset();
  });

  it("网页卡：卡头标「在 <电脑名> 上」，标题 + 站点，不带正文；标题为空回落站点", () => {
    const tree = renderDesktop({
      kind: "browser",
      toolCallId: "t1",
      card: {
        kind: "desktop.browser",
        url: "https://example.com/a/b",
        title: "",
        tabId: "1",
        capturedAt: "2026-11-11T10:00:00.000Z",
        executionTarget: TARGET,
      },
    });
    expect(textOf(tree)).toBe("On Studio Mac | example.com | example.com | Read");
  });

  it("文件卡：读带行范围、写带大小与新建 / 覆盖、复制带云电脑路径；不带内容", () => {
    const base = { kind: "desktop.file", executionTarget: TARGET } as const;
    let tree = renderDesktop({
      kind: "file",
      toolCallId: "t1",
      card: {
        ...base,
        op: "read",
        path: "/Users/me/notes.md",
        lines: { from: 1, count: 20, total: 80 },
      },
    });
    expect(textOf(tree)).toContain("notes.md | /Users/me/notes.md | Lines 1–20 of 80 | Read");
    act(() => root?.unmount());
    tree = renderDesktop({
      kind: "file",
      toolCallId: "t2",
      card: { ...base, op: "write", path: "/Users/me/out.txt", sizeBytes: 2048, overwrote: true },
    });
    expect(textOf(tree)).toContain("2 KB · replaced the existing file");
    act(() => root?.unmount());
    tree = renderDesktop({
      kind: "file",
      toolCallId: "t3",
      card: {
        ...base,
        op: "copy",
        path: "/Users/me/data.csv",
        sizeBytes: 10,
        computerPath: "/workspace/uploads/data.csv",
      },
    });
    expect(byTestID(tree, "bot-desktop-file-copy")).not.toHaveLength(0);
    expect(textOf(tree)).toContain("/workspace/uploads/data.csv");
    expect(textOf(tree)).toContain("10 bytes · copied to the cloud computer");
  });

  it("终端卡：复用云电脑终端卡，带放行来源与残留进程", () => {
    const tree = renderDesktop({
      kind: "command",
      toolCallId: "t1",
      output: "ok\n",
      card: {
        kind: "desktop.command",
        command: "npm test",
        cwd: "/Users/me/app",
        status: "exited",
        exitCode: 0,
        durationMs: 3_100,
        timeoutSec: 120,
        side: "phone",
        leftoverProcesses: 2,
        executionTarget: TARGET,
      },
    });
    expect(textOf(tree)).toContain("On Studio Mac");
    expect(textOf(tree)).toContain("npm test");
    expect(textOf(tree)).toContain("Allowed on your phone");
    expect(byTestID(tree, "bot-desktop-command-leftovers")).not.toHaveLength(0);
  });

  it("终端卡：放行来源点名手机 / 电脑，已信任写出电脑名（SIGLA-2265）", () => {
    const card = (side: "desktop" | "phone" | "trusted", byName?: string) =>
      ({
        kind: "command",
        toolCallId: `t-${side}`,
        output: "ok\n",
        card: {
          kind: "desktop.command",
          command: "npm test",
          cwd: "/Users/me/app",
          status: "exited",
          exitCode: 0,
          durationMs: 3_100,
          timeoutSec: 120,
          side,
          ...(byName === undefined ? {} : { byName }),
          executionTarget: TARGET,
        },
      }) satisfies DesktopThreadCard;
    let tree = renderDesktop(card("phone", "Leen's iPhone"));
    expect(textOf(tree)).toContain("Allowed on Leen's iPhone");
    act(() => root?.unmount());
    tree = renderDesktop(card("desktop"));
    expect(textOf(tree)).toContain("Allowed on Studio Mac");
    act(() => root?.unmount());
    tree = renderDesktop(card("trusted"));
    expect(textOf(tree)).toContain("Ran without asking (Studio Mac is trusted)");
  });

  it("一次工具调用只出一行「On <名字>」（SIGLA-2265）", () => {
    const tree = renderDesktop(
      {
        kind: "command",
        toolCallId: "t1",
        output: "ok\n",
        card: {
          kind: "desktop.command",
          command: "npm test",
          cwd: "/Users/me/app",
          status: "exited",
          exitCode: 0,
          durationMs: 3_100,
          timeoutSec: 120,
          side: "desktop",
          executionTarget: TARGET,
        },
      },
      undefined,
      false,
    );
    expect(textOf(tree)).not.toContain("On Studio Mac");
    expect(textOf(tree)).toContain("npm test");
  });

  it("确认状态卡 6 态：只显示状态与由哪一端，卡上没有任何按钮", () => {
    const states = ["pending", "allowed", "denied", "timeout", "user_away", "trusted"] as const;
    const titles = {
      pending: "Waiting for your OK",
      allowed: "Allowed",
      denied: "Declined",
      timeout: "No answer",
      user_away: "You weren't at the computer",
      trusted: "Started without asking",
    };
    for (const state of states) {
      const tree = renderDesktop({
        kind: "confirmation",
        toolCallId: state,
        live: state === "pending",
        card: {
          kind: "desktop.confirmation",
          state,
          by: state === "allowed" || state === "denied" ? "phone" : null,
          byName: "Leen's iPhone",
          action: "desktop__run",
          executionTarget: TARGET,
        },
      });
      expect(byTestID(tree, `bot-desktop-confirmation-${state}`)).not.toHaveLength(0);
      expect(textOf(tree)).toContain(titles[state]);
      expect(tree.queryAll((node) => node.type === "Button")).toHaveLength(0);
      if (state === "allowed") expect(textOf(tree)).toContain("You allowed it on Leen's iPhone.");
      if (state === "pending")
        expect(textOf(tree)).toContain("Confirm it on Studio Mac, or on your approval phone.");
      if (state === "trusted")
        expect(textOf(tree)).toContain(
          "Studio Mac is trusted, so this step didn’t need confirmation.",
        );
      act(() => root?.unmount());
    }
  });

  it("后台命令卡：按 commandId 读镜像，运行中给「停止」（不二次确认）；镜像里没了 = 状态不明、不给停止", async () => {
    desktop.nodes = {
      nodes: [
        {
          nodeId: "node-1",
          name: "Studio Mac",
          online: true,
          lastSeenAt: null,
          enabled: true,
          disabledRemotely: false,
          trusted: true,
          approvers: [],
          activity: [],
          commands: [
            {
              commandId: "cmd-1",
              botId: "b1",
              summary: "codex exec",
              state: "running",
              startedAt: "2026-11-11T10:00:00.000Z",
              endedAt: null,
              exitCode: null,
              killedReason: null,
            },
          ],
        },
      ],
    };
    const card: DesktopThreadCard = {
      kind: "background",
      toolCallId: "t1",
      card: {
        kind: "desktop.background",
        commandId: "cmd-1",
        command: "codex exec 'fix the tests'",
        cwd: "/Users/me/app",
        startedAt: "2026-11-11T10:00:00.000Z",
        side: "trusted",
        executionTarget: TARGET,
      },
    };
    let tree = renderDesktop(card, SESSION);
    await settle();
    expect(byTestID(tree, "bot-desktop-background-running")).not.toHaveLength(0);
    expect(textOf(tree)).toContain("Running since 10:00");
    const [stop] = byTestID(tree, "bot-desktop-background-stop");
    await act(async () => (stop!.props["onPress"] as () => void)());
    await vi.waitFor(() =>
      expect(fake.calls).toContainEqual(
        expect.objectContaining({
          method: "POST",
          path: "/desktop-nodes/node-1/commands/cmd-1/stop",
        }),
      ),
    );
    act(() => root?.unmount());
    desktop.nodes = { nodes: [] };
    tree = renderDesktop(card, SESSION);
    await settle();
    expect(byTestID(tree, "bot-desktop-background-unknown")).not.toHaveLength(0);
    expect(byTestID(tree, "bot-desktop-background-stop")).toHaveLength(0);
  });

  it("错误卡：按码出固定文案，「Open your computers」只给离线 / 能力暂停 / 忙三种（SIGLA-2265）", () => {
    const tree = renderDesktop({
      kind: "error",
      toolCallId: "t1",
      code: "desktop_offline",
      name: "Studio Mac",
      lastSeenAt: null,
    });
    expect(textOf(tree)).toContain("Studio Mac is offline");
    const buttons = tree.queryAll((node) => node.type === "Button");
    expect(buttons).toHaveLength(1);
    act(() => (buttons[0]!.props["onPress"] as () => void)());
    expect(push).toHaveBeenCalledWith("/bot-computers");
  });

  it("错误卡：硬拦 / 上限 / 运维暂停不出导航", () => {
    for (const code of [
      "blocked_finance_site",
      "computer_allowance_exhausted",
      "desktop_unavailable",
    ] as const) {
      const tree = renderDesktop({
        kind: "error",
        toolCallId: code,
        code,
        name: null,
        lastSeenAt: null,
      });
      expect(byTestID(tree, `bot-desktop-error-${code}`)).not.toHaveLength(0);
      expect(tree.queryAll((node) => node.type === "Button")).toHaveLength(0);
      act(() => root?.unmount());
    }
  });
});
