// 下单确认卡 / 回执行（SIGLA-1832）：按意图 + 报价快照渲染方向 / 市场 / 数量 / 保护价 / 金额，确认 / 拒绝两键；结算后按结论出状态行。
import { act } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { OrderApprovalCard, OrderReceiptCard } from "@sigla/trade-execution";

import { BotOrderApprovalCard, BotOrderReceipt } from "./BotOrderCard";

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
  Tag: "Tag",
}));

const INTENT: OrderApprovalCard["intent"] = {
  venue: "hl",
  network: "testnet",
  account: "0xabc",
  action: "order",
  marketType: "perp",
  coin: "BTC",
  label: "BTC",
  side: "buy",
  size: null,
  notionalUsd: "300",
  orderType: "market",
  limitPx: null,
  tif: "Ioc",
  reduceOnly: false,
  tpTriggerPx: null,
  slTriggerPx: null,
  closeFraction: null,
};

const CARD: OrderApprovalCard = {
  toolCallId: "call-1",
  approvalId: "a-1",
  intent: INTENT,
  preview: {
    asOf: "2026-10-31T00:00:00.000Z",
    markPx: "81726",
    price: "84177",
    size: "0.00367",
    notionalUsd: "299.93",
    adverseDeviationPct: "2.9990",
    leverage: 10,
    maxSize: "0.01226",
    tpTriggerPx: null,
    slTriggerPx: null,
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
  closePercent: null,
  closes: null,
};

function flatten(element: TestInstance | string): string {
  if (typeof element === "string") return element;
  return element.children.map(flatten).join("");
}

function texts(renderer: Root): string[] {
  return renderer.container
    .queryAll((element) => element.type === "Text" || element.type === "Tag")
    .map(flatten);
}

async function renderCard(
  card: OrderApprovalCard,
  onAnswer = vi.fn(),
  untrustedDomains: readonly string[] | null = null,
): Promise<Root> {
  const renderer = createRoot();
  await act(async () =>
    renderer.render(
      <BotOrderApprovalCard
        card={card}
        untrustedDomains={untrustedDomains}
        answering={null}
        error={null}
        onAnswer={onAnswer}
      />,
    ),
  );
  return renderer;
}

describe("BotOrderApprovalCard", () => {
  it("平仓卡（SIGLA-1836）：标题 / 方向 / 平仓比例换成平仓口径", async () => {
    const renderer = await renderCard({
      ...CARD,
      intent: {
        ...INTENT,
        side: "sell",
        notionalUsd: null,
        reduceOnly: true,
        closeFraction: "0.5",
      },
      closePercent: "50",
      closes: "long",
    });
    const lines = texts(renderer);
    expect(lines).toContain("Close this position?");
    expect(lines).toContain("Close long");
    expect(lines).toContain("50%");
    await act(async () => renderer.unmount());
  });

  it("污染来源（ADR-0292 §1）：资金写卡列「本次读过：…」", async () => {
    const tainted = await renderCard({
      ...CARD,
      readThirdPartyText: true,
      taintSources: [
        { kind: "web", ref: "coindesk.com" },
        { kind: "desktop", ref: "desktop__read_file" },
      ],
    });
    expect(texts(tainted)).toContain(
      "Read in this run: Web · coindesk.com; Your computer · desktop__read_file",
    );
    await act(async () => tainted.unmount());
  });

  it("上下文读过第三方文本（tainted_context，SIGLA-1834）→ 卡上标「读过第三方文本」；没读过不标", async () => {
    const tainted = await renderCard({ ...CARD, readThirdPartyText: true });
    expect(texts(tainted)).toContain("Read third-party text");
    await act(async () => tainted.unmount());
    const clean = await renderCard(CARD);
    expect(texts(clean)).not.toContain("Read third-party text");
    await act(async () => clean.unmount());
  });

  it("用过云电脑（SIGLA-2208）：来源块一行一个来源，与第三方文本行并列", async () => {
    const computer = await renderCard({ ...CARD, executionTargets: ["computer"] }, undefined, [
      "blockworks.co",
    ]);
    expect(texts(computer)).toEqual(
      expect.arrayContaining([
        "Used its computer",
        "Values may come from script output. Check each one.",
        "blockworks.co",
      ]),
    );
    await act(async () => computer.unmount());
  });

  it("webhook 来件唤起（SIGLA-2445）：卡头标外部来件 + Routine 名，列信号快照与没过的校验；别的来源不出", async () => {
    const webhook = await renderCard({
      ...CARD,
      webhook: {
        routineName: "TV alert",
        receivedAt: "2026-10-31T00:09:48.000Z",
        secondsBeforeCard: 12,
        ticker: "BTCUSDT",
        action: "sell",
        price: "50000",
        deviationPct: "48.51",
        failedChecks: ["webhook_action_mismatch", "webhook_price_deviation"],
      },
    });
    const lines = texts(webhook);
    expect(lines).toEqual(
      expect.arrayContaining([
        "Triggered by an external webhook · TV alert",
        "Signal: SELL BTCUSDT @ 50000",
        "The order’s direction doesn’t match the signal.",
        "The signal price is 48.51% away from the mark price.",
      ]),
    );
    expect(lines.some((line) => line.endsWith("12s before this card"))).toBe(true);
    await act(async () => webhook.unmount());
    const plain = await renderCard(CARD);
    expect(texts(plain)).not.toContain("Triggered by an external webhook · TV alert");
    await act(async () => plain.unmount());
  });

  it("Routine 转人审（SIGLA-1835）：授权未开 / 预算用完在待确认卡上说明", async () => {
    const off = await renderCard({ ...CARD, confirmNotice: "delegation_inactive" });
    expect(texts(off)).toContain("Bot trading is off. Turn it on on your phone, then confirm.");
    await act(async () => off.unmount());
    const spent = await renderCard({ ...CARD, confirmNotice: "budget_exhausted" });
    expect(texts(spent)).toContain("This routine used up its auto-trading budget.");
    await act(async () => spent.unmount());
    // SIGLA-1997：自定义端点
    const endpoint = await renderCard({ ...CARD, confirmNotice: "custom_endpoint" });
    expect(texts(endpoint)).toContain(
      "A custom endpoint model replied in this chat, so every order here needs your confirmation.",
    );
    await act(async () => endpoint.unmount());
    // SIG-80：Telegram 入口只能在手机确认（本壳就是手机，文案说「在这里确认」）
    const telegram = await renderCard({ ...CARD, confirmNotice: "channel_entry" });
    expect(texts(telegram)).toContain("Started from Telegram, so confirm this here in the app.");
    await act(async () => telegram.unmount());
  });

  it("待确认：方向 + 市场 + 报价快照（数量 / 保护价 / 金额 / 杠杆），Decline / Confirm order 两键", async () => {
    const onAnswer = vi.fn();
    const renderer = await renderCard(CARD, onAnswer);
    const lines = texts(renderer);
    expect(lines).toEqual(
      expect.arrayContaining([
        "Place this order?",
        "Long",
        "BTC",
        "0.00367 BTC",
        "Market · protected at 84,177",
        "$299.93",
        "10x",
      ]),
    );
    const buttons = renderer.container.queryAll((element) => element.type === "Button");
    expect(buttons.map(flatten)).toEqual(["Decline", "Confirm order"]);
    for (const button of buttons) (button.props as { onPress: () => void }).onPress();
    expect(onAnswer.mock.calls).toEqual([[false], [true]]);
    await act(async () => renderer.unmount());
  });

  it("没下成（保证金不足）：不出按钮，状态行附可开量", async () => {
    const renderer = await renderCard({
      ...CARD,
      status: "rejected",
      outcome: { status: "rejected", failure: "insufficient_margin", maxSize: "0.002" },
    });
    expect(renderer.container.queryAll((element) => element.type === "Button")).toEqual([]);
    expect(texts(renderer)).toContain(
      "Not placed: not enough margin. You can trade up to 0.002 BTC right now.",
    );
    await act(async () => renderer.unmount());
  });
});

describe("BotOrderApprovalCard · 闸内自动执行（SIGLA-1833）", () => {
  it("标题换成自动下单、不出按钮；底线拒单给可操作的一句话", async () => {
    const renderer = await renderCard({
      ...CARD,
      auto: true,
      deadline: null,
      status: "rejected",
      outcome: { status: "rejected", failure: "kill_switch" },
    });
    expect(renderer.container.queryAll((element) => element.type === "Button")).toEqual([]);
    expect(texts(renderer)).toEqual(
      expect.arrayContaining([
        "Placed within your auto-trading limits",
        "Not placed: bot trading is stopped. Resume it in Bot settings.",
      ]),
    );
    await act(async () => renderer.unmount());
  });
});

describe("BotOrderReceipt", () => {
  it("成交回执：Order · Long BTC · $300 + 成交量与均价", async () => {
    const card: OrderReceiptCard = {
      approvalId: "a-1",
      intent: INTENT,
      outcome: { status: "filled", filledSize: "0.00367", avgPx: "84177" },
      closePercent: null,
      closes: null,
    };
    const renderer = createRoot();
    await act(async () => renderer.render(<BotOrderReceipt card={card} />));
    const lines = texts(renderer);
    expect(lines.some((line) => line.startsWith("Order · Long BTC · $300"))).toBe(true);
    expect(lines).toContain("Filled 0.00367 BTC at 84,177");
    await act(async () => renderer.unmount());
  });
});
