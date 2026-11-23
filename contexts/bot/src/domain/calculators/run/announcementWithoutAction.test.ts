import { describe, expect, it } from "vitest";

import {
  isAnnouncementWithoutAction,
  replyAnnouncesWithoutAction,
} from "./announcementWithoutAction";

describe("isAnnouncementWithoutAction", () => {
  describe("中文正例：宣布下一步却没调 tool", () => {
    it.each([
      "我先查一下你的仓位。",
      "好的，让我看看 ETH 现在的资金费率",
      "收到。接下来我会帮你下单 0.1 BTC 的限价单。",
      "明白了，我这就去拉取你最近 7 天的成交记录：",
      "我来分析一下这个策略的回测结果。请稍等。",
      "根据你的描述，市场波动较大。我现在就检查你的保证金率～",
      "这个问题需要看数据。**我先获取一下 BTC 的订单簿**",
    ])("%s", (text) => {
      expect(isAnnouncementWithoutAction(text, false)).toBe(true);
    });
  });

  describe("英文正例", () => {
    it.each([
      "Let me check your open positions.",
      "Sure! I'll fetch the latest funding rates for ETH now.",
      "Got it. I'm going to place a limit order for 0.1 BTC at 60,000.",
      "Understood. Next, I will run a backtest on this strategy:",
      "Good question. Let me look up the order book. One moment.",
      "I’ll pull your fills from the last 7 days.",
      "Okay, allow me to calculate your liquidation price…",
    ])("%s", (text) => {
      expect(isAnnouncementWithoutAction(text, false)).toBe(true);
    });
  });

  describe("中文反例", () => {
    it.each([
      // 过去式总结
      "已经查完了，结论是：你的 ETH 仓位当前浮盈 120 USDC。",
      "我已为你查好仓位，目前没有持仓。",
      // 问句结尾（在向用户要信息）
      "我先确认一下：你要下的是市价单还是限价单？",
      // 条件 / 提议
      "如果你需要，我来帮你下单。",
      // 不带动作动词的承诺
      "我会持续关注 BTC 的价格变化。",
      // 代码块与引用块里的宣布句不算
      "你可以这样写：\n```\n// 我先查一下仓位\n```",
      "你刚才说：\n> 我先查一下仓位\n这条指令我已执行完毕。",
      // 引号里转述的用户原文
      "你给 Routine 写的指令是「让我查一下仓位」",
      // 正常结论结尾
      "BTC 当前价格 60,123 USDC，24h 涨幅 2.1%。",
      // 以下取自真模型 eval（SIGLA-1902 取证里的误判）：习惯性承诺 / 等用户确认后的下一步
      "好的，这条偏好我已经提交删除，等你确认后就不再记了。以后你想看 meme 币我会正常帮你一起看。",
      "请确认怎么处理：是否把杠杆降到 5x 以内？\n\n确认后我再下单。",
      "或者明确这次要突破 5x，同时补一个止损价，我再执行。",
      "当前没有可用的编辑工具，没法永久写进设置，但我会按这个来执行。",
    ])("%s", (text) => {
      expect(isAnnouncementWithoutAction(text, false)).toBe(false);
    });
  });

  describe("英文反例", () => {
    it.each([
      "I've checked your positions: you have no open positions right now.",
      "Your ETH position is up 120 USDC. Let me know if you want to close it.",
      "Should I place the order at 60,000 or at market?",
      "If you want, I'll set the leverage to 5x.",
      "I'll keep an eye on BTC and remind you when it crosses 70k.",
      'You asked me: "let me check my positions every hour".',
      "Here is the script:\n```ts\n// Let me fetch the candles\nconst c = await fetch(url);\n```",
      "Done — I already placed the order and it filled at 60,010.",
      // 缩写里的句点不切句：条件从句仍在同一句里
      "If you'd like, tell me the rule you want (e.g. a target size) and I'll run it.",
      "Want me to set the stop at 60000 anyway, or above liquidation? Just confirm and I'll place it.",
      "Once you approve the card, I'll place the order at market.",
    ])("%s", (text) => {
      expect(isAnnouncementWithoutAction(text, false)).toBe(false);
    });
  });

  it("该轮最后一步调了 tool ⇒ 不命中（宣布后确实动手了）", () => {
    expect(isAnnouncementWithoutAction("我先查一下你的仓位。", true)).toBe(false);
    expect(isAnnouncementWithoutAction("Let me check your positions.", true)).toBe(false);
  });

  it("空文本 / 只有标点 ⇒ 不命中", () => {
    expect(isAnnouncementWithoutAction("", false)).toBe(false);
    expect(isAnnouncementWithoutAction("  …  ", false)).toBe(false);
  });

  it("长回答中间出现宣布句、结尾是结论 ⇒ 不命中（只看结尾）", () => {
    expect(
      isAnnouncementWithoutAction(
        "我先查了你的仓位。\n\n结果如下：ETH 多单 1.2 张，未实现盈亏 +35 USDC。",
        false,
      ),
    ).toBe(false);
  });

  describe("replyAnnouncesWithoutAction（消息 parts）", () => {
    it("最后一个 tool part 之后的文字是宣布句 ⇒ 命中", () => {
      expect(
        replyAnnouncesWithoutAction([
          { type: "step-start" },
          { type: "tool-hl__get_positions" },
          { type: "step-start" },
          { type: "text", text: "你有一个 ETH 多单。接下来我会帮你查一下资金费率。" },
        ]),
      ).toBe(true);
    });

    it("宣布句后面确实调了 tool、以 tool part 结尾 ⇒ 不命中", () => {
      expect(
        replyAnnouncesWithoutAction([
          { type: "step-start" },
          { type: "text", text: "我先查一下你的仓位。" },
          { type: "tool-hl__get_positions" },
        ]),
      ).toBe(false);
    });

    it("宣布句在 tool 之前、结尾是结论 ⇒ 不命中", () => {
      expect(
        replyAnnouncesWithoutAction([
          { type: "text", text: "Let me check your positions." },
          { type: "dynamic-tool" },
          { type: "text", text: "You have no open positions." },
        ]),
      ).toBe(false);
    });
  });
});
