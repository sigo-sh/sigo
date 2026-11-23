import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime, outcomeActiveStore } from "@sigla/outcome/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { OutcomeTradeSurface } from "./OutcomeTradeSurface";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  presentConvert: vi.fn(),
  convertController: undefined as unknown,
  openPicker: vi.fn(),
  push: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react", () => ({
  Trans: ({ message, id }: { message?: string; id: string }) => message ?? id,
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("../messages/group/MarketGroupCard", () => ({ MarketGroupCard: () => null }));
vi.mock("../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../platform/navigation/TabBarSpacer", () => ({ TabBarSpacer: () => null }));
vi.mock("../../platform/navigation/tabScrollToTop", () => ({
  useTabScrollToTopScrollView: () => ({ current: null }),
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#0f0" }),
}));
vi.mock("../../platform/market-picker/MarketPickerSheet", () => ({
  MarketPickerSheet: () => null,
}));
vi.mock("../../platform/market-picker/useMarketPicker", () => ({
  useMarketPicker: () => ({ controller: {}, open: mocks.openPicker }),
}));
vi.mock("../../ui", async () => ({
  ...(await vi.importActual("../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../ui/patterns/loading-panel/LoadingPanel")),
  Spinner: "Spinner",
  useSheet: () => {
    const controller = {
      present: mocks.presentConvert,
      confirm: () => undefined,
      cancel: () => undefined,
    };
    mocks.convertController = controller;
    return controller;
  },
  Button: "Button",
  FormScrollView: "View",
}));
vi.mock("./market-data/OutcomeMarketHeader", () => ({
  OutcomeMarketHeader: ({ onConvert, onChart }: { onConvert: () => void; onChart: () => void }) =>
    createElement("View", { testID: "outcome-header", onConvert, onChart }),
}));
vi.mock("./outcome/OutcomeConvertSheet", () => ({
  OutcomeConvertSheet: (props: Record<string, unknown>) =>
    createElement("View", { ...props, testID: "outcome-convert-sheet" }),
}));
vi.mock("./market-data/order-book/OutcomeOrderBookPanel", () => ({
  OutcomeOrderBookPanel: () => createElement("View", { testID: "outcome-book" }),
}));
vi.mock("./outcome/OutcomeSelectionPanel", () => ({
  OutcomeSelectionPanel: () => createElement("View", { testID: "outcome-selection" }),
}));
vi.mock("./outcome/OutcomeAccountPanel", () => ({
  OutcomeAccountPanel: () => createElement("View", { testID: "outcome-positions" }),
}));
vi.mock("./outcome/OutcomeOrderForm", () => ({
  OutcomeOrderForm: () => createElement("View", { testID: "outcome-form" }),
}));
vi.mock("./OutcomeOrderTicketContext", () => ({
  OutcomeOrderTicketProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock("./market-data/Hip4DeployerDisclaimer", () => ({
  Hip4DeployerDisclaimer: ({ venue }: { venue: string | undefined }) =>
    venue === undefined ? null : createElement("View", { testID: "hip4-disclaimer" }),
}));
vi.mock("../../platform/auth/AuthGate", () => ({ useAuthedAddress: () => undefined }));

function byTestId(container: TestInstance, testID: string): TestInstance[] {
  return container.queryAll((element) => element.props.testID === testID);
}

const budget = {
  columnBudget: 320,
  onViewportLayout: () => undefined,
  onOrderFormLayout: () => undefined,
};

/** 让 React Query 的通知批（setTimeout 0）与 WS 合帧落地。 */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/**
 * wire universe：#7「Fed cut」（plain slug `fed-cut-yes` / `fed-cut-no`）+ 第三方部署 #9「Venue」
 *（venue `acme` → slug `acme:venue-yes`）。
 */
const OUTCOME_META = {
  outcomes: [
    { outcome: 7, name: "Fed cut", description: "", sideSpecs: [{ name: "Yes" }, { name: "No" }] },
    {
      outcome: 9,
      name: "Venue",
      description: "",
      sideSpecs: [{ name: "Yes" }, { name: "No" }],
      venue: "acme",
    },
  ],
  questions: [],
};

/** `slug` = 活跃 outcome store 的值；`loading` = outcomeMeta 永不返回（universe 停在加载）。 */
async function renderSurface({
  slug = null,
  loading = false,
}: { slug?: string | null; loading?: boolean } = {}) {
  outcomeActiveStore.setState({ slug, intent: "push" });
  const runtime = createTestOutcomeRuntime({
    info: {
      outcomeMeta: loading
        ? () => new Promise<never>(() => undefined)
        : () => Promise.resolve(OUTCOME_META),
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider create={() => [bindRuntime(outcomeRuntimeSlot, runtime)]}>
          <OutcomeTradeSurface budget={budget} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await settle();
  return renderer;
}

describe("OutcomeTradeSurface", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("universe 加载中只显示加载态，不提前落到空 / 失效态", async () => {
    const renderer = await renderSurface({ slug: "fed-cut-yes", loading: true });

    expect(byTestId(renderer.container, "outcome-trade-loading")).toHaveLength(1);
    expect(byTestId(renderer.container, "outcome-trade-unknown-market")).toHaveLength(0);
    expect(byTestId(renderer.container, "outcome-order-book")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("没选过 outcome → 空态，给选币入口", async () => {
    const renderer = await renderSurface();

    expect(byTestId(renderer.container, "outcome-trade-empty")).toHaveLength(1);
    const [button] = renderer.container.queryAll((element) => element.type === "Button");
    await act(async () => button?.props.onPress());
    expect(mocks.openPicker).toHaveBeenCalledOnce();
    expect(mocks.presentConvert).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("选中的 slug 已失效 → 失效态而非残留市场", async () => {
    const renderer = await renderSurface({ slug: "gone-yes" });

    expect(byTestId(renderer.container, "outcome-trade-unknown-market")).toHaveLength(1);
    expect(byTestId(renderer.container, "trade-surface-outcome")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("有效市场 → 头 + 盘口 + 结果 / 侧选择 + 下单表单", async () => {
    const renderer = await renderSurface({ slug: "fed-cut-yes" });

    const primary = byTestId(renderer.container, "outcome-trade-primary")[0];
    expect(byTestId(renderer.container, "outcome-header")).toHaveLength(1);
    expect(primary && byTestId(primary, "outcome-book")).toHaveLength(1);
    expect(primary && byTestId(primary, "outcome-selection")).toHaveLength(1);
    expect(primary && byTestId(primary, "outcome-form")).toHaveLength(1);
    expect(byTestId(renderer.container, "outcome-positions")).toHaveLength(1);
    expect(byTestId(renderer.container, "hip4-disclaimer")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("行情头 Convert 入口呈现本面自持的 Convert 抽屉，不依赖下单表单", async () => {
    const renderer = await renderSurface({ slug: "fed-cut-yes" });

    const [convert] = byTestId(renderer.container, "outcome-convert-sheet");
    expect(convert?.props.controller).toBe(mocks.convertController);
    // 抽屉拿的就是当前活跃市场（真 hook 由 slug 解析出的读模型）。
    expect(convert?.props.market).toMatchObject({ slug: "fed-cut-yes", side: "yes" });
    const [header] = byTestId(renderer.container, "outcome-header");
    await act(async () => header?.props.onConvert());
    expect(mocks.presentConvert).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("行情头看图键进当前结果 / 侧的 Outcome 完整详情（slug 保留所选侧）", async () => {
    const renderer = await renderSurface({ slug: "fed-cut-no" });

    const [header] = byTestId(renderer.container, "outcome-header");
    await act(async () => header?.props.onChart());
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/market/[...coin]",
      params: { coin: ["fed-cut-no"] },
    });
    await act(async () => renderer.unmount());
  });

  it("带 Venue 的第三方部署市场 → 挂 HIP-4 免责声明（阻断式，确认前不放行）", async () => {
    const renderer = await renderSurface({ slug: "acme:venue-yes" });

    expect(byTestId(renderer.container, "hip4-disclaimer")).toHaveLength(1);
    await act(async () => renderer.unmount());
  });
});
