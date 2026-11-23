// TWAP / 逐仓保证金 / 杠杆确认卡与回执行（SIGLA-1838）：一张卡按 kind 出行，确认 / 拒绝两键；结算后一句结论。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { SingleActionWriteCard } from "@sigla/trade-execution";

import {
  BotSingleActionWriteApprovalCard,
  BotSingleActionWriteReceipt,
} from "./BotSingleActionWriteCard";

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
  toneClass: (tone: string) => `text-${tone}`,
}));

const BASE = {
  toolCallId: "call-1",
  approvalId: "a-1",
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
} as const;
const INTENT = {
  venue: "hl",
  network: "mainnet",
  account: "0xabc",
  coin: "ETH",
  asset: 4,
  label: "ETH",
} as const;
const TWAP: SingleActionWriteCard = {
  ...BASE,
  kind: "twap",
  intent: {
    ...INTENT,
    action: "twap",
    marketType: "perp",
    side: "sell",
    size: "0.5",
    notionalUsd: null,
    minutes: 60,
    randomize: false,
    reduceOnly: true,
  },
  preview: {
    asOf: "t",
    markPx: "2240",
    size: "0.5",
    notionalUsd: "1120.00",
    suborders: 121,
    suborderSize: "0.0045",
    leverage: 20,
  },
};

function flatten(element: TestInstance | string): string {
  if (typeof element === "string") return element;
  return element.children.map(flatten).join("");
}
const texts = (renderer: Root) =>
  renderer.container.queryAll((element) => element.type === "Text").map(flatten);

describe("BotSingleActionWriteApprovalCard", () => {
  it("TWAP 待确认：标题、总额 / 时长 / 子单 / reduce-only，确认键回 approve", async () => {
    const onAnswer = vi.fn();
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <BotSingleActionWriteApprovalCard
          card={TWAP}
          untrustedDomains={null}
          answering={null}
          error={null}
          onAnswer={onAnswer}
        />,
      ),
    );
    const all = texts(renderer);
    expect(all).toContain("Start a TWAP to sell 0.5 ETH?");
    expect(all).toContain("0.5 · ≈ $1,120.00");
    expect(all).toContain("60 min");
    expect(all).toContain("~121 × 0.0045");
    expect(all).toContain("Reduce only");
    const [confirm] = renderer.container.queryAll(
      (element) =>
        element.type === "Button" &&
        (element.props as { testID?: string }).testID === "bot-single-write-call-1-confirm",
    );
    (confirm!.props as { onPress: () => void }).onPress();
    expect(onAnswer).toHaveBeenCalledWith(true);
    await act(async () => renderer.unmount());
  });

  it("杠杆结算失败：一句原因", async () => {
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <BotSingleActionWriteApprovalCard
          card={{
            ...BASE,
            kind: "leverage",
            intent: { ...INTENT, action: "leverage", leverage: 3, marginMode: "cross" },
            preview: null,
            status: "rejected",
            outcome: {
              status: "rejected",
              failure: "margin_mode_locked",
              twapId: null,
              marginUsd: null,
              liquidationPx: null,
              leverage: null,
              marginMode: null,
            },
          }}
          untrustedDomains={null}
          answering={null}
          error={null}
          onAnswer={vi.fn()}
        />,
      ),
    );
    const all = texts(renderer);
    expect(all).toContain("Set ETH to 3x cross?");
    expect(all).toContain("Not changed: the margin mode can't change while a position is open.");
    await act(async () => renderer.unmount());
  });
});

describe("BotSingleActionWriteReceipt", () => {
  it("保证金回执带新保证金", async () => {
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <BotSingleActionWriteReceipt
          card={{
            approvalId: "a-1",
            kind: "isolated_margin",
            intent: {
              ...INTENT,
              action: "isolated_margin",
              positionSide: "long",
              amountUsd: "5",
              targetLeverage: null,
            },
            outcome: {
              status: "done",
              twapId: null,
              marginUsd: "16.983664",
              liquidationPx: null,
              leverage: null,
              marginMode: null,
            },
          }}
        />,
      ),
    );
    expect(texts(renderer)).toContain("Done · margin $16.983664");
    await act(async () => renderer.unmount());
  });
});
