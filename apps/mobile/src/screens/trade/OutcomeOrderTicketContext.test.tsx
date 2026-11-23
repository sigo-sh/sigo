import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AccountSessionProvider, type AccountContextValue } from "@sigla/account";
import { outcomeRuntimeSlot, type ActiveOutcomeMarket } from "@sigla/outcome";
import {
  createTestOutcomeRuntime,
  OUTCOME_MIN_NOTIONAL,
  OUTCOME_SZ_DECIMALS,
  OutcomeMarket,
  outcomeOrderDraftTestDriver,
  seedOutcomeOrderDraft,
} from "@sigla/outcome/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import {
  claimPendingOutcomeDirection,
  setPendingOutcomeDirection,
} from "../../platform/market-picker/outcomeTradeIntent";
import { OutcomeOrderTicketProvider } from "./OutcomeOrderTicketContext";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ display: true }));

vi.mock("../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ display: mocks.display, data: true }),
}));

const market = (outcomeId: number, side: "yes" | "no", slug = `o${String(outcomeId)}-${side}`) =>
  ({
    outcomeMarket: new OutcomeMarket({
      outcomeId,
      name: `Outcome ${String(outcomeId)}`,
      questionName: `Outcome ${String(outcomeId)}`,
      quoteToken: "USDC",
      szDecimals: OUTCOME_SZ_DECIMALS,
      minNotional: OUTCOME_MIN_NOTIONAL,
    }),
    side,
    slug,
  }) as unknown as ActiveOutcomeMarket;

/** 账户会话不在本测职责内：游客（无签名者、无会话），账户 hook 全走真身。 */
const SIGNED_OUT = {
  state: { kind: "SignedOut" },
  masterWallet: null,
  agentWallet: null,
  session: undefined,
} as unknown as AccountContextValue;

/** 草稿里有价量（被「清空价量」清掉才看得见）。 */
const DIRTY = { price: "0.42", sizeInput: "10" } as const;
const draft = () => outcomeOrderDraftTestDriver.read();

async function mount(initial: ActiveOutcomeMarket) {
  const runtime = createTestOutcomeRuntime();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot();
  const paint = (active: ActiveOutcomeMarket) =>
    act(async () =>
      renderer.render(
        <QueryClientProvider client={queryClient}>
          <RuntimeRegistryProvider
            create={() => [
              bindRuntime(outcomeRuntimeSlot, runtime),
              // 费率读走真 `useUserFees`：游客无地址不取数，perps 侧只需一份空 fake runtime。
              bindRuntime(perpsRuntimeSlot, createTestPerpsRuntime()),
              bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            ]}
          >
            <AccountSessionProvider value={SIGNED_OUT}>
              <OutcomeOrderTicketProvider market={active} address={undefined}>
                {createElement("View")}
              </OutcomeOrderTicketProvider>
            </AccountSessionProvider>
          </RuntimeRegistryProvider>
        </QueryClientProvider>,
      ),
    );
  await paint(initial);
  return { renderer, paint };
}

describe("OutcomeOrderTicketProvider 路由身份", () => {
  beforeEach(() => {
    mocks.display = true;
    seedOutcomeOrderDraft({ side: "sell", outcomeSide: "yes", ...DIRTY });
  });

  it("首次挂载：清空价量并把草稿 Yes/No 对齐路由侧", async () => {
    const { renderer } = await mount(market(7, "no"));

    expect(draft()).toMatchObject({ outcomeSide: "no", price: "", sizeInput: "" });
    await act(async () => renderer.unmount());
  });

  it("切侧 / 切结果才重置；同一路由身份重渲染不动草稿", async () => {
    const { renderer, paint } = await mount(market(7, "yes"));
    await act(async () => {
      outcomeOrderDraftTestDriver.dispatch({ type: "enterPrice", value: "0.42" });
    });

    await paint(market(7, "yes"));
    expect(draft().price).toBe("0.42");

    await paint(market(7, "no"));
    expect(draft()).toMatchObject({ outcomeSide: "no", price: "" });

    await act(async () => {
      outcomeOrderDraftTestDriver.dispatch({ type: "enterPrice", value: "0.42" });
    });
    await paint(market(8, "no"));
    expect(draft()).toMatchObject({ outcomeSide: "no", price: "" });
    await act(async () => renderer.unmount());
  });

  it("详情页买入意图：路由身份接管之后落 buy，且只认领一次", async () => {
    setPendingOutcomeDirection("o7-no", "buy");
    const { renderer } = await mount(market(7, "no"));

    expect(draft()).toMatchObject({ outcomeSide: "no", side: "buy", price: "" });
    expect(claimPendingOutcomeDirection("o7-no")).toBeNull();
    await act(async () => renderer.unmount());
  });

  it("意图绑 slug：投递给别的市场的买入意图不会塞给当前表单", async () => {
    setPendingOutcomeDirection("other-yes", "buy");
    const { renderer } = await mount(market(7, "yes"));

    expect(draft().side).toBe("sell");
    expect(claimPendingOutcomeDirection("other-yes")).toBe("buy");
    await act(async () => renderer.unmount());
  });

  it("同一市场再次从详情买入：路由身份不变也重新落 buy（上次停在 sell）", async () => {
    const { renderer } = await mount(market(7, "yes"));
    expect(draft().side).toBe("sell");

    await act(async () => setPendingOutcomeDirection("o7-yes", "buy"));
    expect(draft().side).toBe("buy");
    await act(async () => renderer.unmount());
  });

  it("被遮挡 / 后台实例（display=false）不认领方向意图，留给真正显示的表单", async () => {
    mocks.display = false;
    const { renderer } = await mount(market(7, "no"));

    await act(async () => setPendingOutcomeDirection("o7-no", "sell"));
    expect(claimPendingOutcomeDirection("o7-no")).toBe("sell");
    await act(async () => renderer.unmount());
  });

  it("被 sheet 盖住时换市场：不吞路由侧，恢复显示后补落（防屏上 Yes 而票据停在旧 No）", async () => {
    mocks.display = false;
    seedOutcomeOrderDraft({ outcomeSide: "no", ...DIRTY });
    const { renderer, paint } = await mount(market(7, "no"));
    await paint(market(8, "yes"));
    expect(draft()).toMatchObject({ outcomeSide: "no", price: DIRTY.price });

    mocks.display = true;
    await paint(market(8, "yes"));
    expect(draft()).toMatchObject({ outcomeSide: "yes", price: "" });
    await act(async () => renderer.unmount());
  });
});
