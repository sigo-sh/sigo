import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import { OutcomeBrowsePositionSummary } from "./OutcomeBrowsePositionSummary";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// 行情 feed 的展示层按 rAF 合帧（node 环境没有 rAF）：用 setTimeout 驱动，settle 里一并落地。
vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) =>
  setTimeout(() => callback(performance.now()), 0),
);
vi.stubGlobal("cancelAnimationFrame", (handle: ReturnType<typeof setTimeout>) =>
  clearTimeout(handle),
);

const mocks = vi.hoisted(() => ({
  orders: [] as ReadonlyArray<unknown>,
  push: vi.fn(),
}));

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@lingui/react", () => ({
  // `<Plural>` / 插值都被 macro 展开成 `<Trans message="{count, plural, …}" values={{count}} />`，
  // 替身解这两种形态，断言才看得到真实文案。
  Trans: ({ message, values }: { message?: string; values?: Record<string, unknown> }) => {
    let out = message ?? "";
    out = out.replace(
      /\{(\w+),\s*plural,\s*one \{([^}]*)\}\s*other \{([^}]*)\}\}/g,
      (_match, key: string, one: string, other: string) => {
        const count = Number(values?.[key]);
        return (count === 1 ? one : other).replace("#", String(count));
      },
    );
    return out.replace(/\{(\w+)\}/g, (_match, key: string) => String(values?.[key] ?? ""));
  },
  useLingui: () => {
    // `msg({ message: "Value {value}" })` 的插值在 descriptor.values 里，替身要解出来。
    const translate = (value: unknown): string => {
      if (typeof value === "string") return value;
      const descriptor = value as {
        id?: string;
        message?: string;
        values?: Record<string, unknown>;
      };
      return (descriptor.message ?? descriptor.id ?? "").replace(
        /\{(\w+)\}/g,
        (_match, key: string) => String(descriptor.values?.[key] ?? ""),
      );
    };
    return { t: translate, _: translate, i18n: { locale: "en", _: translate } };
  },
}));
vi.mock("../useOutcomeOpenOrdersRead", () => ({
  useOutcomeOpenOrdersRead: () => ({ state: "ready", rows: mocks.orders, retry: undefined }),
}));
vi.mock("../../../../platform/auth/AuthGate", () => ({ useAuthedAddress: () => "0xabc" }));
vi.mock("../../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888888" }),
}));
vi.mock("../../../../ui", () => ({
  Icon: "Icon",
  Card: (props: Record<string, unknown> & { children?: unknown }) =>
    createElement("Card", props, props.children as never),
  SignedText: (props: Record<string, unknown>) => createElement("SignedText", props),
}));

/** 两个 standalone outcome（#10 / #20）的 wire meta；持仓与估值由真 hook 从余额 + ctx markPx 算出。 */
const OUTCOME_META = {
  outcomes: [10, 20].map((outcome) => ({
    outcome,
    name: `Outcome ${outcome}`,
    description: "",
    sideSpecs: [{ name: "Yes" }, { name: "No" }],
  })),
  questions: [],
};

type Balance = { coin: string; total: string; hold: string; entryNtl: string };

/** Yes 侧持仓：份额 × markPx 0.5 = 估值，估值 − entryNtl = 盈亏。 */
function yesBalance(outcome: number, value: string, pnl: string): Balance {
  const total = (Number(value) * 2).toString();
  const entryNtl = (Number(value) - Number(pnl)).toFixed(2);
  return { coin: `+${outcome * 10}`, total, hold: "0", entryNtl };
}

function byTestId(container: TestInstance, testID: string): TestInstance[] {
  return container.queryAll((element) => element.props.testID === testID);
}

async function renderSummary(balances: ReadonlyArray<Balance> = []) {
  const subscriptions = new FakeSubscriptionClient();
  const runtime = createTestOutcomeRuntime({
    subscriptions,
    info: {
      outcomeMeta: () => Promise.resolve(OUTCOME_META),
      spotClearinghouseState: () => Promise.resolve({ balances }),
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          RuntimeRegistryProvider,
          { create: () => [bindRuntime(outcomeRuntimeSlot, runtime)] },
          createElement(OutcomeBrowsePositionSummary),
        ),
      ),
    ),
  );
  await settle();
  // 实时估值走 WS：两侧 markPx 都给 0.5（Yes 估值 = 份额 × 0.5）。
  await act(async () => {
    subscriptions.push(
      "spotAssetCtxs",
      undefined,
      ["#100", "#101", "#200", "#201"].map((coin) => ({
        coin,
        markPx: "0.5",
        dayNtlVlm: "0",
        circulatingSupply: "0",
      })),
    );
    subscriptions.push("allMids", undefined, {
      mids: { "#100": "0.5", "#101": "0.5", "#200": "0.5", "#201": "0.5" },
    });
  });
  await settle();
  return renderer;
}

/** 让 `/info` 读（meta / 余额）的 promise 链与 React Query 的批量通知（setTimeout 0）都落地。 */
async function settle(): Promise<void> {
  await act(async () => {
    for (let tick = 0; tick < 10; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
}

describe("OutcomeBrowsePositionSummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.orders = [];
  });

  it("无持仓 / 挂单时不占版面", async () => {
    const renderer = await renderSummary();
    expect(byTestId(renderer.container, "outcome-browse-position-summary")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it("有持仓：行数 + 合计估值 / 盈亏，点按进 History", async () => {
    mocks.orders = [{ id: "o1" }];
    const renderer = await renderSummary([
      yesBalance(10, "40.5", "12.4"),
      yesBalance(20, "45.7", "-3.2"),
    ]);

    const [summary] = byTestId(renderer.container, "outcome-browse-position-summary");
    expect(summary).toBeDefined();
    const texts = renderer.container
      .queryAll((element) => element.type === "Text")
      .map((element) => element.children.join(""))
      .join(" | ");
    expect(texts).toContain("2 positions");
    expect(texts).toContain("1 open order");
    // 合计估值 / 盈亏由内核摘要给，壳只格式化（$86.20 / +$9.20）。
    expect(texts).toContain("$86.20");
    const [pnl] = renderer.container.queryAll((element) => element.type === "SignedText");
    expect(pnl?.props.text).toBe("+$9.20");

    await act(async () => summary?.props.onPress());
    expect(mocks.push).toHaveBeenCalledWith("/history");
    await act(async () => renderer.unmount());
  });
});
