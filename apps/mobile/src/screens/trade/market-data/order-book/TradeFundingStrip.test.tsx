import { act, type ReactElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot, type AssetCtx } from "@sigla/perps";
import { createTestPerpsRuntime, type TestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { TradeFundingStrip } from "./TradeFundingStrip";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）；ui 入口本身会拖进整棵原生依赖
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual<typeof import("../../../../ui/foundation/toneClass")>(
    "../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../ui/trading/signed-text/SignedText")>(
    "../../../../ui/trading/signed-text/SignedText",
  )),
}));
vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => `${text}${part}${String(values[index] ?? "")}`, ""),
  }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));

/** 真 `useAssetCtx` 跑在 fake perps runtime 上：给了 ctx 就在 `activeAssetCtx` 订阅建立后推一帧。 */
let runtime: TestPerpsRuntime;
function seedRuntime(ctxs: Record<string, AssetCtx> = {}): void {
  runtime = createTestPerpsRuntime({ assetCtxs: ctxs });
}

function textContent(instance: TestInstance): string {
  return instance.children
    .map((child) => (typeof child === "string" ? child : textContent(child)))
    .join("");
}

function queryByText(container: TestInstance, text: string): TestInstance[] {
  return container.queryAll((element) => textContent(element) === text);
}

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function withRuntime(children: ReactNode): ReactElement {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(perpsRuntimeSlot, runtime),
        ]}
      >
        {children}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

/** 渲染后冲掉订阅建立与首帧推送：订阅在微任务里建立，ctx feed 按 rAF 合帧（本文件开了假时钟，手动推一帧）。 */
async function renderStrip(coin = "BTC") {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => renderer.render(withRuntime(<TradeFundingStrip coin={coin} />)));
  await act(async () => undefined);
  await act(async () => vi.advanceTimersToNextFrame());
  return renderer;
}

function assetCtx(funding: string): AssetCtx {
  return {
    dayNtlVlm: "1234567.9",
    funding,
    openInterest: "1234.56789",
    prevDayPx: "60000",
    markPx: "61500",
    midPx: "61498",
    oraclePx: "61490",
    premium: "0",
  };
}

describe("TradeFundingStrip", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:47:26.000Z"));
    seedRuntime();
  });
  afterEach(() => vi.useRealTimers());

  it("整点前最后半秒显示零倒计时", async () => {
    vi.setSystemTime(new Date("2026-01-01T00:59:59.500Z"));
    const renderer = await renderStrip();

    expect(textContent(getByTestId(renderer.container, "trade-funding-countdown"))).toBe(
      " / 00:00:00",
    );

    await act(async () => renderer.unmount());
  });

  it("正费率照稿渲染「费率 / 倒计时」并染多头色", async () => {
    seedRuntime({ BTC: assetCtx("0.0000125") });
    const renderer = await renderStrip();

    expect(queryByText(renderer.container, "Funding / Countdown")).not.toHaveLength(0);
    const rate = getByTestId(renderer.container, "trade-funding-rate");
    expect(textContent(rate)).toBe("0.0013%");
    expect(rate.props.className).toContain("text-long");
    expect(textContent(getByTestId(renderer.container, "trade-funding-countdown"))).toBe(
      " / 00:12:34",
    );

    await act(async () => renderer.unmount());
  });

  it("负费率染空头色", async () => {
    seedRuntime({ BTC: assetCtx("-0.0000125") });
    const renderer = await renderStrip();

    const rate = getByTestId(renderer.container, "trade-funding-rate");
    expect(textContent(rate)).toBe("-0.0013%");
    expect(rate.props.className).toContain("text-short");

    await act(async () => renderer.unmount());
  });

  it("Ticker 未就绪时不伪造零费率，倒计时仍占位", async () => {
    const renderer = await renderStrip();

    const rate = getByTestId(renderer.container, "trade-funding-rate");
    expect(textContent(rate)).toBe("—");
    expect(rate.props.className).toContain("text-text-3");
    expect(queryByText(renderer.container, "0.0000%")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("订阅键原样使用 canonical dex:coin", async () => {
    const renderer = await renderStrip("xyz:GOLD");

    expect(runtime.sdk.activeKeys()).toContain("activeAssetCtx:xyz:GOLD");

    await act(async () => renderer.unmount());
  });
});
