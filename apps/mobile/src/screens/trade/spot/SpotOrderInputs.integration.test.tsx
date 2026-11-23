import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { expect, it, vi } from "vitest";

import { AccountSessionProvider, type AccountContextValue } from "@sigla/account";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, createInfoClient, NetworkConfig } from "@sigla/shared-kernel";
import {
  createTestPlatformRuntime,
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";
import { SpotRuntimeProvider, useSpotOrderTicketSelection } from "@sigla/spot";
import { seedSpotOrderDraft, SpotMarket } from "@sigla/spot/testing";

import { useSpotOrderTicketContext } from "../spotOrderTicketContext";
import { SpotOrderInputs } from "./SpotOrderInputs";
import { SpotOrderTicketProvider } from "./SpotOrderTicketProvider";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const rendered = vi.hoisted(() => vi.fn());
// 浮动 label 的 CSS transitions 载体（ADR-0136 决策 2）——真身在 jsdom 下 import 即炸。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
  Pressable: "Pressable",
  TextInput: (props: Record<string, unknown>) => {
    rendered(props.testID);
    return createElement("TextInput", props);
  },
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ mutedForeground: "gray", text3: "gray" }),
}));
vi.mock("../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../ui/foundation/radius")),
  ...(await vi.importActual("../../../ui/patterns/field/Field")),
  ...(await vi.importActual("../../../ui/infra/sheet/useSheet")),
  // 只做输入回显断言：自持的单位 sheet 不渲染。
  Sheet: () => null,
  PercentSlider: (props: Record<string, unknown>) => createElement("PercentSlider", props),
  SheetHeader: () => null,
  // 本文件只验输入回显，替身把 Button 降成 Pressable。Best 自己就是 Pressable。
  Button: ({
    children,
    onPress,
    testID,
    disabled,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
    disabled?: boolean;
  }) =>
    createElement(
      "Pressable",
      { onPress, testID, disabled },
      createElement("Text", null, children),
    ),
}));
vi.mock("@sigla/trade-settings", () => ({ useMaxSlippageBps: () => 50 }));
function linguiMock() {
  const translate = (message: string | { message?: string; id?: string }) =>
    typeof message === "string" ? message : (message.message ?? message.id ?? "");
  return {
    Trans: ({ children }: { children?: ReactNode }) => children ?? null,
    useLingui: () => ({ _: translate, i18n: { _: translate }, t: translate }),
  };
}
vi.mock("@lingui/react", linguiMock);
vi.mock("@lingui/react/macro", linguiMock);
const noop = async () => undefined;
const auth: AccountContextValue = {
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
};

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 150,
  wsCoin: "@150",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000002",
  isCanonical: false,
  isStrict: false,
});

function QuoteConsumer() {
  const ticket = useSpotOrderTicketContext();
  const quote = useSpotOrderTicketSelection(ticket, ({ fields }) =>
    fields.availableQuote.toFixed(),
  );
  const mid = useSpotOrderTicketSelection(ticket, ({ fields }) => fields.mid);
  const sizeRatio = useSpotOrderTicketSelection(ticket, ({ fields }) => fields.sizeRatio);
  return createElement("Readout", { quote, mid, sizeRatio, ticket });
}
/** 真 spot runtime + 真票据 Provider + 真输入段；行情 / 余额走 FakeSubscriptionClient 与替身 fetch。 */
async function mountSpotTicket() {
  seedSpotOrderDraft({ orderType: "limit", orderBasis: "size" });
  const address = asAddress("0x1111111111111111111111111111111111111111");
  const balances = [
    { coin: "USDC", token: 0, total: "1000", hold: "0", entryNtl: "0" },
    { coin: "HYPE", token: 150, total: "10", hold: "0", entryNtl: "0" },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: unknown, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as { type: string };
      if (request.type === "spotClearinghouseState") return Response.json({ balances });
      if (request.type === "l2Book")
        return Response.json({ coin: "@150", time: 1, levels: [[], []] });
      return Response.json(null);
    }),
  );
  const sdk = new FakeSubscriptionClient();
  const network = new NetworkConfig(null);
  network.switchNetwork("testnet");
  const deps = {
    infoClient: createInfoClient(network),
    ...sdk.realtime(),
    network: "testnet" as const,
    orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
    isOnline: () => true,
  };
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text", "AnimatedText"] });
  const unmount = async () => {
    await act(async () => renderer.unmount());
    query.clear();
    vi.unstubAllGlobals();
  };
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={query}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            // 费率读的是 perps 的 `userFees`、追价计数也读 perps：与输入回显语义无关，
            // 绑一份空 fake perps runtime 跑真 hook（费率未摆 = 无数据）。
            bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime()),
          ]}
        >
          <AccountSessionProvider value={auth}>
            <SpotRuntimeProvider deps={deps}>
              <SpotOrderTicketProvider market={market} address={address}>
                <SpotOrderInputs market={market} />
                <QuoteConsumer />
              </SpotOrderTicketProvider>
            </SpotRuntimeProvider>
          </AccountSessionProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  const input = (id: string) =>
    renderer.container.queryAll(
      (node) => node.type === "TextInput" && node.props.testID === id,
    )[0]!;
  const slider = () => renderer.container.queryAll((node) => node.type === "PercentSlider")[0]!;
  const readout = () => renderer.container.queryAll((node) => node.type === "Readout")[0]!;
  return { address, sdk, balances, renderer, input, slider, readout, unmount };
}

