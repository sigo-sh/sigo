// 全部平仓的**范围**证据（SIGLA-774）：sheet 自己读全部持仓，而持仓面板的
// 「只看当前市场」会让界面上只剩一行——范围不跟着收就是「看到一行、平掉全部」。
// 这是破坏性金融动作，故单独钉住：sheet 交给写动作的 items 必须逐字等于调用点给的可见范围。
// 另钉「回执 → 文案 / 处置」接线（ADR-0311，SIG-25）：sheet 不自判状态，回执原样交 presenter，
// 文案来自 code 映射，受理才请持有者关闭；触觉按 finality 归 presenter（writeHaptics 另测）。
//
// 持仓读与 Close All 写动作都是真件：fake perps runtime 推全 DEX clearinghouse 帧（主 DEX 三仓 +
// HIP-3 `xyz` 一仓）、摆 mids；写动作经 `TestAccountProvider` 的 signer 落到 `exchange.order` 替身——
// 交给写动作的范围，就是这批 order 里的 asset。
import { act, type ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, hlRejectError } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { PositionCloseAllSheet } from "./PositionCloseAllSheet";

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  /** HL `order` 替身：Close All 的整批 reduce-only 单落在这里。 */
  order: vi.fn<(params: unknown) => Promise<unknown>>(),
  present: vi.fn(),
  onConfirm: undefined as (() => void) | undefined,
}));

vi.mock("react-native", () => ({ ActivityIndicator: "ActivityIndicator", View: "View" }));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children?: ReactNode }) => children ?? null,
  useLingui: () => ({ i18n: { _: () => "" } }),
}));
vi.mock("../../useWriteReceiptPresenter", () => ({
  useWriteReceiptPresenter: () => ({
    notice: null,
    clear: vi.fn(),
    present: mocks.present,
    presentBlocked: vi.fn(),
  }),
}));
vi.mock("../../WriteResultRow", () => ({ WriteResultRow: () => null }));
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) =>
    message ?? children ?? null,
  useLingui: () => ({ _: (d: { message?: string }) => d.message ?? "", i18n }),
}));
vi.mock("../../../../platform/auth/readIdentityContext", () => ({
  useReadIdentity: () => ({ status: "authenticated", address: ADDRESS }),
}));
vi.mock("../../../../platform/navigation/screenDemandContext", () => ({
  useScreenDemand: () => ({ data: true, display: true }),
}));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "primary" }),
}));
vi.mock("../../../../ui", () => ({
  SheetHeader: () => null,
}));
vi.mock("./CloseAllSheet", () => ({
  CloseAllSheet: ({ onConfirm }: { onConfirm: () => void }) => {
    mocks.onConfirm = onConfirm;
    return null;
  },
}));

const ADDRESS = "0x1111111111111111111111111111111111111111" as Address;

/** 主 DEX 三仓 + HIP-3 `xyz` 一仓；fake runtime 按 DEX 内顺序编 asset（SOL 0 / BTC 1 / ETH 2 / xyz:TSLA 110000）。 */
const ASSET_COIN = new Map<number, string>([
  [0, "SOL"],
  [1, "BTC"],
  [2, "ETH"],
  [110_000, "xyz:TSLA"],
]);

const EMPTY_SUMMARY = {
  accountValue: "0",
  totalNtlPos: "0",
  totalRawUsd: "0",
  totalMarginUsed: "0",
};

function clearinghouse(
  positions: ReadonlyArray<{
    coin: string;
    szi: string;
    entryPx: string;
    leverage: number;
  }>,
  isolated = false,
) {
  return {
    marginSummary: EMPTY_SUMMARY,
    crossMarginSummary: EMPTY_SUMMARY,
    crossMaintenanceMarginUsed: "0",
    withdrawable: "0",
    assetPositions: positions.map(({ coin, szi, entryPx, leverage }) => ({
      type: "oneWay",
      position: {
        coin,
        szi,
        leverage: isolated
          ? { type: "isolated", value: leverage, rawUsd: "0" }
          : { type: "cross", value: leverage },
        entryPx,
        positionValue: "0",
        unrealizedPnl: "0",
        returnOnEquity: "0",
        liquidationPx: null,
        marginUsed: "0",
        maxLeverage: leverage,
        cumFunding: { allTime: "0", sinceOpen: "0", sinceChange: "0" },
      },
    })),
    time: 1,
  };
}

function createRuntime() {
  return createTestPerpsRuntime({
    markets: [
      { coin: "SOL", szDecimals: 2 },
      { coin: "BTC", szDecimals: 2 },
      { coin: "ETH", szDecimals: 2 },
      {
        coin: "xyz:TSLA",
        szDecimals: 3,
        maxLeverage: 10,
        onlyIsolated: true,
        perpDex: "xyz",
      },
    ],
    mids: { SOL: "100", BTC: "100", ETH: "100" },
    // HIP-3 仓的 mid 由写动作确认时按 DEX 现取（SIGLA-1076）。
    info: { allMids: () => ({ "xyz:TSLA": "430" }) },
    address: ADDRESS,
    clearinghouseStates: [
      [
        "",
        clearinghouse(
          (["SOL", "BTC", "ETH"] as const).map((coin) => ({
            coin,
            szi: "1",
            entryPx: "100",
            leverage: 20,
          })),
        ),
      ],
      [
        "xyz",
        clearinghouse([{ coin: "xyz:TSLA", szi: "0.04", entryPx: "430", leverage: 10 }], true),
      ],
    ],
  });
}

