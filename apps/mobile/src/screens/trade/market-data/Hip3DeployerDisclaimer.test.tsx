import { act, createElement } from "react";
import { Linking } from "react-native";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Storage } from "expo-sqlite/kv-store";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useActiveCoin } from "@sigla/perps";
import { HIP3_DISCLAIMER_STORAGE_KEY, selectPerpMarket } from "@sigla/perps/shell";
import { DEFAULT_PERP_COIN, PerpMarket } from "@sigla/perps/testing";

import { Hip3DeployerDisclaimer } from "./Hip3DeployerDisclaimer";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mocks = vi.hoisted(() => ({ openURL: vi.fn() }));
vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Modal: "Modal",
  Linking: { openURL: mocks.openURL },
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ scrim: "#000" }),
}));
vi.mock("../../../ui", async () => {
  const { createElement } = await import("react");
  return {
    Button: ({ children, ...props }: { children: string }) =>
      createElement("Pressable", props, createElement("Text", null, children)),
    Card: "View",
    Checkbox: "View",
  };
});

/** 真活跃市场 store 的探针：把当前活跃 coin 与写口挂到宿主元素 props 上，用例从树里读。 */
function ActiveMarketProbe() {
  return createElement("ActiveMarketProbe", {
    coin: useActiveCoin(),
    select: selectPerpMarket,
  });
}
function activeMarket(view: ReturnType<typeof createRoot>): {
  readonly coin: string | null;
  readonly select: (coin: string) => void;
} {
  const probe = view.container.queryAll((node) => node.type === "ActiveMarketProbe")[0];
  if (!probe) throw new Error("missing ActiveMarketProbe");
  return probe.props as { coin: string | null; select: (coin: string) => void };
}
function market(coin: string, perpDex: string | null) {
  return new PerpMarket({
    coin,
    perpDex,
    assetIndex: 100000,
    szDecimals: 3,
    maxLeverage: 10,
    onlyIsolated: false,
    isDelisted: false,
  });
}
const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });
const views: ReturnType<typeof createRoot>[] = [];
async function paint(target: PerpMarket, waitForModal = true) {
  const view = createRoot({ textComponentTypes: ["Text"] });
  views.push(view);
  await act(async () =>
    view.render(
      <I18nProvider i18n={i18n}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <ActiveMarketProbe />
          <Hip3DeployerDisclaimer market={target} />
        </QueryClientProvider>
      </I18nProvider>,
    ),
  );
  if (waitForModal && !target.isMainDex)
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(byID(view, "hip3-deployer-disclaimer")).toHaveLength(1);
    });
  return view;
}
function byID(view: ReturnType<typeof createRoot>, id: string) {
  return view.container.queryAll((node) => node.props.testID === id);
}
beforeEach(async () => {
  for (const key of await Storage.getAllKeys()) await Storage.removeItem(key);
  mocks.openURL.mockReset();
});
afterEach(async () => {
  for (const view of views.splice(0)) await act(async () => view.unmount());
  vi.restoreAllMocks();
});

describe("原生 HIP-3 Deployer Disclaimer", () => {
  it("主 DEX 不弹", async () => {
    expect(byID(await paint(market("ETH", null)), "hip3-deployer-disclaimer")).toHaveLength(0);
  });

  it("HIP-3 市场未确认时弹出，Confirm 未勾选禁用，勾选确认后写全局 key、冷启与换 dex 都不再弹", async () => {
    const target = market("xyz:TSLA", "xyz");
    const first = await paint(target);
    expect(byID(first, "hip3-deployer-disclaimer")).toHaveLength(1);
    expect(byID(first, "hip3-disclaimer-confirm")[0]?.props.disabled).toBe(true);

    await act(async () => byID(first, "hip3-disclaimer-accept")[0]?.props.onPress());
    expect(byID(first, "hip3-disclaimer-confirm")[0]?.props.disabled).toBe(false);
    await act(async () => byID(first, "hip3-disclaimer-confirm")[0]?.props.onPress());
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(byID(first, "hip3-deployer-disclaimer")).toHaveLength(0);
    });
    expect(await Storage.getItem(HIP3_DISCLAIMER_STORAGE_KEY)).toBe("true");

    const restarted = await paint(target, false);
    await act(async () => undefined);
    expect(byID(restarted, "hip3-deployer-disclaimer")).toHaveLength(0);
    const other = await paint(market("ez:ETH", "ez"), false);
    await act(async () => undefined);
    expect(byID(other, "hip3-deployer-disclaimer")).toHaveLength(0);
  });

  it("返回回到主 DEX 默认市场且不写确认；documentation 链接走 deployerDocsUrl", async () => {
    const view = await paint(market("xyz:TSLA", "xyz"));
    act(() => activeMarket(view).select("xyz:TSLA"));
    expect(activeMarket(view).coin).toBe("xyz:TSLA");
    await act(async () => byID(view, "hip3-disclaimer-back")[0]?.props.onPress());
    expect(activeMarket(view).coin).toBe(DEFAULT_PERP_COIN);
    expect(await Storage.getItem(HIP3_DISCLAIMER_STORAGE_KEY)).toBeNull();

    const docs = view.container.queryAll((node) => node.props.accessibilityRole === "link")[0];
    await act(async () => docs?.props.onPress());
    expect(Linking.openURL).toHaveBeenCalledWith(
      "https://docs.trade.xyz/consolidated-resources/specification-index",
    );
  });
});
