// 逐仓保证金 sheet 的「回执 → 文案 / 处置」接线（ADR-0311，SIG-26）：sheet 不自判状态，回执原样交
// presenter（sheet 面），文案来自 code 映射，只有 presenter 判 `close` 才请持有者关闭；门挡下交
// `presentBlocked`。分类在内核 `marginAdjustReceipt.test`，触觉按 finality 归 presenter（writeHaptics 另测）。
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TradingWriteIntentAdapterProvider, type TradingGateKind } from "@sigla/account";
import { createTestTradingSigner, TestAccountProvider } from "@sigla/account/testing";
import { perpsRuntimeSlot } from "@sigla/perps";
import { createTestPerpsRuntime, PerpMarket, Position } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { L1ActionError } from "@sigla/shared-kernel";

import { MarginAdjustSheet } from "./MarginAdjustSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  present: vi.fn(),
  presentBlocked: vi.fn(),
  clear: vi.fn(),
  onPress: undefined as (() => void) | undefined,
  setAmount: undefined as ((raw: string) => void) | undefined,
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children?: ReactNode }) => children ?? null,
  useLingui: () => ({ t: () => "", i18n: { _: () => "" } }),
}));
// macro 展开后落到 `@lingui/react` 的 useLingui，一并替身。
vi.mock("@lingui/react", () => ({
  Trans: ({ children, message }: { children?: ReactNode; message?: string }) =>
    message ?? children ?? null,
  useLingui: () => ({ _: (d: { message?: string }) => d.message ?? "", i18n: { _: () => "" } }),
}));
vi.mock("../../useWriteReceiptPresenter", () => ({
  useWriteReceiptPresenter: () => ({
    notice: null,
    clear: mocks.clear,
    present: mocks.present,
    presentBlocked: mocks.presentBlocked,
  }),
}));
vi.mock("../../WriteResultRow", () => ({ WriteResultRow: () => null }));
vi.mock("../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "foreground" }),
}));
vi.mock("../../../../ui", () => ({
  Button: ({ onPress }: { onPress: () => void }) => {
    mocks.onPress = onPress;
    return null;
  },
  // 金额框只留编辑口：用例经它往真票里键入金额。
  Field: ({ onChangeText }: { onChangeText: (raw: string) => void }) => {
    mocks.setAmount = onChangeText;
    return null;
  },
  FieldError: () => null,
  LineTabs: () => null,
  PercentSlider: () => null,
  Row: () => null,
  toneClass: () => "",
}));
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});
const position = new Position({
  coin: "ETH",
  signedSize: "0.1",
  entryPrice: "1900",
  leverage: 25,
  marginMode: "isolated",
  marginUsed: "52.419",
});

/**
 * 真 `useAdjustMarginAction` 跑在 fake perps runtime + 测试会话上：HL `updateIsolatedMargin` 由 signer 的
 * exchange 替身作答（受理 / 拒 / 抛不明错误），回执由内核分类后交 presenter。
 */
async function confirm(options: {
  readonly updateIsolatedMargin?: () => Promise<unknown>;
  readonly gateKind?: TradingGateKind;
}) {
  const onDismiss = vi.fn();
  const updateIsolatedMargin = vi.fn(options.updateIsolatedMargin);
  const signer = createTestTradingSigner({ exchange: { updateIsolatedMargin } });
  const gateKind = options.gateKind ?? "Ready";
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const runtime = createTestPerpsRuntime({ markets: [market] });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <QueryClientProvider client={queryClient}>
        <RuntimeRegistryProvider create={() => [bindRuntime(perpsRuntimeSlot, runtime)]}>
          <TestAccountProvider signer={signer}>
            <TradingWriteIntentAdapterProvider
              gateKind={gateKind}
              guard={() => gateKind === "Ready"}
              requestEnableTrading={() => undefined}
              connect={() => undefined}
            >
              <MarginAdjustSheet
                position={position}
                market={market}
                markPrice="2000"
                maxAddable={new BigNumber("10")}
                collateralSymbol="USDC"
                onDismiss={onDismiss}
              />
            </TradingWriteIntentAdapterProvider>
          </TestAccountProvider>
        </RuntimeRegistryProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => mocks.setAmount?.("1"));
  await act(async () => {
    mocks.onPress?.();
  });
  await act(async () => renderer.unmount());
  return { onDismiss, updateIsolatedMargin };
}

describe("MarginAdjustSheet 回执呈现（ADR-0311，SIG-26）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.onPress = undefined;
    mocks.setAmount = undefined;
  });

  it.each([
    {
      name: "受理 ⇒ 关 sheet",
      reply: () => Promise.resolve({ status: "ok", response: { type: "default" } }),
      status: "accepted",
      code: "marginAdjust.added",
      disposition: "close",
    },
    {
      name: "HL 拒 ⇒ 留面",
      reply: () => Promise.reject(new L1ActionError("rejected", "Insufficient margin")),
      status: "rejected",
      code: "marginAdjust.rejected",
      disposition: "retry",
    },
    {
      name: "结果不明 ⇒ 留面",
      reply: () => Promise.reject(new Error("socket hang up")),
      status: "unknown",
      code: "submission.unknown",
      disposition: "verify",
    },
  ] as const)("$name", async ({ reply, status, code, disposition }) => {
    mocks.present.mockReturnValue(disposition);
    const { onDismiss, updateIsolatedMargin } = await confirm({ updateIsolatedMargin: reply });

    expect(updateIsolatedMargin).toHaveBeenCalledTimes(1);
    expect(mocks.clear).toHaveBeenCalled();
    expect(mocks.present).toHaveBeenCalledWith(
      expect.objectContaining({ status, code }),
      expect.any(String),
    );
    if (disposition === "close") expect(onDismiss).toHaveBeenCalledTimes(1);
    else expect(onDismiss).not.toHaveBeenCalled();
  });

  it("门挡下 ⇒ presentBlocked，不呈现回执、不关 sheet", async () => {
    const { onDismiss, updateIsolatedMargin } = await confirm({ gateKind: "NeedsEnableTrading" });

    expect(mocks.presentBlocked).toHaveBeenCalledWith({ kind: "gate", gate: "NeedsEnableTrading" });
    expect(mocks.present).not.toHaveBeenCalled();
    expect(updateIsolatedMargin).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
  });
});
