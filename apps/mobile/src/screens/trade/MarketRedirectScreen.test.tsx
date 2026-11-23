import { act } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MarketRedirectScreen } from "./MarketRedirectScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  calls: [] as string[],
  coin: "eth" as string | string[],
  protocol: undefined as string | undefined,
}));

vi.mock("./market-redirect/NotificationMarketScreen", () => ({
  NotificationMarketScreen: ({ target }: { target: { kind: string; locator: string } }) => {
    mocks.calls.push(`notification:${target.kind}:${target.locator}`);
    return null;
  },
}));
vi.mock("./OutcomeLocatorScreen", () => ({
  OutcomeLocatorScreen: ({ locator }: { locator: string }) => {
    mocks.calls.push(`outcome:${locator}`);
    return null;
  },
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ coin: mocks.coin, protocol: mocks.protocol }),
  useRouter: () => ({
    replace: (href: string) => mocks.calls.push(`replace:${href}`),
  }),
}));
vi.mock("../../platform/market-picker/tradeTarget", () => {
  // 稳定引用：OpenTradeSurface 把它放进 effect 依赖，每次渲染换新对象会重跑 effect。
  const selection = {
    open: (target: { kind: string; locator: string }, effects: { openTrade: () => void }) => {
      mocks.calls.push(`select:${target.kind}:${target.locator}`);
      effects.openTrade();
    },
    select: () => undefined,
  };
  return { useTradeTargetSelection: () => selection };
});

async function renderScreen(): Promise<void> {
  const renderer = createRoot();
  await act(async () => renderer.render(<MarketRedirectScreen />));
  await act(async () => renderer.unmount());
}

describe("MarketRedirectScreen —— deeplink 按 kernel 定位串语法一处派发（ADR-0180）", () => {
  beforeEach(() => {
    mocks.calls.length = 0;
    mocks.coin = "eth";
    mocks.protocol = undefined;
  });

  it.each([
    ["小写 perp（规范化归 perps reconciler）", "eth", "perp:eth"],
    ["大小写敏感 perp 原样写入", "kPEPE", "perp:kPEPE"],
    ["计价后缀", "BTC-USD", "perp:BTC-USD"],
    ["HIP-3", "xyz:XYZ100", "perp:xyz:XYZ100"],
    ["spot @index（规范化归 spot reconciler）", "@107", "spot:@107"],
    ["iOS 把 BASE/QUOTE 拆成多段 route 参数", ["HYPE", "USDC"], "spot:HYPE/USDC"],
    ["非法 spot 形按 perp 派发、交 reconciler 回落", ["ETH", "foo", "bar"], "perp:ETH/foo/bar"],
  ])("%s：%j → Trade", async (_case, coin, selected) => {
    mocks.coin = coin;
    await renderScreen();
    expect(mocks.calls).toEqual([`select:${selected}`, "replace:/(tabs)/trade"]);
  });

  it("outcome slug 打开只读 outcome 详情，不写交易 store", async () => {
    mocks.coin = "btc-above-84888-yes-oct-05-0600";
    await renderScreen();
    expect(mocks.calls).toEqual(["outcome:btc-above-84888-yes-oct-05-0600"]);
  });

  it("通知跳转：perp / spot 交给通知屏先校验；raw outcome coin 同样进 outcome 详情", async () => {
    mocks.protocol = "1";
    mocks.coin = "BTC";
    await renderScreen();
    mocks.coin = ["PURR", "USDC"];
    await renderScreen();
    mocks.coin = "#103950";
    await renderScreen();
    expect(mocks.calls).toEqual([
      "notification:perp:BTC",
      "notification:spot:PURR/USDC",
      "outcome:#103950",
    ]);
  });
});
