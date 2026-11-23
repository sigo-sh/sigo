// 交易页 Strategy 面：算法单（TWAP、Chase）的排列与空态；以及之后的实盘策略部署行（SIGLA-2055，稿 `mobile-trade-perp` 的
// bottomTab=strategy：币、方向、Live、策略名 · 版本，点进部署页；空仓不画方向；只有实盘部署时不出空态）。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { PortfolioTwapActiveRow } from "@sigla/portfolio";
import type { ActiveLiveDeployment } from "@sigla/strategy";

import { StrategySection } from "./StrategySection";
import type { ActiveChase } from "./useActiveChases";

const mocks = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@lingui/react/macro", () => ({ Trans: "Trans" }));
vi.mock("@lingui/react", () => ({
  Trans: "Trans",
  useLingui: () => {
    const translate = (
      d: { message?: string; id?: string; values?: Record<string, unknown> } | string,
    ) =>
      typeof d === "string"
        ? d
        : (d.message ?? d.id ?? "").replace(/\{(\w+)\}/g, (_, key: string) =>
            String(d.values?.[key] ?? ""),
          );
    return { _: translate, i18n: { _: translate, locale: "en-US" }, t: translate };
  },
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888" }),
}));
vi.mock("../../ui", () => ({ Tag: "Tag", Icon: "Icon" }));
vi.mock("./positions/TwapCard", () => ({ TwapCardRow: "TwapCardRow" }));
vi.mock("./positions/ChaseCard", () => ({ ChaseCardRow: "ChaseCardRow" }));

const feedback = {
  cancelOrder: vi.fn(),
  cancelAllOrders: vi.fn(),
  terminateTwap: vi.fn(),
  terminateChase: vi.fn(),
};
const terminateActionFor = Object.assign(vi.fn(), {
  pendingTwapId: undefined as number | undefined,
});

function strategyRow(coin: string, twapId: number): PortfolioTwapActiveRow {
  return {
    id: String(twapId),
    type: "perps",
    side: "buy",
    marketKey: `perp:${coin}`,
    marketLabel: coin,
    twap: { coin, twapId } as unknown as PortfolioTwapActiveRow["twap"],
    market: { kind: "perp", market: undefined },
  } as unknown as PortfolioTwapActiveRow;
}

function chase(chaseId: string): ActiveChase {
  return {
    session: { chaseId, market: { marketType: "perp", coin: "BTC" } },
  } as unknown as ActiveChase;
}

function renderSection(props: {
  twapRows: ReadonlyArray<PortfolioTwapActiveRow>;
  chases: ReadonlyArray<ActiveChase>;
}) {
  const renderer = createRoot();
  act(() =>
    renderer.render(
      createElement(StrategySection, {
        ...props,
        address: undefined,
        terminateActionFor,
        feedback,
      }),
    ),
  );
  const section = renderer.container.queryAll(
    (element) => element.props.testID === "trade-strategy-section",
  )[0];
  return { renderer, section };
}

describe("StrategySection", () => {
  it("多张策略卡按内容撑高，不把列表限制为 flex-1", () => {
    const { renderer, section } = renderSection({
      twapRows: [strategyRow("ETH", 1), strategyRow("BTC", 2)],
      chases: [],
    });
    expect(section?.props.className).toBeUndefined();
    expect(section?.children).toHaveLength(2);
    renderer.unmount();
  });

  it("活跃 Chase 与 TWAP 同列，TWAP 在前、Chase 在后", () => {
    const { renderer, section } = renderSection({
      twapRows: [strategyRow("ETH", 1)],
      chases: [chase("c-1"), chase("c-2")],
    });
    const kinds = section?.children.map((child) =>
      typeof child === "string" ? child : child.type,
    );
    expect(kinds).toEqual(["TwapCardRow", "ChaseCardRow", "ChaseCardRow"]);
    // 末行只在整列最后一张卡上：TWAP 后面还跟着 Chase，故不是末行。
    const lastFlags = section?.children.map((child) =>
      typeof child === "string" ? undefined : child.props.last,
    );
    expect(lastFlags).toEqual([false, false, true]);
    renderer.unmount();
  });

  it("只有 Chase 时不出空态", () => {
    const { renderer, section } = renderSection({ twapRows: [], chases: [chase("c-1")] });
    expect(section?.props.className).toBeUndefined();
    expect(section?.children).toHaveLength(1);
    renderer.unmount();
  });
});

const live = (overrides: Partial<ActiveLiveDeployment>): ActiveLiveDeployment => ({
  deploymentId: "d-1",
  scriptId: "s-1",
  coin: "BTC",
  direction: "long",
  scriptName: "RSI Dip Buyer",
  versionNumber: 3,
  ...overrides,
});

async function renderLive(liveDeployments: readonly ActiveLiveDeployment[]) {
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  await act(async () =>
    renderer.render(
      createElement(StrategySection, {
        twapRows: [],
        chases: [],
        liveDeployments,
        address: undefined,
        terminateActionFor,
        feedback,
      }),
    ),
  );
  return renderer;
}

const byTestId = (root: TestInstance, testID: string) =>
  root.queryAll((element) => element.props.testID === testID);

const texts = (node: TestInstance): string[] =>
  node.children.flatMap((child) => (typeof child === "string" ? [child] : texts(child)));

describe("StrategySection：实盘部署行（SIGLA-2055）", () => {
  it("币、方向、Live、策略名 · 版本；点进部署页", async () => {
    const renderer = await renderLive([live({})]);

    const [row] = byTestId(renderer.container, "trade-live-deployment-d-1");
    expect(row).toBeDefined();
    expect(texts(row!)).toEqual(["BTC-USDC", "Long", "Live", "RSI Dip Buyer · v3"]);
    expect(row!.props.accessibilityLabel).toBe("RSI Dip Buyer, live on BTC");
    await act(async () => row!.props.onPress());
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/strategy-deployment",
      params: { id: "d-1" },
    });
  });

  it("空仓不画方向；只有实盘部署时不出空态", async () => {
    const renderer = await renderLive([
      live({ deploymentId: "d-2", coin: "ETH", direction: null }),
    ]);

    const [row] = byTestId(renderer.container, "trade-live-deployment-d-2");
    expect(texts(row!)).toEqual(["ETH-USDC", "Live", "RSI Dip Buyer · v3"]);
    expect(texts(renderer.container)).not.toContain("No active strategies");
  });
});
