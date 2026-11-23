// 保证金模式 sheet 的「回执 → 文案 / 处置」接线（ADR-0311，SIG-27；承 SIGLA-498）：sheet 不自判状态，回执原样交
// presenter（sheet 面），文案来自 code 映射（`tradingModeFeedbackText` 另测），只有 presenter 判 `close` 才请持有者
// 关闭；门挡下交 `presentBlocked`。分类在内核 `tradingModeReceipt.test`。
//
// 读写全走真 hook：fake perps runtime 推 `activeAssetData` 权威帧（cross 20x），`updateLeverage` 由测试 signer 的
// exchange 替身作答（受理 / HL 拒 / 抛不明错误），回执由内核分类后交 presenter。
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider, type TradingGateKind } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { asAddress, L1ActionError, type Address } from "@sigla/shared-kernel";
import { spotRuntimeSlot } from "@sigla/spot";
import { createTestSpotRuntime } from "@sigla/spot/testing";

import { MarginModeSheet } from "./MarginModeSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const { dismissSheetMock } = vi.hoisted(() => ({ dismissSheetMock: vi.fn() }));

const mocks = vi.hoisted(() => ({
  address: "0x0000000000000000000000000000000000000001" as string,
  notice: null as unknown,
  present: vi.fn(),
  presentBlocked: vi.fn(),
  clear: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    i18n: {
      _: (descriptor: string | { id: string; message?: string }) =>
        typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
    },
  }),
  Trans: ({
    id,
    message,
    values,
  }: {
    id: string;
    message?: string;
    values?: Record<string, unknown>;
  }) =>
    (message ?? id).replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? `{${key}}`)),
}));
vi.mock("../../useWriteReceiptPresenter", () => ({
  useWriteReceiptPresenter: () => ({
    notice: mocks.notice,
    clear: mocks.clear,
    present: mocks.present,
    presentBlocked: mocks.presentBlocked,
  }),
}));
vi.mock("../../WriteResultRow", () => ({ WriteResultRow: () => null }));
vi.mock("../../../../platform/auth/readIdentityContext", () => ({
  useReadIdentity: () => ({ status: "authenticated", address: mocks.address }),
}));
vi.mock("../../../../ui", async () => ({
  // Skeleton 真身拖进 reanimated（jsdom 下 import 即炸）：退化成 host 元素，骨架形状不在此断言。
  Skeleton: "Skeleton",
  SkeletonBlocks: ({ children }: { children: ReactNode }) => children,
  ...(await vi.importActual("../../../../ui/primitives/field-error/FieldError")),
  ...(await vi.importActual("../../../../ui/patterns/loading-panel/LoadingPanel")),
  Spinner: "Spinner",
  SheetHeader: "SheetHeader",
}));
vi.mock("./MarginModeSheetView", () => ({
  MarginModeSheetView: (props: Record<string, unknown>) => {
    viewProps.push(props);
    return null;
  },
}));

const viewProps: Record<string, unknown>[] = [];

/**
 * 未确认写按 `(user, coin)` 记在模块级 store（SIGLA-498）：每个用例换一个账户地址，互不串扰。
 */
let accountSeq = 0;
function nextAddress(): Address {
  accountSeq += 1;
  return asAddress(`0x${accountSeq.toString(16).padStart(40, "0")}`);
}

/** `activeAssetData` 权威帧：cross 20x（`useResolvedTradingMode` / 写侧补齐未编辑维度都读它）。 */
function capacityFrame(address: Address, coin: string) {
  return {
    method: "activeAssetData",
    params: { user: address, coin },
    data: {
      user: address,
      coin,
      leverage: { type: "cross", value: 20 },
      availableToTrade: ["1000", "1000"],
      maxTradeSzs: ["1", "1"],
      markPx: "2000",
    },
  };
}

/** 订阅在微任务里建立、帧随后推到；真时钟下等一拍宏任务（含 rAF 合帧）再读。 */
async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

interface RenderOptions {
  readonly market?: PerpMarket;
  readonly updateLeverage?: () => Promise<unknown>;
  readonly gateKind?: TradingGateKind;
  readonly clearinghouseStates?: ReadonlyArray<readonly [string, unknown]>;
}

async function renderSheet(options: RenderOptions = {}) {
  const market = options.market ?? ETH;
  const address = asAddress(mocks.address);
  const gateKind = options.gateKind ?? "Ready";
  const updateLeverage = vi.fn(
    options.updateLeverage ??
      (() => Promise.resolve({ status: "ok", response: { type: "default" } })),
  );
  const signer = createTestTradingSigner({
    accountAddress: address,
    exchange: { updateLeverage },
  });
  const runtime = createTestPerpsRuntime({
    markets: [market],
    address,
    ...(options.clearinghouseStates ? { clearinghouseStates: options.clearinghouseStates } : {}),
    frames: [capacityFrame(address, market.coin)],
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(perpsRuntimeSlot, runtime),
          bindRuntime(spotRuntimeSlot, createTestSpotRuntime()),
        ]}
      >
        <TestAccountProvider account={address} signer={signer}>
          <TradingWriteIntentAdapterProvider
            gateKind={gateKind}
            guard={() => gateKind === "Ready"}
            requestEnableTrading={() => undefined}
            connect={() => undefined}
          >
            <MarginModeSheet market={market} onClose={dismissSheetMock} />
          </TradingWriteIntentAdapterProvider>
        </TestAccountProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  await act(async () => renderer.render(tree()));
  await flush();
  return { renderer, updateLeverage, rerender: () => act(async () => renderer.render(tree())) };
}

