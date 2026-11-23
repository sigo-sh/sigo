// 确认 sheet 只消费呈现时冻结的 payload（所见即所签）：在场期间的新请求被谢绝、不换内容；确认键回接恰好一次
// 并就地转 spinner。取消 / 划走 / 卸载的结算归 sheet 会话，由 `usePerpsPlaceOrderActions.test.tsx` 钉。
import { act, createElement } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type Root } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PerpsPlaceOrderConfirmPayload } from "@sigla/perps";

import { useSheetWith, type SubjectSheet } from "../../../../ui";
import { nativeSheetFake } from "../../../../ui/testing";
import type { PerpsOrderConfirmRequest } from "../usePerpsPlaceOrderActions";
import { OrderConfirmSheet } from "./OrderConfirmSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Text: "Text",
  View: "View",
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@sigla/trade-settings", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMaxSlippageBps: () => 800,
}));
vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../../ui/infra/sheet/useSheet")),
}));
vi.mock("../../DontShowAgainRow", () => ({
  useDontShowOrderConfirmAgain: () => ({
    isDontShowAgain: false,
    setDontShowAgain: () => undefined,
  }),
}));
// 摘要内容本身由 ConfirmSheet.test.tsx 覆盖；这里只要一个能把 props 交回来的替身。
vi.mock("./ConfirmSheet", () => ({
  ConfirmSheet: (props: Record<string, unknown>) => createElement("ConfirmSheet", props),
}));

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });
const roots: Root[] = [];

const snapshotMarket = { coin: "BTC" };
const snapshotConfirmation = { tif: null, reduceOnly: true };
const pending = {
  side: "buy",
  market: snapshotMarket,
  confirmation: snapshotConfirmation,
} as unknown as PerpsPlaceOrderConfirmPayload;
const nextPending = {
  ...pending,
  side: "sell",
  market: { coin: "ETH" },
  fields: { tab: "limit", size: "0.02" },
  confirmation: { tif: "Alo", reduceOnly: false },
} as unknown as PerpsPlaceOrderConfirmPayload;

async function mount() {
  let sheet: SubjectSheet<PerpsOrderConfirmRequest, void> | undefined;
  function Host() {
    sheet = useSheetWith<PerpsOrderConfirmRequest>();
    return <OrderConfirmSheet sheet={sheet} />;
  }
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  roots.push(renderer);
  await act(async () => {
    renderer.render(
      <I18nProvider i18n={i18n}>
        <Host />
      </I18nProvider>,
    );
  });
  const confirmSheet = () => renderer.container.queryAll((el) => el.type === "ConfirmSheet")[0];
  return { sheet: () => sheet as SubjectSheet<PerpsOrderConfirmRequest, void>, confirmSheet };
}

describe("OrderConfirmSheet", () => {
  beforeEach(() => nativeSheetFake.reset());
  afterEach(async () => {
    for (const root of roots.splice(0)) await act(async () => root.unmount());
  });

  it("只呈现本次请求冻结的 market 与 summary snapshot", async () => {
    const { sheet, confirmSheet } = await mount();
    await act(async () => {
      void sheet().present({ pending, confirm: () => undefined });
    });
    expect(confirmSheet()?.props.market).toBe(snapshotMarket);
    expect(confirmSheet()?.props.confirmation).toBe(snapshotConfirmation);
    expect(confirmSheet()?.props.isSubmitting).toBe(false);
  });

  it("按确认 = 回接一次 + 就地转 spinner，sheet 不自关（由调用方在 run() 落地后收）", async () => {
    const confirm = vi.fn();
    const { sheet, confirmSheet } = await mount();
    await act(async () => {
      void sheet().present({ pending, confirm });
    });
    await act(async () => (confirmSheet()?.props as { onConfirm: () => void }).onConfirm());

    expect(confirm).toHaveBeenCalledOnce();
    expect(confirmSheet()?.props.isSubmitting).toBe(true);
    expect(nativeSheetFake.sheet("order-confirm-native-sheet").dismissCalls).toBe(0);
  });

  it("在场期间的新请求被谢绝，正在看的内容不被换掉；关闭后的新请求呈现新 payload 且 spinner 复位", async () => {
    const { sheet, confirmSheet } = await mount();
    await act(async () => {
      void sheet().present({ pending, confirm: () => undefined });
    });
    await act(async () => (confirmSheet()?.props as { onConfirm: () => void }).onConfirm());

    let second: Promise<{ status: string }> | undefined;
    await act(async () => {
      second = sheet().present({ pending: nextPending, confirm: () => undefined });
    });
    await expect(second).resolves.toEqual({ status: "declined" });
    expect(confirmSheet()?.props.market).toBe(snapshotMarket);

    await act(async () => nativeSheetFake.sheet("order-confirm-native-sheet").userDismiss());
    await act(async () => {
      void sheet().present({ pending: nextPending, confirm: () => undefined });
    });
    expect(confirmSheet()?.props.side).toBe("sell");
    expect(confirmSheet()?.props.market).toBe(nextPending.market);
    expect(confirmSheet()?.props.isSubmitting).toBe(false);
  });
});
