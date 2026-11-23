// 批量下单确认卡 / 回执卡（SIGLA-2209）：每笔一块竖排（方向 / 币 / 类型 + 数量 · 名义 · 限价 · TIF · reduce-only），合计 + 「各笔独立成交」，
// 整批 Reject all / Approve all N 两键；回执逐笔（挂上 / 成交 / 被拒 + 原因 / 未知）。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type {
  BatchOrderApprovalCard,
  BatchOrderReceiptCard,
  BatchOrderRow,
} from "@sigla/trade-execution";

import { BotBatchOrderApprovalCard, BotBatchOrderReceipt } from "./BotBatchOrderCard";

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
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});
vi.mock("../../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#888", long: "#0f0", warning: "#fa0" }),
}));
vi.mock("../../../../../ui", () => ({
  Icon: "Ionicons",
  Button: "Button",
  FieldError: "FieldError",
  toneClass: (tone: string | undefined) => `tone-${tone ?? "none"}`,
}));

const QUOTE = (price: string, size: string, notionalUsd: string) => ({
  asOf: "2026-10-31T00:00:00.000Z",
  markPx: price,
  price,
  size,
  notionalUsd,
  adverseDeviationPct: "0.0000",
  leverage: 20,
  maxSize: null,
  tpTriggerPx: null,
  slTriggerPx: null,
});

const ROWS: BatchOrderRow[] = [
  {
    leg: {
      coin: "HYPE",
      label: "HYPE",
      side: "buy",
      size: "25",
      notionalUsd: null,
      orderType: "limit",
      limitPx: "38.5",
      tif: "Gtc",
      reduceOnly: false,
    },
    baseCoin: "HYPE",
    quote: QUOTE("38.5", "25", "962.50"),
    outcome: null,
  },
  {
    leg: {
      coin: "BTC",
      label: "BTC",
      side: "sell",
      size: "0.012",
      notionalUsd: null,
      orderType: "market",
      limitPx: null,
      tif: "Ioc",
      reduceOnly: true,
    },
    baseCoin: "BTC",
    quote: QUOTE("85000", "0.012", "1054.70"),
    outcome: null,
  },
];

const CARD: BatchOrderApprovalCard = {
  toolCallId: "call-1",
  approvalId: "a-1",
  intent: {
    venue: "hl",
    network: "testnet",
    account: "0xabc",
    action: "order",
    marketType: "perp",
    orders: ROWS.map((row) => row.leg),
  },
  rows: ROWS,
  totalNotionalUsd: "2017.20",
  deadline: "2026-10-31T00:05:00.000Z",
  auto: false,
  readThirdPartyText: false,
  taintSources: [],
  skillsInContext: [],
  executionTargets: ["computer"],
  confirmNotice: null,
  webhook: null,
  status: "pending",
  failure: null,
  tally: null,
};

function flatten(element: TestInstance | string): string {
  if (typeof element === "string") return element;
  return element.children.map(flatten).join("");
}

function byTestID(renderer: Root, testID: string): TestInstance {
  const [found] = renderer.container.queryAll(
    (element) => (element.props as { testID?: string }).testID === testID,
  );
  if (found === undefined) throw new Error(`no ${testID}`);
  return found;
}

async function render(element: React.ReactElement): Promise<Root> {
  const renderer = createRoot();
  await act(async () => renderer.render(element));
  return renderer;
}

describe("BotBatchOrderApprovalCard", () => {
  it("待确认：逐笔块 + 合计 + 来源行 + Reject all / Approve all N", async () => {
    const onAnswer = vi.fn();
    const renderer = await render(
      <BotBatchOrderApprovalCard
        card={CARD}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={onAnswer}
      />,
    );
    const id = "bot-batch-order-call-1";
    expect(flatten(byTestID(renderer, `${id}-meta`))).toBe("Perp · Testnet");
    expect(flatten(byTestID(renderer, `${id}-order-0`))).toContain(
      "BuyHYPELimit25 HYPE · ≈ $962.50 · Limit 38.5 · GTC",
    );
    expect(flatten(byTestID(renderer, `${id}-order-1-line`))).toBe(
      "0.012 BTC · ≈ $1,054.70 · IOC · Reduce only",
    );
    expect(flatten(byTestID(renderer, `${id}-total`))).toBe("$2,017.20");
    expect(flatten(byTestID(renderer, `${id}-source`))).toContain("Used its computer");
    const buttons = renderer.container.queryAll((element) => element.type === "Button");
    expect(buttons.map(flatten)).toEqual(["Reject all", "Approve all 2"]);
    for (const button of buttons) (button.props as { onPress: () => void }).onPress();
    expect(onAnswer.mock.calls).toEqual([[false], [true]]);
    await act(async () => renderer.unmount());
  });

  it("整批没发：不出按钮，给整批原因", async () => {
    const renderer = await render(
      <BotBatchOrderApprovalCard
        card={{ ...CARD, status: "failed", failure: "kill_switch" }}
        untrustedDomains={null}
        answering={null}
        error={null}
        onAnswer={vi.fn()}
      />,
    );
    expect(renderer.container.queryAll((element) => element.type === "Button")).toHaveLength(0);
    expect(flatten(byTestID(renderer, "bot-batch-order-call-1-status"))).toBe(
      "Not placed: bot trading is stopped. Resume it in Bot settings.",
    );
    await act(async () => renderer.unmount());
  });
});

describe("BotBatchOrderReceipt", () => {
  it("回执逐笔：标题计数 + 每笔状态（成交带均价 / 被拒带原因 / 未知提示先查 Orders）", async () => {
    const receipt: BatchOrderReceiptCard = {
      approvalId: "a-1",
      intent: CARD.intent,
      rows: [
        { ...ROWS[0]!, outcome: { status: "rejected", failure: "post_only_would_match" } },
        { ...ROWS[1]!, outcome: { status: "filled", filledSize: "0.012", avgPx: "87891" } },
        { ...ROWS[0]!, outcome: { status: "unknown" } },
      ],
      totalNotionalUsd: "2017.20",
      status: "sent",
      failure: null,
      tally: { sent: 3, placed: 1, rejected: 1, unknown: 1 },
    };
    const renderer = await render(<BotBatchOrderReceipt card={receipt} />);
    const id = "bot-approval-receipt-a-1";
    expect(flatten(byTestID(renderer, `${id}-meta`))).toBe(
      "1 went through · 1 rejected · 1 unknown",
    );
    expect(flatten(byTestID(renderer, `${id}-order-0-status`))).toBe("Rejected");
    expect(flatten(byTestID(renderer, `${id}-order-0-reason`))).toBe(
      "Post-only order would have matched immediately.",
    );
    expect(flatten(byTestID(renderer, `${id}-order-1-reason`))).toBe("Avg. price 87,891");
    expect(flatten(byTestID(renderer, `${id}-order-2-reason`))).toBe(
      "No reply for this one. Check Orders before trying again.",
    );
    expect(renderer.container.queryAll((element) => element.type === "Button")).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});
