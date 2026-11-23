// 改单确认卡 / 回执行（SIGLA-1837）：逐笔「原值 → 新值」，确认 / 拒绝两键；结算后逐笔结论（被拒且原单已撤点明）。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { ModifyApprovalCard, ModifyReceiptCard } from "@sigla/trade-execution";

import { BotModifyApprovalCard, BotModifyReceipt } from "./BotModifyCard";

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

const TARGET: ModifyApprovalCard["rows"][number]["target"] = {
  oid: 11,
  marketType: "perp",
  coin: "ETH",
  asset: 4,
  label: "ETH",
  side: "buy",
  orderType: "Limit",
  kind: "limit",
  tpsl: null,
  isMarket: false,
  reduceOnly: false,
  isPositionTpsl: false,
  cloid: null,
  from: { limitPx: "1789.3", size: "0.0112", triggerPx: null },
  to: { limitPx: "1744.5", size: null, triggerPx: null },
};

const CARD: ModifyApprovalCard = {
  toolCallId: "call-1",
  approvalId: "a-1",
  intent: {
    venue: "hl",
    network: "testnet",
    account: "0xabc",
    action: "modify",
    targets: [TARGET],
  },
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
      oid: 11,
      label: "ETH",
      direction: "long",
      target: TARGET,
      changes: [{ field: "limitPx", from: "1789.3", to: "1744.5" }],
      outcome: null,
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

describe("BotModifyApprovalCard", () => {
  it("待确认：原值 → 新值，确认键回 approve", async () => {
    const onAnswer = vi.fn();
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <BotModifyApprovalCard
          card={CARD}
          untrustedDomains={null}
          answering={null}
          error={null}
          onAnswer={onAnswer}
        />,
      ),
    );
    expect(texts(renderer)).toContain("1,789.3 → 1,744.5");
    const [confirm] = renderer.container.queryAll(
      (element) =>
        element.type === "Button" &&
        (element.props as { testID?: string }).testID === "bot-modify-call-1-confirm",
    );
    (confirm!.props as { onPress: () => void }).onPress();
    expect(onAnswer).toHaveBeenCalledWith(true);
    await act(async () => renderer.unmount());
  });

  it("结算：被拒且原单已撤单独一句", async () => {
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <BotModifyApprovalCard
          card={{
            ...CARD,
            status: "done",
            outcome: { status: "done", targets: [] },
            rows: [
              {
                ...CARD.rows[0]!,
                outcome: {
                  oid: 11,
                  status: "rejected_cancelled",
                  newOid: null,
                  hlMessage: null,
                  hlStatus: "canceled",
                },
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
    expect(texts(renderer)).toContain(
      "Rejected. Hyperliquid had already cancelled the original order.",
    );
    await act(async () => renderer.unmount());
  });
});

describe("BotModifyReceipt", () => {
  it("几笔里改成几笔", async () => {
    const card: ModifyReceiptCard = {
      approvalId: "a-1",
      intent: CARD.intent,
      outcome: { status: "done", targets: [] },
      total: 2,
      modified: 1,
    };
    const renderer = createRoot();
    await act(async () => renderer.render(<BotModifyReceipt card={card} />));
    expect(texts(renderer)).toContain("1 of 2 modified");
    await act(async () => renderer.unmount());
  });
});
