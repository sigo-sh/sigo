import { readdirSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { renderPush } from "./notificationText";

describe("推送模板按设备 locale 渲染", () => {
  it("strategy：标题 = 脚本名，正文按通知种类，只带币种（SIGLA-1879）", () => {
    const content = { kind: "strategy", scriptName: "BTC trend", coin: "BTC" } as const;
    expect(renderPush("en-US", { ...content, notice: "opened" })).toEqual({
      title: "BTC trend",
      body: "Opened a paper position in BTC.",
    });
    expect(renderPush("zh-CN", { ...content, notice: "closed" })).toEqual({
      title: "BTC trend",
      body: "BTC 模拟平仓。",
    });
    expect(renderPush("ja-JP", { ...content, notice: "stopped_drawdown" }).body).toBe(
      "停止しました：ドローダウンの上限に達しました。",
    );
    expect(renderPush("xx-XX", { ...content, notice: "paused_dormant" }).body).toBe(
      "Paused because the app wasn't opened for 30 days. Resume it in the app.",
    );
  });

  it("加仓 / 部分减仓有独立模板，不推成开仓 / 平仓（SIG-205）；17 种语言都译了、只带币种", () => {
    const content = { kind: "strategy", scriptName: "BTC trend", coin: "BTC" } as const;
    const expected = {
      added: "BTC 模拟加仓。",
      reduced: "BTC 模拟减仓。",
      live_added: "实盘：BTC 加仓。",
      live_reduced: "实盘：BTC 减仓。",
    } as const;
    const english = {
      added: "Added to a paper position in BTC.",
      reduced: "Reduced a paper position in BTC.",
      live_added: "Live: added to a position in BTC.",
      live_reduced: "Live: reduced a position in BTC.",
    } as const;
    for (const notice of ["added", "reduced", "live_added", "live_reduced"] as const) {
      expect(renderPush("zh-CN", { ...content, notice }).body).toBe(expected[notice]);
      expect(renderPush("en-US", { ...content, notice }).body).toBe(english[notice]);
      for (const locale of readdirSync(new URL("./locales/", import.meta.url))) {
        const body = renderPush(locale, { ...content, notice }).body;
        expect(body).toContain("BTC");
        expect(body).not.toContain("{coin}");
        if (locale !== "en-US") expect(body).not.toBe(english[notice]);
      }
    }
  });

  it("实盘开平仓、部分成交、拒单、仓位偏差 / 连续被拒 / 结果不明 / 委托暂停与被强平有独立模板；所有语言只带币种与事件类型", () => {
    const content = { kind: "strategy", scriptName: "BTC trend", coin: "BTC" } as const;
    const expected = {
      live_opened: "实盘：BTC 开仓。",
      live_closed: "实盘：BTC 平仓。",
      partial_fill: "实盘：BTC 订单部分成交。",
      rejected_signal: "实盘：BTC 订单被拒，本次信号已跳过。",
      live_deferred: "实盘：本分钟 Bot 操作过多，BTC 开仓已排队，稍后下单。",
      paused_drift: "实盘：BTC 仓位被策略之外的操作改动，已暂停。",
      paused_rejections: "实盘：BTC 订单连续 3 次被拒，已暂停。",
      paused_unknown: "实盘：BTC 订单结果不明，已暂停。",
      paused_delegation_expiring: "实盘：Bot 交易授权 24 小时内到期，BTC 已暂停，续期后可恢复。",
      paused_delegation_revoked:
        "实盘：Bot 交易授权已失效，BTC 已暂停，请手动撤掉交易所上挂着的开仓单。",
      paused_kill_switch:
        "实盘：你停止了 bot 交易，BTC 已暂停；持仓和离场单不动，重新开启后在手机上恢复。",
      live_liquidated: "已停止：BTC 实盘仓位被强平。",
    } as const;
    for (const notice of [
      "live_opened",
      "live_closed",
      "partial_fill",
      "rejected_signal",
      "live_deferred",
      "paused_drift",
      "paused_rejections",
      "paused_unknown",
      "paused_delegation_expiring",
      "paused_delegation_revoked",
      "paused_kill_switch",
      "live_liquidated",
    ] as const) {
      expect(renderPush("zh-CN", { ...content, notice })).toEqual({
        title: "BTC trend",
        body: expected[notice],
      });
      for (const locale of readdirSync(new URL("./locales/", import.meta.url))) {
        const rendered = renderPush(locale, { ...content, notice });
        expect(rendered.title).toBe("BTC trend");
        expect(rendered.body).toContain("BTC");
        expect(rendered.body).not.toContain("{coin}");
        expect(rendered.body.length).toBeGreaterThan(8);
      }
    }
    expect(renderPush("xx-XX", { ...content, notice: "partial_fill" }).body).toBe(
      "Live: an order in BTC was partially filled.",
    );
    expect(renderPush("en-US", { ...content, notice: "live_deferred" }).body).toBe(
      "Live: too many bot actions this minute. The BTC entry is queued and will be placed shortly.",
    );
    expect(renderPush("en-US", { ...content, notice: "paused_drift" }).body).toBe(
      "Live: the BTC position was changed outside this strategy. Paused.",
    );
    expect(renderPush("en-US", { ...content, notice: "paused_rejections" }).body).toBe(
      "Live: 3 orders in a row in BTC were rejected. Paused.",
    );
    expect(renderPush("en-US", { ...content, notice: "paused_unknown" }).body).toBe(
      "Live: the outcome of an order in BTC is unknown. Paused.",
    );
    expect(renderPush("en-US", { ...content, notice: "paused_delegation_expiring" }).body).toBe(
      "Live: paused in BTC because bot trading ends within 24 hours. Renew it to resume.",
    );
    expect(renderPush("en-US", { ...content, notice: "paused_delegation_revoked" }).body).toBe(
      "Live: paused in BTC because bot trading was turned off. Cancel open entry orders on the exchange yourself.",
    );
    expect(renderPush("en-US", { ...content, notice: "paused_kill_switch" }).body).toBe(
      "Live: paused in BTC because you stopped bot trading. The position and exit orders stay; turn bot trading back on, then resume on your phone.",
    );
    expect(renderPush("en-US", { ...content, notice: "live_liquidated" }).body).toBe(
      "Stopped: the live position in BTC was liquidated.",
    );
  });

  it("规则触发的锁屏只渲染策略名、币与本地化模板", () => {
    const content = {
      kind: "strategy",
      scriptName: "BTC trend",
      coin: "BTC",
      notice: "rule_notification",
    } as const;
    const english = renderPush("en-US", content);
    expect(english).toEqual({ title: "BTC trend", body: "A strategy rule triggered for BTC." });
    expect(renderPush("zh-CN", content).body).toBe("BTC 的策略规则已触发。");
    for (const locale of readdirSync(new URL("./locales/", import.meta.url))) {
      const rendered = renderPush(locale, content);
      expect(rendered.title).toBe("BTC trend");
      expect(rendered.body).toContain("BTC");
      if (locale !== "en-US") expect(rendered.body).not.toBe(english.body);
    }
  });

  it("fills 文案沿用既有 locales，只有币种", () => {
    expect(renderPush("en-US", { kind: "fills", coin: "BTC" })).toEqual({
      title: "New fill",
      body: "New fill in BTC",
    });
    expect(renderPush("zh-CN", { kind: "fills", coin: "BTC" })).toEqual({
      title: "有新成交",
      body: "BTC 有新成交",
    });
  });
  it("被强平停止：锁屏只有脚本名、币种与事件类型", () => {
    const content = {
      kind: "strategy",
      scriptName: "BTC trend",
      coin: "BTC",
      notice: "stopped_liquidated",
    } as const;
    expect(renderPush("en-US", content)).toEqual({
      title: "BTC trend",
      body: "Stopped: the paper position in BTC was liquidated.",
    });
    expect(renderPush("zh-CN", content)).toEqual({
      title: "BTC trend",
      body: "已停止：BTC 模拟仓位被强平。",
    });
    expect(renderPush("xx-XX", content)).toEqual(renderPush("en-US", content));
  });

  it("bot：标题 = bot 名，正文只有事件类型与币种；未知 locale 回落默认语言", () => {
    expect(
      renderPush("xx-XX", {
        kind: "bot",
        botName: "Risk Watch",
        template: { key: "routine_hit", event: "funding_rate", coin: "ETH" },
      }),
    ).toEqual({ title: "Risk Watch", body: "Funding alert · ETH" });
    expect(
      renderPush("zh-CN", {
        kind: "bot",
        botName: "风控",
        template: { key: "routine_hit", event: "margin_ratio", coin: null },
      }),
    ).toEqual({ title: "风控", body: "保证金率提醒" });
  });
  it("所有者级系统通知：没有 bot 名时标题用产品名", () => {
    expect(
      renderPush("en-US", {
        kind: "bot",
        botName: null,
        template: { key: "credential_invalid", provider: "DeepSeek", scope: "check" },
      }),
    ).toEqual({
      title: "Sigla Bot",
      body: "Your DeepSeek key stopped working. Routines on the watch model are paused.",
    });
    expect(
      renderPush("en-US", {
        kind: "bot",
        botName: null,
        template: { key: "credential_out_of_credit", provider: "Anthropic", scope: "chat" },
      }).body,
    ).toBe("Your Anthropic account is out of credit. Chat and its routines are paused.");
    expect(
      renderPush("en-US", {
        kind: "bot",
        botName: null,
        template: { key: "credential_invalid", provider: "DeepSeek", scope: "both" },
      }).body,
    ).toBe("Your DeepSeek key stopped working. Chat and all routines are paused.");
  });
  it("委托授权将到期：所有者级，标题用产品名（SIGLA-1829）", () => {
    expect(
      renderPush("zh-CN", { kind: "bot", botName: null, template: { key: "delegation_expiring" } }),
    ).toEqual({
      title: "Sigla Bot",
      body: "Bot 交易授权将在 7 天内到期，续期即可让 Bot 继续交易。",
    });
  });
  it("委托授权将到期且有实盘部署依赖它：注明部署数（只带数量，SIGLA-2152）", () => {
    const expiring = (liveDeployments: number) =>
      ({
        kind: "bot",
        botName: null,
        template: { key: "delegation_expiring", liveDeployments },
      }) as const;
    expect(renderPush("zh-CN", expiring(2))).toEqual({
      title: "Sigla Bot",
      body: "Bot 交易授权 7 天内到期，续期后你的 2 个实盘部署才不会暂停。",
    });
    expect(renderPush("en-US", expiring(1)).body).toBe(
      "Bot trading ends within 7 days. Renew it, or your 1 live strategy deployment will pause.",
    );
    expect(renderPush("en-US", expiring(2)).body).toBe(
      "Bot trading ends within 7 days. Renew it, or your 2 live strategy deployments will pause.",
    );
    // 有复数变化的语言按 CLDR 规则选形
    expect(renderPush("de-DE", expiring(1)).body).toContain("wird dein 1 Live-Deployment");
    expect(renderPush("ru-RU", expiring(2)).body).toContain("2 реальных развёртывания");
    expect(renderPush("ru-RU", expiring(5)).body).toContain("5 реальных развёртываний");
    for (const locale of readdirSync(new URL("./locales/", import.meta.url))) {
      const body = renderPush(locale, expiring(3)).body;
      expect(body).toContain("3");
      expect(body).not.toContain("{count");
    }
  });
  it("桌面节点动作确认：所有者级，不带 bot 名 / 电脑名 / 动作内容（SIGLA-2253）", () => {
    expect(
      renderPush("en-US", {
        kind: "bot",
        botName: null,
        template: { key: "desktop_confirmation", requestId: "q-1" },
      }),
    ).toEqual({
      title: "Sigla Bot",
      body: "Your bot wants to do something on your computer. Open to allow or decline.",
    });
  });
  it("托管 Routine 当日额度用完：所有者级、不带具体恢复时刻（SIGLA-1949）", () => {
    expect(
      renderPush("zh-CN", {
        kind: "bot",
        botName: null,
        template: { key: "routine_allowance_paused" },
      }),
    ).toEqual({
      title: "Sigla Bot",
      body: "Routine 已用完今日的额度份额，已暂停。额度重置后会自动恢复，你仍可以继续对话。",
    });
  });
  it("Routine 下单转人审：标题 bot 名，正文分预算用完 / 自定义端点 / 待确认三种，不带币种金额（SIGLA-1835）", () => {
    expect(
      renderPush("zh-CN", {
        kind: "bot",
        botName: "DCA",
        template: { key: "routine_approval", reason: "budget_exhausted" },
      }),
    ).toEqual({ title: "DCA", body: "Routine 的自动下单预算已用完，下一笔需要你确认。" });
    expect(
      renderPush("en-US", {
        kind: "bot",
        botName: "DCA",
        template: { key: "routine_approval", reason: "needs_review" },
      }),
    ).toEqual({
      title: "DCA",
      body: "A routine wants to place an order. Confirm it before it expires.",
    });
    // SIGLA-1997：跑在自定义端点上的单独一句，说明每笔都要确认
    expect(
      renderPush("zh-CN", {
        kind: "bot",
        botName: "DCA",
        template: { key: "routine_approval", reason: "custom_endpoint" },
      }),
    ).toEqual({
      title: "DCA",
      body: "跑在自定义端点上的 Routine 想下一笔单。这个端点上的每笔下单都需要你确认。",
    });
  });
  it("Routine 提议改模拟部署（SIGLA-1880）：单独一句，不带策略名 / 币种", () => {
    expect(
      renderPush("en-US", {
        kind: "bot",
        botName: "Quant",
        template: { key: "routine_approval", reason: "deployment_change" },
      }),
    ).toEqual({
      title: "Quant",
      body: "A routine suggests a change to a paper deployment. Confirm it before it expires.",
    });
    expect(
      renderPush("zh-CN", {
        kind: "bot",
        botName: "Quant",
        template: { key: "routine_approval", reason: "deployment_change" },
      }),
    ).toEqual({ title: "Quant", body: "Routine 提议调整一个模拟部署，过期前请确认。" });
  });
  it("sign：只说电脑发起了哪类动作，不带金额 / 地址（ADR-0207 §2）", () => {
    expect(renderPush("en-US", { kind: "sign", signKind: "withdraw" })).toEqual({
      title: "Confirm on your phone",
      body: "Your computer is asking to withdraw.",
    });
    expect(renderPush("zh-CN", { kind: "sign", signKind: "revokeDevice" })).toEqual({
      title: "在手机上确认",
      body: "有一台电脑已退出登录，确认后移除它的访问权限。",
    });
  });
});

describe("群提及 / 回复推送文案（SIGLA-2293）", () => {
  const base = { groupName: "BTC desk", senderName: "@leo", preview: "@me gm" };

  it("标题 = 群名；正文 = 谁 + 预览，预览关了只说谁 @ / 回复了你", () => {
    expect(renderPush("en-US", { kind: "group_mention", ...base })).toEqual({
      title: "BTC desk",
      body: "@leo mentioned you: @me gm",
    });
    expect(renderPush("en-US", { kind: "group_reply", ...base, preview: null })).toEqual({
      title: "BTC desk",
      body: "@leo replied to you",
    });
    expect(renderPush("zh-CN", { kind: "group_mention", ...base, preview: null }).body).toBe(
      "@leo 提到了你",
    );
  });
});

describe("webhook 推送文案（SIGLA-2446，ADR-0305 §8）", () => {
  const OUTCOMES = ["executed", "not_executed", "done", "failed"] as const;
  const locales = readdirSync(new URL("./locales/", import.meta.url));

  it("结局：标题 = bot 名，正文按结局一句；每个 locale 都有译文、四种各不相同", () => {
    expect(
      renderPush("en-US", {
        kind: "bot",
        botName: "Signals",
        template: { key: "routine_webhook", outcome: "executed" },
      }),
    ).toEqual({
      title: "Signals",
      body: "A webhook signal came in and your routine traded on it.",
    });
    expect(
      renderPush("zh-CN", {
        kind: "bot",
        botName: "Signals",
        template: { key: "routine_webhook", outcome: "not_executed" },
      }).body,
    ).toBe("收到一条 webhook 信号。Routine 尝试交易，但一笔都没成。");
    const english = OUTCOMES.map(
      (outcome) =>
        renderPush("en-US", {
          kind: "bot",
          botName: "Signals",
          template: { key: "routine_webhook", outcome },
        }).body,
    );
    for (const locale of locales) {
      const bodies = OUTCOMES.map(
        (outcome) =>
          renderPush(locale, {
            kind: "bot",
            botName: "Signals",
            template: { key: "routine_webhook", outcome },
          }).body,
      );
      expect(new Set(bodies).size).toBe(OUTCOMES.length);
      // 非英文 locale 必须真有译文（不回落英文原句）
      if (locale !== "en-US")
        for (const [i, body] of bodies.entries()) expect(body).not.toBe(english[i]);
    }
  });

  it("锁屏文案不含外部字段：模板只带结局，渲染结果里没有 ticker / 方向 / 数量 / 价格的位置", () => {
    for (const locale of locales) {
      for (const outcome of OUTCOMES) {
        const body = renderPush(locale, {
          kind: "bot",
          botName: "Signals",
          template: { key: "routine_webhook", outcome },
        }).body;
        expect(body).not.toMatch(/[{}]|\d/);
      }
    }
  });

  it("日量顶满：所有者级，标题用产品名；每个 locale 有译文、不带 Routine 名", () => {
    const english = renderPush("en-US", {
      kind: "bot",
      botName: null,
      template: { key: "webhook_daily_limit" },
    });
    expect(english).toEqual({
      title: "Sigla Bot",
      body: "A webhook routine hit today’s limit and is turning signals away. If you didn’t expect this, regenerate its address.",
    });
    for (const locale of locales) {
      const body = renderPush(locale, {
        kind: "bot",
        botName: null,
        template: { key: "webhook_daily_limit" },
      }).body;
      expect(body).not.toMatch(/[{}]/);
      if (locale !== "en-US") expect(body).not.toBe(english.body);
    }
  });

  it("Channel 开始对话（SIGLA-2472）：所有者级，标题用产品名；每个 locale 有译文、不带外部账号", () => {
    const template = {
      key: "channel_started",
      channel: "telegram",
      connectionId: "0b0c3e3a-6c39-4a52-9f7e-1f0e2d3c4b5a",
    } as const;
    const english = renderPush("en-US", { kind: "bot", botName: null, template });
    expect(english).toEqual({
      title: "Sigla Bot",
      body: "Telegram started chatting with your bots. If this wasn’t you, disconnect Telegram now.",
    });
    expect(renderPush("zh-CN", { kind: "bot", botName: null, template }).body).toBe(
      "Telegram 已开始与你的 Bot 对话。如果不是你本人，请立即断开 Telegram。",
    );
    for (const locale of locales) {
      const body = renderPush(locale, { kind: "bot", botName: null, template }).body;
      expect(body).not.toMatch(/[{}]/);
      expect(body).toContain("Telegram");
      if (locale !== "en-US") expect(body).not.toBe(english.body);
    }
  });

  it("Channel 回复没送达（SIGLA-2472）：标题 = bot 名；每个 locale 有译文", () => {
    const template = { key: "channel_reply_undelivered", channel: "telegram" } as const;
    const english = renderPush("en-US", { kind: "bot", botName: "Scout", template });
    expect(english).toEqual({
      title: "Scout",
      body: "Replied, but the reply couldn’t reach you on Telegram. Open to read it.",
    });
    for (const locale of locales) {
      const rendered = renderPush(locale, { kind: "bot", botName: "Scout", template });
      expect(rendered.title).toBe("Scout");
      expect(rendered.body).not.toMatch(/[{}]/);
      if (locale !== "en-US") expect(rendered.body).not.toBe(english.body);
    }
  });
});
