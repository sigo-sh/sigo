// 活跃 Chase 卡：字段口径（与 web ChaseView 同源的 ChaseOrder 读模型）+ 按市场类型挑 runner 终止。
import { act } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot, type PerpMarket as PerpMarketEntity } from "@sigla/perps";
import {
  ChaseOrder,
  createTestPerpsRuntime,
  PerpMarket,
  PerpsChaseRunnerContext,
  type TestPerpsRuntime,
} from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import type { SpotMarket } from "@sigla/spot";
import { SpotChaseRunnerContext } from "@sigla/spot/testing";
import type { ChaseRunner } from "@sigla/trading-kernel";

import type { ActiveChase } from "../useActiveChases";
import { ChaseCardRow } from "./ChaseCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  perpTerminate: vi.fn(async () => undefined),
  spotTerminate: vi.fn(async () => undefined),
}));
vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@lingui/react", () => ({
  Trans: "Trans",
  useLingui: () => {
    const translate = (d: { message?: string; id?: string } | string) =>
      typeof d === "string" ? d : (d.message ?? d.id ?? "");
    return { _: translate, i18n: { _: translate, locale: "en-US" }, t: translate };
  },
}));
vi.mock("../../../platform/asset-branding/identity", () => ({
  currentPerpAssetLogoIdentity: () => ({ kind: "perp" }),
}));
vi.mock("../../../ui", async () => ({
  ...(await vi.importActual("../../../ui/primitives/grid-cell/GridCell")),
  ...(await vi.importActual("../../../ui/primitives/card-button/CardButton")),
  Tag: "Tag",
}));

const btc = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 5,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});

/** 现货市场替身：卡片只读 ChaseMarket 契约上的展示方法与 name / displayName。 */
const hype = {
  marketType: "spot",
  name: "HYPE",
  baseDisplayName: "HYPE",
  displayName: "HYPE/USDC",
  formatSizeFormatted: (v: BigNumber.Value) => new BigNumber(v).toFixed(2),
  formatOfficialPriceFormatted: (v: BigNumber.Value) => new BigNumber(v).toFixed(3),
};

function chase(
  market: unknown,
  overrides: Partial<{ boundaryPrice: BigNumber | null; chaseId: string }> = {},
): ActiveChase {
  const session = {
    chaseId: overrides.chaseId ?? "c-1",
    market,
    side: "buy" as const,
    totalSize: "0.1",
    remainingSize: "0.052",
    filledNotional: "4111.152",
    reduceOnly: false,
    boundaryPrice: overrides.boundaryPrice ?? null,
    currentLeg: null,
    createdAt: 1_790_000_000_000,
    status: "active" as const,
  };
  return { session, order: new ChaseOrder(session) } as unknown as ActiveChase;
}

const feedback = {
  cancelOrder: vi.fn(),
  cancelAllOrders: vi.fn(),
  terminateTwap: vi.fn(),
  terminateChase: vi.fn(async (run: () => Promise<void>) => {
    await run();
    return true;
  }),
};

const ADDRESS = "0x0000000000000000000000000000000000000001" as const;

const spotRunner = { terminate: mocks.spotTerminate } as unknown as ChaseRunner<SpotMarket>;
const perpRunner = { terminate: mocks.perpTerminate } as unknown as ChaseRunner<PerpMarketEntity>;

/**
 * 杠杆 tag 走真 `useTradeCapacity`：fake perps runtime 在 `activeAssetData(ADDRESS, BTC)` 订阅建立后
 * 推一帧 40× cross 的额度；现货 coin = undefined 走惰性 entry，永不订阅。
 */
let runtime: TestPerpsRuntime;
function createRuntime(): TestPerpsRuntime {
  return createTestPerpsRuntime({
    frames: [
      {
        method: "activeAssetData",
        params: { user: ADDRESS, coin: "BTC" },
        data: {
          user: ADDRESS,
          coin: "BTC",
          leverage: { type: "cross", value: 40 },
          availableToTrade: ["1000", "1000"],
          maxTradeSzs: ["1", "1"],
          markPx: "85000",
        },
      },
    ],
  });
}

