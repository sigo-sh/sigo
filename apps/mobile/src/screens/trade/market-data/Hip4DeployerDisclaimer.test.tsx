import { act } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Storage } from "expo-sqlite/kv-store";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_PERP_COIN } from "@sigla/perps/testing";

import { Hip4DeployerDisclaimer } from "./Hip4DeployerDisclaimer";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mocks = vi.hoisted(() => ({ selectTradeTarget: vi.fn() }));
vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Modal: "Modal",
  Linking: { openURL: vi.fn() },
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ scrim: "#000" }),
}));
vi.mock("../../../platform/market-picker/tradeTarget", () => ({
  useTradeTargetSelection: () => ({ open: vi.fn(), select: mocks.selectTradeTarget }),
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

const KEY = "sigla.outcome.hip4-disclaimer-acknowledged.v1:acme";
const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });
const views: ReturnType<typeof createRoot>[] = [];

async function paint(venue: string | undefined, waitForModal = false, onDecline?: () => void) {
  const view = createRoot({ textComponentTypes: ["Text"] });
  views.push(view);
  await act(async () =>
    view.render(
      <I18nProvider i18n={i18n}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <Hip4DeployerDisclaimer venue={venue} onDecline={onDecline} />
        </QueryClientProvider>
      </I18nProvider>,
    ),
  );
  if (waitForModal)
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(byID(view, "hip4-deployer-disclaimer")).toHaveLength(1);
    });
  await act(async () => undefined);
  return view;
}
const byID = (view: ReturnType<typeof createRoot>, id: string) =>
  view.container.queryAll((node) => node.props.testID === id);

beforeEach(async () => {
  for (const key of await Storage.getAllKeys()) await Storage.removeItem(key);
  mocks.selectTradeTarget.mockReset();
});
afterEach(async () => {
  for (const view of views.splice(0)) await act(async () => view.unmount());
});

describe("原生 HIP-4 Deployer Disclaimer", () => {
  it("无 Venue（协议自发）不弹", async () => {
    expect(byID(await paint(undefined), "hip4-deployer-disclaimer")).toHaveLength(0);
  });

  it("带 Venue 且未确认：弹出，Confirm 未勾选禁用；勾选确认后写该 deployer 的 key，冷启不再弹", async () => {
    const first = await paint("acme", true);
    expect(byID(first, "hip4-deployer-disclaimer")).toHaveLength(1);
    expect(byID(first, "hip4-disclaimer-confirm")[0]?.props.disabled).toBe(true);

    await act(async () => byID(first, "hip4-disclaimer-accept")[0]?.props.onPress());
    await act(async () => byID(first, "hip4-disclaimer-confirm")[0]?.props.onPress());
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(byID(first, "hip4-deployer-disclaimer")).toHaveLength(0);
    });
    expect(await Storage.getItem(KEY)).toBe("true");

    expect(byID(await paint("acme"), "hip4-deployer-disclaimer")).toHaveLength(0);
    // 另一个 deployer 仍是首次进入 → 照常弹。
    expect(byID(await paint("beta", true), "hip4-deployer-disclaimer")).toHaveLength(1);
    expect(await Storage.getItem("sigla.outcome.hip4-disclaimer-acknowledged.v1:beta")).toBeNull();
    expect(await Storage.getItem(KEY)).toBe("true");
  });

  it("onDecline：先收起弹窗，再把离开动作交给宿主（页面切走时不残留遮罩）", async () => {
    const onDecline = vi.fn();
    const view = await paint("acme", true, onDecline);
    await act(async () => byID(view, "hip4-disclaimer-back")[0]?.props.onPress());

    expect(onDecline).toHaveBeenCalledOnce();
    expect(byID(view, "hip4-deployer-disclaimer")).toHaveLength(0);
    expect(mocks.selectTradeTarget).not.toHaveBeenCalled();
    expect(await Storage.getItem(KEY)).toBeNull();
  });

  it("返回回到默认永续市场且不写确认", async () => {
    const view = await paint("acme", true);
    await act(async () => byID(view, "hip4-disclaimer-back")[0]?.props.onPress());

    expect(mocks.selectTradeTarget).toHaveBeenCalledWith({
      kind: "perp",
      locator: DEFAULT_PERP_COIN,
    });
    expect(await Storage.getItem(KEY)).toBeNull();
  });
});
