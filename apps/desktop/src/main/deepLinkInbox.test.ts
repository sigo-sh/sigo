import { describe, expect, it } from "vitest";

import { DeepLinkInbox } from "./deepLinkInbox";

describe("DeepLinkInbox", () => {
  const setup = () => {
    const delivered: string[] = [];
    return { delivered, inbox: new DeepLinkInbox((route) => delivered.push(route)) };
  };

  it("渲染层订阅之前到的深链先存着，订阅时补投；只留最新一条", () => {
    const { delivered, inbox } = setup();
    inbox.open("/trade/BTC");
    inbox.open("/trade/SOL");
    expect(delivered).toEqual([]);
    inbox.rendererReady();
    expect(delivered).toEqual(["/trade/SOL"]);
    inbox.rendererReady();
    expect(delivered).toEqual(["/trade/SOL"]);
  });

  it("订阅之后直接投递", () => {
    const { delivered, inbox } = setup();
    inbox.rendererReady();
    inbox.open("/trade/BTC");
    expect(delivered).toEqual(["/trade/BTC"]);
  });

  it("页面重载后回到未订阅：等新页面订阅再投", () => {
    const { delivered, inbox } = setup();
    inbox.rendererReady();
    inbox.rendererReset();
    inbox.open("/trade/BTC");
    expect(delivered).toEqual([]);
    inbox.rendererReady();
    expect(delivered).toEqual(["/trade/BTC"]);
  });
});
