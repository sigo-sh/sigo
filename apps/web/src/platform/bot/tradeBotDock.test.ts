import { beforeEach, describe, expect, it } from "vitest";

import { appendAttachment, attachmentKey, useTradeBotDock } from "./tradeBotDock";

beforeEach(() => {
  useTradeBotDock.setState({ tab: "order", botId: null, attachments: [] });
});

describe("tradeBotDock", () => {
  it("openBot 切到 Bot tab 并选中 bot、追加附件", () => {
    useTradeBotDock.getState().openBot({
      botId: "b1",
      attachment: { kind: "position", coin: "BTC" },
    });
    expect(useTradeBotDock.getState()).toMatchObject({
      tab: "bot",
      botId: "b1",
      attachments: [{ kind: "position", coin: "BTC" }],
    });
  });

  it("不带 botId 时沿用已选 bot；重复附件不叠加", () => {
    useTradeBotDock.setState({ botId: "b9" });
    const entry = { attachment: { kind: "order", coin: "ETH", oid: 7 } } as const;
    useTradeBotDock.getState().openBot(entry);
    useTradeBotDock.getState().openBot(entry);
    expect(useTradeBotDock.getState().botId).toBe("b9");
    expect(useTradeBotDock.getState().attachments).toHaveLength(1);
  });

  it("显式附件超上限挤掉最早的（留一位给自动带的 coin）", () => {
    let list: ReturnType<typeof appendAttachment> = [];
    for (const oid of [1, 2, 3, 4])
      list = appendAttachment(list, { kind: "order", coin: "BTC", oid });
    expect(list.map(attachmentKey)).toEqual(["order:BTC:2", "order:BTC:3", "order:BTC:4"]);
  });

  it("removeAttachment 按键移除", () => {
    useTradeBotDock.getState().openBot({ attachment: { kind: "position", coin: "BTC" } });
    useTradeBotDock.getState().removeAttachment("position:BTC");
    expect(useTradeBotDock.getState().attachments).toEqual([]);
  });
});
