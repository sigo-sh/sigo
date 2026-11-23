import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { DEFAULT_PERP_COIN } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { OutcomeLocatorScreen } from "./OutcomeLocatorScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  calls: [] as string[],
  detailProps: null as null | {
    initial: { outcomeId: number; side: string };
  },
}));

/** standalone outcome #7「Fed cuts?」：plain 名字 → slug `fed-cuts-yes` / `fed-cuts-no`，coin `#70` / `#71`。 */
const OUTCOME_META = {
  outcomes: [
    {
      outcome: 7,
      name: "Fed cuts?",
      description: "",
      sideSpecs: [{ name: "Yes" }, { name: "No" }],
    },
  ],
  questions: [],
};

vi.mock("react-native", () => ({ View: "View", Text: "Text", ScrollView: "ScrollView" }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: { message?: string; id: string } | string) =>
      typeof message === "string" ? message : (message.message ?? message.id),
  }),
}));
vi.mock("../../ui", () => ({ Screen: "Screen", Header: () => null }));
vi.mock("../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: true, data: true }),
}));
vi.mock("./OutcomeDetailScreen", () => ({
  OutcomeDetailScreen: (
    props: NonNullable<typeof mocks.detailProps> & { card: { title: string } },
  ) => {
    mocks.calls.push(`detail:${props.card.title}`);
    mocks.detailProps = props;
    return null;
  },
}));
vi.mock("./market-redirect/OpenTradeSurface", () => ({
  OpenTradeSurface: ({ target }: { target: { kind: string; locator: string } }) => {
    mocks.calls.push(`trade:${target.kind}:${target.locator}`);
    return null;
  },
}));

/** 让 React Query 的通知批（setTimeout 0）与 WS 合帧落地。 */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

/** `meta` 缺省 = universe 一直加载中（outcomeMeta 永不返回）。 */
async function renderScreen(locator: string, meta?: typeof OUTCOME_META): Promise<void> {
  const runtime = createTestOutcomeRuntime({
    info:
      meta === undefined
        ? { outcomeMeta: () => new Promise<never>(() => undefined) }
        : { outcomeMeta: () => Promise.resolve(meta) },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider create={() => [bindRuntime(outcomeRuntimeSlot, runtime)]}>
          <OutcomeLocatorScreen locator={locator} />
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await settle();
  await act(async () => renderer.unmount());
}

describe("OutcomeLocatorScreen —— outcome 定位串落地（ADR-0180 §4）", () => {
  beforeEach(() => {
    mocks.calls.length = 0;
    mocks.detailProps = null;
  });

  it("解析到 → 完整详情，定位串的结果与侧作为初始选择，不写交易 store", async () => {
    await renderScreen("fed-cuts-no", OUTCOME_META);
    expect(mocks.calls).toEqual(["detail:Fed cuts?"]);
    expect(mocks.detailProps?.initial).toEqual({ outcomeId: 7, side: "no" });
  });

  it("raw outcome coin（通知 / 旧链接）同样落到对应结果与侧", async () => {
    await renderScreen("#71", OUTCOME_META);
    expect(mocks.calls).toEqual(["detail:Fed cuts?"]);
    expect(mocks.detailProps?.initial).toEqual({ outcomeId: 7, side: "no" });
  });

  it("universe 加载中不解析、不回落", async () => {
    await renderScreen("fed-cuts-yes");
    expect(mocks.calls).toEqual([]);
  });

  it("查不到 → 回落默认 perp 进 Trade", async () => {
    await renderScreen("gone-yes", OUTCOME_META);
    expect(mocks.calls).toEqual([`trade:perp:${DEFAULT_PERP_COIN}`]);
  });

  it("市场已全部结算下架（universe 里查不到）→ 同样回落默认 perp", async () => {
    await renderScreen("#103950", { outcomes: [], questions: [] });
    expect(mocks.calls).toEqual([`trade:perp:${DEFAULT_PERP_COIN}`]);
  });
});