type ViewProps = { onSelect: (mode: string) => void; onConfirm: () => void };
function lastView(): ViewProps {
  return viewProps.at(-1) as unknown as ViewProps;
}

/** 选逐仓（与权威 cross 不同才可提交）后点确认。 */
async function selectIsolatedAndConfirm() {
  await act(async () => lastView().onSelect("isolated"));
  await act(async () => lastView().onConfirm());
  await flush();
}

async function renderAndConfirm(options: RenderOptions = {}) {
  const rendered = await renderSheet(options);
  await selectIsolatedAndConfirm();
  return rendered;
}

function collectText(node: TestInstance | string): string {
  if (typeof node === "string") return node;
  return node.children.map(collectText).join(" ");
}

describe("MarginModeSheet", () => {
  beforeEach(() => {
    viewProps.length = 0;
    mocks.address = nextAddress();
    mocks.notice = null;
    mocks.present.mockReset();
    mocks.presentBlocked.mockReset();
    mocks.clear.mockReset();
    dismissSheetMock.mockReset();
  });

  it.each([
    {
      name: "受理 ⇒ 关 sheet",
      reply: () => Promise.resolve({ status: "ok", response: { type: "default" } }),
      status: "accepted",
      code: "tradingMode.marginModeUpdated",
      disposition: "close",
    },
    {
      name: "HL 拒 ⇒ 留面",
      reply: () => Promise.reject(new L1ActionError("rejected", "Cannot switch modes")),
      status: "rejected",
      code: "tradingMode.rejected",
      disposition: "retry",
    },
    {
      name: "结果不明 ⇒ 留面",
      reply: () => Promise.reject(new Error("socket hang up")),
      status: "unknown",
      code: "tradingMode.unconfirmed",
      disposition: "verify",
    },
  ] as const)("$name", async ({ reply, status, code, disposition }) => {
    mocks.present.mockReturnValue(disposition);
    const { renderer, updateLeverage } = await renderAndConfirm({ updateLeverage: reply });

    expect(updateLeverage).toHaveBeenCalledWith(
      expect.objectContaining({ asset: ETH.assetIndex, isCross: false, leverage: 20 }),
    );
    expect(mocks.clear).toHaveBeenCalled();
    expect(mocks.present).toHaveBeenCalledWith(
      expect.objectContaining({ status, code }),
      expect.any(String),
    );
    if (disposition === "close") expect(dismissSheetMock).toHaveBeenCalledTimes(1);
    else expect(dismissSheetMock).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("门挡下 ⇒ presentBlocked，不呈现回执、不关 sheet", async () => {
    const { renderer, updateLeverage } = await renderAndConfirm({
      gateKind: "NeedsEnableTrading",
    });

    expect(mocks.presentBlocked).toHaveBeenCalledWith({ kind: "gate", gate: "NeedsEnableTrading" });
    expect(mocks.present).not.toHaveBeenCalled();
    expect(updateLeverage).not.toHaveBeenCalled();
    expect(dismissSheetMock).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("未确认的写尚未收敛（无本次结果行）⇒ 中性提示，Confirm 由成品动作禁用", async () => {
    // 先发一次结果不明的写：(user, coin) 记为未确认，权威帧仍是 cross ⇒ 尚未收敛。
    mocks.present.mockReturnValue("verify");
    const { renderer, rerender } = await renderAndConfirm({
      updateLeverage: () => Promise.reject(new Error("socket hang up")),
    });
    mocks.notice = null;
    await rerender();

    expect(collectText(renderer.container)).toContain("We couldn't confirm this update.");
    expect(viewProps.at(-1)).toMatchObject({ disabled: true });
    await act(async () => renderer.unmount());
  });

  it("本次回执的结果行已在场时不重复中性提示", async () => {
    mocks.present.mockReturnValue("verify");
    const { renderer, rerender } = await renderAndConfirm({
      updateLeverage: () => Promise.reject(new Error("socket hang up")),
    });
    mocks.notice = { severity: "warning", message: "row" };
    await rerender();

    expect(collectText(renderer.container)).not.toContain("We couldn't confirm this update.");
    await act(async () => renderer.unmount());
  });

  it("HIP-3 市场有仓时（SIGLA-1310）：gate 本地拦住切换，不靠 HL 拒单", async () => {
    const xyzMarket = new PerpMarket({
      coin: "xyz:TSLA",
      assetIndex: 110000,
      perpDex: "xyz",
      szDecimals: 3,
      maxLeverage: 10,
      onlyIsolated: false,
      isDelisted: false,
    });
    const summary = {
      accountValue: "100",
      totalNtlPos: "15.14",
      totalRawUsd: "0",
      totalMarginUsed: "1.51",
    };
    const { renderer } = await renderSheet({
      market: xyzMarket,
      clearinghouseStates: [
        [
          "xyz",
          {
            marginSummary: summary,
            crossMarginSummary: summary,
            crossMaintenanceMarginUsed: "0.5",
            withdrawable: "90",
            assetPositions: [
              {
                type: "oneWay",
                position: {
                  coin: "xyz:TSLA",
                  szi: "0.04",
                  leverage: { type: "cross", value: 10 },
                  entryPx: "378.48",
                  positionValue: "15.14",
                  unrealizedPnl: "0",
                  returnOnEquity: "0",
                  liquidationPx: null,
                  marginUsed: "1.51",
                  maxLeverage: 10,
                  cumFunding: { allTime: "0", sinceOpen: "0", sinceChange: "0" },
                },
              },
            ],
            time: 1,
          },
        ],
      ],
    });

    expect(viewProps.at(-1)).toMatchObject({
      gate: { disabled: true, reason: "hasPosition" },
      disabled: true,
    });
    await act(async () => renderer.unmount());
  });
});
