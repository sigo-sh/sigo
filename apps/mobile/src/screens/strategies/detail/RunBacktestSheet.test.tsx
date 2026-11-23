// 回测配置 sheet（稿 `mobile-strategy-sheet-run-config`；2026-11-18 Codex 审查修正，同 web BacktestConfig）：
// - 初始资金按 BigNumber 判大于 0，「0.00」也拦下。
// - 选 All 时要等可回测区间回来才能跑，不拿 1Y 顶替；回来后按区间起止提交。
import { act, createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import {
  strategyRuntimeSlot,
  type BacktestableRange,
  type QuotaUsage,
  type StrategyVersionSummary,
} from "@sigla/strategy";
import { createTestStrategyOwnerSession, createTestStrategyRuntime } from "@sigla/strategy/testing";

import { RunBacktestSheet, type RunBacktestSubject } from "./RunBacktestSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  run: vi.fn(),
  available: undefined as { from: number; to: number } | undefined,
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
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
    useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }),
  };
});
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => new Proxy({}, { get: () => "#000" }),
}));
vi.mock("../StrategyInfo", () => ({
  InfoButton: "InfoButton",
  SectionHeader: ({ title }: { title: string }) => createElement("SectionHeader", { title }),
  StrategyInfoSheet: "StrategyInfoSheet",
}));
vi.mock("../../../ui", () => {
  const passthrough = (name: string) =>
    function Passthrough({ children, ...props }: { children?: ReactNode }) {
      return createElement(name, props, children);
    };
  return {
    Button: passthrough("Button"),
    Callout: passthrough("Callout"),
    Card: passthrough("Card"),
    Field: "Field",
    FieldError: passthrough("FieldError"),
    Icon: "Icon",
    Segmented: "Segmented",
    SettingsRow: "SettingsRow",
    Sheet: passthrough("Sheet"),
    SheetHeader: "SheetHeader",
    SheetScrollView: passthrough("SheetScrollView"),
    Toggle: "Toggle",
    useSheetWith: () => ({ present: vi.fn(), controller: {}, subject: null }),
  };
});

const SUBJECT: RunBacktestSubject = {
  scriptName: "BTC trend",
  version: { id: "v1", number: 1, params: [] } as unknown as StrategyVersionSummary,
  lastConfig: null,
};

const QUOTA = {
  backtests: { limit: 10, used: 0 },
  deployments: { active: 0, limit: 10 },
  liveEnabled: false,
} as unknown as QuotaUsage;

/**
 * 真 hook 跑在 fake runtime 上（ADR-0323 §5）：市场列表走 fake perps runtime；可回测区间 / 额度 / 跑回测走假 strategy
 * Worker 端点（`mocks.available` 为 undefined = 区间读永不落定）。渲染后让查询落定几拍。
 */
async function mount(): Promise<TestInstance> {
  const strategy = createTestStrategyRuntime({
    api: {
      getBacktestableRange: (coin, interval) => {
        const available = mocks.available;
        return available === undefined
          ? new Promise<never>(() => undefined)
          : Promise.resolve({ ...available, coin, interval, funding: null } as BacktestableRange);
      },
      getQuota: () => Promise.resolve(QUOTA),
      runBacktest: mocks.run,
    },
  });
  const perps = createTestPerpsRuntime({ markets: [{ coin: "BTC", maxLeverage: 40 }] });
  const renderer = createRoot({
    textComponentTypes: ["Text", "Button", "Callout", "FieldError"],
  });
  const sheet = { subject: SUBJECT, controller: { confirm: vi.fn(), cancel: vi.fn() } } as never;
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={new QueryClient()}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(perpsRuntimeSlot, perps),
            bindRuntime(strategyRuntimeSlot, strategy),
          ]}
        >
          <RunBacktestSheet
            sheet={sheet}
            session={createTestStrategyOwnerSession()}
            demand={ACTIVE_MARKET_DATA_DEMAND}
          />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  for (let tick = 0; tick < 5; tick += 1) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  return renderer.container;
}

const byTestID = (root: TestInstance, testID: string) => {
  const [node] = root.queryAll((item) => item.props.testID === testID);
  if (node === undefined) throw new Error(`没找到 ${testID}`);
  return node;
};

const change = (root: TestInstance, testID: string, handler: string, value: string) =>
  act(() => (byTestID(root, testID).props[handler] as (value: string) => void)(value));

const submit = (root: TestInstance) => byTestID(root, "run-backtest-submit");

beforeEach(() => {
  mocks.run.mockReset();
  mocks.run.mockResolvedValue({ backtest: { id: "bt1" } });
  mocks.available = { from: Date.UTC(2024, 0, 1), to: Date.UTC(2026, 10, 1) };
});

describe("初始资金", () => {
  it("0.00 / 0.0 被拦下，正数可跑", async () => {
    const root = await mount();
    for (const value of ["0.00", "0.0", "0"]) {
      change(root, "run-backtest-capital", "onChangeText", value);
      expect(submit(root).props.disabled).toBe(true);
      expect(root.queryAll((node) => node.type === "FieldError")).toHaveLength(1);
    }
    change(root, "run-backtest-capital", "onChangeText", "100.5");
    expect(submit(root).props.disabled).toBe(false);
  });
});

describe("区间选 All", () => {
  it("可回测区间还没回来：Run 置灰，点了也不提交", async () => {
    mocks.available = undefined;
    const root = await mount();
    change(root, "run-backtest-range", "onChange", "All");
    expect(submit(root).props.disabled).toBe(true);
    act(() => (submit(root).props.onPress as () => void)());
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("区间回来后按起止提交，不拿 1Y 顶替", async () => {
    const root = await mount();
    change(root, "run-backtest-range", "onChange", "All");
    expect(submit(root).props.disabled).toBe(false);
    await act(async () => {
      (submit(root).props.onPress as () => void)();
      await Promise.resolve();
    });
    expect(mocks.run).toHaveBeenCalledTimes(1);
    const input = mocks.run.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(input.from).toBe(mocks.available?.from);
    expect(input.to).toBe(mocks.available?.to);
    expect(input).not.toHaveProperty("lookback");
  });
});
