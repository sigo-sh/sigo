// 仓位止盈止损确认卡 / 回执行（SIGLA-1837）：按意图渲染 tp / trailing sl + 要替换的旧单，确认 / 拒绝两键；结算后逐腿结论。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { PositionTpslApprovalCard, PositionTpslReceiptCard } from "@sigla/trade-execution";

import { BotPositionTpslApprovalCard, BotPositionTpslReceipt } from "./BotPositionTpslCard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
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
  // `<Plural>` 展开成 `<Trans>`：替身只回原文（复数分支不在本测试断言内）
  const Trans = ({ message, id }: { message?: string; id?: string }) => message ?? id ?? "";
  return { Trans, useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
vi.mock("../../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888", long: "#0f0", warning: "#fa0" }),
}));
vi.mock("../../../../../ui", () => ({
  Icon: "Ionicons",
  Button: "Button",
  FieldError: "FieldError",
  Tag: "Tag",
}));

const CARD: PositionTpslApprovalCard = {
  toolCallId: "call-1",
  approvalId: "a-1",
  intent: {
    venue: "hl",
    network: "testnet",
    account: "0xabc",
    action: "position_tpsl",
    coin: "ETH",
    asset: 4,
    label: "ETH",
    side: "sell",
    tpTriggerPx: "2465.9",
    sl: { kind: "trailing", retracement: { kind: "pct", value: "2" }, activationPx: "2353.8" },
    replaces: [{ oid: 9, slot: "sl", orderType: "Stop Market", triggerPx: "2017" }],
  },
  preview: {
    asOf: "t",
    markPx: "2241.7",
    entryPx: "2240",
    positionSize: "0.0107",
    tpTriggerPx: "2465.9",
    slTriggerPx: null,
    activationPx: "2353.8",
  },
  positionSide: "long",
  deadline: "2026-10-31T00:05:00.000Z",
  auto: false,
  readThirdPartyText: false,
  taintSources: [],
  skillsInContext: [],
  executionTargets: [],
  confirmNotice: null,
  webhook: null,
  outcome: null,
  status: "pending",
};

function flatten(element: TestInstance | string): string {
  if (typeof element === "string") return element;
  return element.children.map(flatten).join("");
}

function texts(renderer: Root): string[] {
  return renderer.container.queryAll((element) => element.type === "Text").map(flatten);
}

describe("BotPositionTpslApprovalCard", () => {
  it("待确认：多仓标题、tp + trailing、要替换的旧单，确认键回 approve", async () => {
    const onAnswer = vi.fn();
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <BotPositionTpslApprovalCard
          card={CARD}
          untrustedDomains={null}
          answering={null}
          error={null}
          onAnswer={onAnswer}
        />,
      ),
    );
    const all = texts(renderer);
    expect(all).toContain("Set TP/SL on your ETH long?");
    expect(all).toContain("trigger 2,465.9");
    expect(all).toContain("2% from the best price · starts at 2,353.8");
    expect(all).toContain("Replaces Stop Market · 2,017");
    const [confirm] = renderer.container.queryAll(
      (element) =>
        element.type === "Button" &&
        (element.props as { testID?: string }).testID === "bot-tpsl-call-1-confirm",
    );
    (confirm!.props as { onPress: () => void }).onPress();
    expect(onAnswer).toHaveBeenCalledWith(true);
    await act(async () => renderer.unmount());
  });
});

describe("BotPositionTpslReceipt", () => {
  it("几腿挂上", async () => {
    const card: PositionTpslReceiptCard = {
      approvalId: "a-1",
      intent: CARD.intent,
      outcome: {
        status: "done",
        legs: [{ slot: "tp", kind: "trigger", status: "placed", oid: 1, hlMessage: null }],
        replaced: [],
      },
    };
    const renderer = createRoot();
    await act(async () => renderer.render(<BotPositionTpslReceipt card={card} />));
    expect(texts(renderer)).toContain("1 of 1 set");
    await act(async () => renderer.unmount());
  });
});