it("真实原生 Price/Size 各自回显，当前行情和其它资产变化不推动输入；余额消费者仍更新", async () => {
  const ticket = await mountSpotTicket();
  const { address, sdk, balances, renderer, input, readout } = ticket;
  try {
    await act(async () => input("spot-price-input").props.onChangeText("25"));
    await act(async () => input("spot-size-input").props.onChangeText("1"));
    expect(input("spot-price-input").props.value).toBe("25");
    expect(input("spot-size-input").props.value).toBe("1");
    rendered.mockClear();
    await act(async () => {
      sdk.push("allMids", {}, { mids: { "@150": "30", "@999": "123" } });
      sdk.push(
        "spotState",
        { user: address },
        {
          user: address,
          spotState: {
            balances: [
              ...balances,
              { coin: "OTHER", token: 999, total: "200", hold: "0", entryNtl: "10" },
            ],
          },
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(rendered).not.toHaveBeenCalled();
    expect(renderer.container.queryAll((node) => node.type === "Readout")[0]?.props).toMatchObject({
      mid: "30",
      quote: "1000",
    });
    await act(async () => {
      sdk.push(
        "spotState",
        { user: address },
        { user: address, spotState: { balances: [{ ...balances[0], total: "900" }, balances[1]] } },
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(renderer.container.queryAll((node) => node.type === "Readout")[0]?.props.quote).toBe(
      "900",
    );
    expect(rendered).not.toHaveBeenCalled();
    await act(async () => input("spot-size-input").props.onChangeText("2"));
    expect(input("spot-size-input").props.value).toBe("2");
    expect(rendered.mock.calls.map(([id]) => id)).not.toContain("spot-price-input");
    const slider = ticket.slider();
    expect(slider.props.interactionIdentity).toBe(JSON.stringify([address, "@150"]));
    expect(slider.props.interactionIdentity).not.toBe(readout().props.ticket);
    let accepted: boolean | undefined;
    await act(async () => {
      accepted = slider.props.onChange(50);
    });
    expect(accepted).toBe(true);
    expect(readout().props.sizeRatio).toBe(50);
    expect(input("spot-size-input").props.value).not.toBe("2");
  } finally {
    await ticket.unmount();
  }
});

// SIGLA-817 / SIGLA-819：现货 Size 框的百分比显示与永续同形——真内核把 0% 映射成空串，
// 框按「当前档输入为空」这一条判据退态。滑块是替身（手势归 ui/primitives/percent-slider/PercentSlider.test.tsx），
// 直接调它的 `onChange` 即「受理一次拖拽」。
it("拖滑块后 Size 框印百分比；0% 即清空，拖回非 0 重新印；切方向按新分母重算；聚焦即清空退态", async () => {
  const ticket = await mountSpotTicket();
  const { input, slider, readout } = ticket;
  const sizeField = () => input("spot-size-input");
  // 本文件的 lingui 替身不做插值，数量态读屏名按 message 原文断言。
  const amountLabel = "Spot order size in {unit}";
  try {
    // 限价买单按价格换算数量：1000 USDC 可用，价 25。
    await act(async () => input("spot-price-input").props.onChangeText("25"));

    await act(async () => void slider().props.onChange(20));
    expect(sizeField().props.value).toBe("20%");
    expect(sizeField().props.accessibilityLabel).toBe("Size percent");

    await act(async () => void slider().props.onChange(0));
    expect(sizeField().props.value).toBe("");
    expect(sizeField().props.accessibilityLabel).toBe(amountLabel);

    await act(async () => void slider().props.onChange(20));
    expect(sizeField().props.value).toBe("20%");

    // 20% × 1000 / 25 = 8 HYPE；切到卖出后分母换成 10 HYPE 可用 ⇒ 80%，量不变、不退态。
    await act(
      async () => void readout().props.ticket.dispatch({ type: "chooseSide", side: "sell" }),
    );
    expect(sizeField().props.value).toBe("80%");

    await act(async () => sizeField().props.onFocus());
    expect(sizeField().props.value).toBe("");
    expect(sizeField().props.accessibilityLabel).toBe(amountLabel);
    expect(readout().props.sizeRatio).toBe(0);

    // 数量态聚焦不清空——那是在改已有数量。
    await act(async () => sizeField().props.onChangeText("2"));
    await act(async () => sizeField().props.onFocus());
    expect(sizeField().props.value).toBe("2");
  } finally {
    await ticket.unmount();
  }
});
