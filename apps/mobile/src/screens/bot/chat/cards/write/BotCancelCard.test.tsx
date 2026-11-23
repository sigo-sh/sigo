// 撤单确认卡 / 回执行（SIGLA-1836）：按 oid / twapId 快照 + 预览行渲染，确认 / 拒绝两键；结算后逐笔出结论。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { CancelApprovalCard, CancelReceiptCard } from "@sigla/trade-execution";

import { BotCancelApprovalCard, BotCancelReceipt } from "./BotCancelCard";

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

const ROW_DETAIL = {
  kind: "order" as const,
  id: 11,
  marketType: "perp" as const,
  label: "BTC",
  side: "buy" as const,
  orderType: "Limit",
  limitPx: "90000",
  triggerPx: null,
  size: "0.001",
  reduceOnly: false,
};

const CARD: CancelApprovalCard = {
  toolCallId: "call-1",
  approvalId: "a-1",
  intent: {
    venue: "hl",
    network: "testnet",
    account: "0xabc",
    action: "cancel",
    selection: "orders",
    coinFilter: null,
    targets: [{ kind: "order", marketType: "perp", coin: "BTC", asset: 0, oid: 11 }],
  },
  preview: null,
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
  rows: [
    {
      kind: "order",
      id: 11,
      label: "BTC",
      detail: ROW_DETAIL,
      outcome: null,
      partialFillSize: null,
    },
  ],
};

function flatten(element: TestInstance | string): string {
  if (typeof element === "string") return element;
  return element.children.map(flatten).join("");
}

function texts(renderer: Root): string[] {
  return renderer.container.queryAll((element) => element.type === "Text").map(flatten);
}

describe("BotCancelApprovalCard", () => {
  it("待确认：逐行列单，确认键回 approve", async () => {
    const onAnswer = vi.fn();
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <BotCancelApprovalCard
          card={CARD}
          untrustedDomains={null}
          answering={null}
          error={null}
          onAnswer={onAnswer}
        />,
      ),
    );
    expect(texts(renderer)).toContain("Long Limit 0.001 @ 90,000");
    const [confirm] = renderer.container.queryAll(
      (element) =>
        element.type === "Button" &&
        (element.props as { testID?: string }).testID === "bot-cancel-call-1-confirm",
    );
    (confirm!.props as { onPress: () => void }).onPress();
    expect(onAnswer).toHaveBeenCalledWith(true);
    await act(async () => renderer.unmount());
  });

  it("结算后逐笔区分：撤前部分成交", async () => {
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <BotCancelApprovalCard
          card={{
            ...CARD,
            status: "done",
            outcome: { status: "done", targets: [] },
            rows: [
              {
                ...CARD.rows[0]!,
                outcome: {
                  kind: "order",
                  id: 11,
                  status: "cancelled",
                  filledSize: "0.0004",
                  hlStatus: "canceled",
                },
                partialFillSize: "0.0004",
              },
            ],
          }}
          untrustedDomains={null}
          answering={null}
          error={null}
          onAnswer={vi.fn()}
        />,
      ),
    );
    expect(texts(renderer)).toContain("Cancelled after 0.0004 filled");
    await act(async () => renderer.unmount());
  });
});

describe("BotCancelReceipt", () => {
  it("撤掉几笔", async () => {
    const card: CancelReceiptCard = {
      approvalId: "a-1",
      intent: CARD.intent,
      outcome: { status: "done", targets: [] },
      total: 2,
      cancelled: 1,
    };
    const renderer = createRoot();
    await act(async () => renderer.render(<BotCancelReceipt card={card} />));
    expect(texts(renderer)).toContain("1 of 2 cancelled");
    await act(async () => renderer.unmount());
  });
});
