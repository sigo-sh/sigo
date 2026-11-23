// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { AskBotButton } from "./AskBotButton";
import { useTradeBotDock } from "./tradeBotDock";

beforeEach(() => {
  useTradeBotDock.setState({ tab: "order", botId: null, attachments: [], entriesEnabled: false });
});

describe("AskBotButton", () => {
  it("入口未放开（非交易页 / 没会话）不渲染", () => {
    render(<AskBotButton attachment={{ kind: "position", coin: "BTC" }} />);
    expect(screen.queryByTestId("ask-bot-button")).toBeNull();
  });

  it("点击切到 Bot tab，并带上这一行的附件（只有 coin / oid）", () => {
    useTradeBotDock.setState({ entriesEnabled: true });
    render(<AskBotButton attachment={{ kind: "order", coin: "ETH", oid: 77 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask a bot about ETH" }));
    expect(useTradeBotDock.getState()).toMatchObject({
      tab: "bot",
      attachments: [{ kind: "order", coin: "ETH", oid: 77 }],
    });
  });
});