async function render(row: ActiveChase) {
  runtime = createRuntime();
  const renderer = createRoot({ textComponentTypes: ["Text", "Tag"] });
  await act(async () => {
    renderer.render(
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(perpsRuntimeSlot, runtime),
        ]}
      >
        {/* 两条 runner 都走真 `use*ChaseRunner`：经 context 注入替身，只实现本卡用到的 terminate。 */}
        <PerpsChaseRunnerContext.Provider value={perpRunner}>
          <SpotChaseRunnerContext.Provider value={spotRunner}>
            <ChaseCardRow address={ADDRESS} chase={row} last feedback={feedback} />
          </SpotChaseRunnerContext.Provider>
        </PerpsChaseRunnerContext.Provider>
      </RuntimeRegistryProvider>,
    );
  });
  // 订阅在微任务里建立、首帧随后推到；额度 feed 按 rAF 合帧，再等一帧落盘。
  await act(async () => undefined);
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  return renderer;
}

function texts(container: TestInstance): string[] {
  return container
    .queryAll((el) => el.type === "Text" || el.type === "Tag")
    .map((el) =>
      [el.props.children]
        .flat()
        .filter((c) => typeof c === "string")
        .join(""),
    );
}

function byTestID(container: TestInstance, id: string): TestInstance {
  const match = container.queryAll((el) => el.props.testID === id)[0];
  if (match === undefined) throw new Error(`Missing ${id}`);
  return match;
}

describe("ChaseCardRow", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("永续：方向 / Chase / 杠杆三 tag，进度与网格取 ChaseOrder 读模型", async () => {
    const renderer = await render(chase(btc));
    // 杠杆取该币当前设置（activeAssetData），不依赖是否已有持仓。
    expect(runtime.sdk.activeKeys()).toContain(`activeAssetData:BTC:${ADDRESS}`);
    const all = texts(renderer.container);
    expect(all).toEqual(expect.arrayContaining(["Buy", "Chase", "40×"]));
    // 与 TwapCard 同口径：formatSizeFormatted 补齐 szDecimals 并经数字门面。
    expect(all).toContain("0.04800 / 0.10000 BTC");
    // 均价 = filledNotional ÷ filledSize = 4111.152 ÷ 0.048
    expect(all).toContain("85,649");
    // 未设追价上限 ⇒ 无限追，显示破折号。
    expect(all).toContain("—");
    act(() => renderer.unmount());
  });

  it("Max Distance 显示启动时折算好的绝对上限价", async () => {
    const renderer = await render(chase(btc, { boundaryPrice: new BigNumber("86000") }));
    expect(texts(renderer.container)).toContain("86,000");
    act(() => renderer.unmount());
  });

  it("现货：标题不可切市场、无杠杆 tag，单位用 base token 名", async () => {
    const renderer = await render(chase(hype));
    // 现货不起杠杆订阅（undefined coin = 惰性 entry）。
    expect(runtime.sdk.activeKeys().filter((key) => key.startsWith("activeAssetData"))).toEqual([]);
    const title = byTestID(renderer.container, "chase-market-c-1");
    expect(title.type).toBe("Text");
    const all = texts(renderer.container);
    expect(all).toContain("HYPE/USDC");
    expect(all).toContain("0.05 / 0.10 HYPE");
    expect(all.some((t) => t.endsWith("×"))).toBe(false);
    act(() => renderer.unmount());
  });

  it("Terminate 按市场类型走对应 runner，经 feedback 出反馈", async () => {
    const perp = await render(chase(btc, { chaseId: "p-1" }));
    await act(async () => byTestID(perp.container, "chase-terminate-p-1").props.onPress());
    expect(mocks.perpTerminate).toHaveBeenCalledWith("p-1");
    expect(mocks.spotTerminate).not.toHaveBeenCalled();
    act(() => perp.unmount());

    const spot = await render(chase(hype, { chaseId: "s-1" }));
    await act(async () => byTestID(spot.container, "chase-terminate-s-1").props.onPress());
    expect(mocks.spotTerminate).toHaveBeenCalledWith("s-1");
    expect(feedback.terminateChase).toHaveBeenCalledTimes(2);
    act(() => spot.unmount());
  });
});