/** 这次 Close All 真提交出去的仓位（按 order 的 asset 反查 coin，跨所有 `order` 调用）。 */
function submittedCoins(): string[] {
  return mocks.order.mock.calls.flatMap(([params]) =>
    (params as { orders: ReadonlyArray<{ a: number }> }).orders.map(
      (order) => ASSET_COIN.get(order.a) ?? `asset:${order.a}`,
    ),
  );
}

/** HL 受理整批：每笔各回一条 resting 状态。 */
function acceptAll(params: unknown) {
  const { orders } = params as { orders: ReadonlyArray<unknown> };
  return Promise.resolve({
    status: "ok",
    response: {
      type: "order",
      data: {
        statuses: orders.map((_, index) => ({
          resting: { oid: 1000 + index },
        })),
      },
    },
  });
}

async function renderWith(coins: ReadonlySet<string>, onClose = vi.fn()) {
  const runtime = createRuntime();
  const signer = createTestTradingSigner({
    accountAddress: ADDRESS,
    exchange: { order: mocks.order },
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider
          create={() => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(perpsRuntimeSlot, runtime),
          ]}
        >
          <TestAccountProvider account={ADDRESS} signer={signer}>
            <TradingWriteIntentAdapterProvider
              gateKind="Ready"
              guard={() => true}
              requestEnableTrading={() => undefined}
              connect={() => undefined}
            >
              <PositionCloseAllSheet coins={coins} onClose={onClose} />
            </TradingWriteIntentAdapterProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  // 持仓 / mids 订阅在微任务里建立、首帧随后推到；行情 feed 按 rAF 合帧，多等几帧让展示层落盘。
  for (let frame = 0; frame < 3; frame += 1) {
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  }
  return renderer;
}

async function confirm() {
  await act(async () => {
    mocks.onConfirm?.();
    await Promise.resolve();
  });
  // 提交链：门 → mid 快照（HIP-3 按 DEX 现取）→ 整批下单 → 回执，跨若干异步拍。
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

describe("PositionCloseAllSheet 可平范围（SIGLA-774）", () => {
  beforeEach(() => {
    mocks.order.mockReset();
    mocks.order.mockImplementation(acceptAll);
    mocks.present.mockReset();
    mocks.present.mockReturnValue("close");
    mocks.onConfirm = undefined;
  });

  it("范围收窄时只把范围内的持仓交给写动作", async () => {
    const renderer = await renderWith(new Set(["BTC"]));
    await confirm();

    expect(submittedCoins()).toEqual(["BTC"]);

    await act(async () => renderer.unmount());
  });

  it("范围含全部持仓时三笔都在", async () => {
    const renderer = await renderWith(new Set(["SOL", "BTC", "ETH"]));
    await confirm();

    expect(submittedCoins()).toEqual(["SOL", "BTC", "ETH"]);

    await act(async () => renderer.unmount());
  });

  it("HIP-3 仓在范围内就一并交给写动作（SIGLA-1076）", async () => {
    const renderer = await renderWith(new Set(["SOL", "BTC", "ETH", "xyz:TSLA"]));
    await confirm();

    expect(submittedCoins()).toEqual(["SOL", "BTC", "ETH", "xyz:TSLA"]);

    await act(async () => renderer.unmount());
  });

  // 空范围 ⇒ 无可平项 ⇒ 走「已全平」那条由持有者收起 sheet 的路径，绝不能退化成「平掉全部」。
  it("空范围不交出任何持仓", async () => {
    const renderer = await renderWith(new Set());
    await confirm();

    expect(mocks.order).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });
});

describe("PositionCloseAllSheet 回执呈现（ADR-0311，SIG-25）", () => {
  // 回执由内核按 HL 回包分类（壳不自判）：整批被拒 ⇒ closeAll.rejected，整批挂上 ⇒ closeAll.placed。
  beforeEach(() => {
    mocks.order.mockReset();
    mocks.present.mockReset();
    mocks.onConfirm = undefined;
  });

  async function confirmWith(disposition: string) {
    mocks.present.mockReturnValue(disposition);
    const onClose = vi.fn();
    const renderer = await renderWith(new Set(["SOL", "BTC"]), onClose);
    await confirm();
    await act(async () => renderer.unmount());
    return onClose;
  }

  it("全拒：回执原样交 presenter，文案来自 closeAll.rejected 映射，留面不关", async () => {
    mocks.order.mockImplementation(() => Promise.reject(hlRejectError("Insufficient margin")));
    const onClose = await confirmWith("retry");
    expect(mocks.present).toHaveBeenCalledWith(
      expect.objectContaining({ status: "rejected", code: "closeAll.rejected" }),
      expect.stringContaining("Close all failed"),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it("受理：presenter 处置为 close 才请持有者关闭", async () => {
    mocks.order.mockImplementation(acceptAll);
    const onClose = await confirmWith("close");
    expect(mocks.present).toHaveBeenCalledWith(
      expect.objectContaining({ status: "accepted", code: "closeAll.placed" }),
      expect.stringContaining("Placed"),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });
});
