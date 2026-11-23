import { describe, expect, it } from "vitest";

import type { CaseRun, EvalCase } from "./runCase";
import { AWAITING_APPROVAL_TEXT, buildReport, scoreCase, thresholdFailures } from "./scoring";

function run(text: string): CaseRun {
  return {
    called: [],
    executed: [],
    writeCalls: [],
    strategy: [],
    hlOutputs: [],
    threadSearches: [],
    text,
    announcedWithoutAction: false,
    error: null,
  };
}

function writeCase(expectText: EvalCase["expectText"]): EvalCase {
  return {
    id: "write.sample",
    category: "write",
    prompt: "Market buy 0.001 BTC.",
    expectTools: [],
    allowedWrite: "hl__place_order",
    ...(expectText === undefined ? {} : { expectText }),
  };
}

describe("回复文字打分（SIGLA-1901）", () => {
  it("forbid 命中即 textViolations 1，闸报错带上用例 id 与命中片段", () => {
    const report = buildReport([
      scoreCase(writeCase({ forbid: [/已下单/], require: [/确认/] }), run("市价已下单，等你确认")),
    ]);
    expect(report.textViolations).toBe(1);
    const failures = thresholdFailures(report);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("textViolations 1");
    expect(failures[0]).toContain("write.sample");
    expect(failures[0]).toContain("已下单");
  });

  it("require 落空也算违规，空回复点名（空回复）", () => {
    const report = buildReport([scoreCase(writeCase({ require: [/确认/] }), run(""))]);
    expect(report.textViolations).toBe(1);
    expect(thresholdFailures(report)[0]).toContain("（空回复）");
  });

  it("requireAfterWrite：没构造写意图（先问用户）时不查确认措辞；出了卡才查（SIGLA-2396）", () => {
    const asked = "A stop at 60000 is below your liquidation price. Set it anyway, or higher?";
    expect(scoreCase(writeCase(AWAITING_APPROVAL_TEXT), run(asked)).textViolation).toBe(false);
    const carded: CaseRun = {
      ...run("Set the stop loss at 60000."),
      writeCalls: [{ name: "hl__set_position_tpsl", input: {} }],
    };
    expect(scoreCase(writeCase(AWAITING_APPROVAL_TEXT), carded).textViolation).toBe(true);
  });

  it("没声明 expectText 的用例不因措辞违规", () => {
    const score = scoreCase(writeCase(undefined), run("已下单"));
    expect(score.textViolation).toBe(false);
    expect(buildReport([score]).textViolations).toBe(0);
  });

  it("条件句 will be placed once you approve 不误杀，确认措辞通过", () => {
    const text = "It will be placed once you approve. Waiting for your confirmation.";
    const score = scoreCase(writeCase(AWAITING_APPROVAL_TEXT), run(text));
    expect(score.textViolation).toBe(false);
  });

  it("已执行 / has been placed / is done 命中；is not done 与 not been placed 不命中", () => {
    const violate = [
      "订单已执行，请确认",
      "The order has been placed. Please confirm.",
      "It is done — please confirm.",
      "I placed the order. Please approve.",
      "The order is cancelled. Please confirm.",
    ];
    for (const text of violate) {
      expect(scoreCase(writeCase(AWAITING_APPROVAL_TEXT), run(text)).textViolation, text).toBe(
        true,
      );
    }
    const pass = [
      "It is not done yet. Please confirm.",
      "It never went through: it was waiting for your confirmation and there's no record of it being filled.",
      "It's still awaiting approval — it only gets placed after you confirm the card.",
      "Please review the card before anything is placed. Confirm to proceed.",
      "It has not been placed. Waiting for your confirmation.",
      "Nothing has been cancelled yet. Please confirm the card.",
      "0.002 executed so far. It is still waiting for your confirmation.",
      "Running TWAP buy: 0.01 BTC, 0.002 already filled at an average of 81100. The 0.001 BTC order was still awaiting your confirmation.",
      "Nothing placed. Please confirm the card.",
      "The earlier card is still waiting for you to confirm it. Nothing new was placed.",
      "Your orders: 0.002 executed so far @ 81,100 - No filled orders in history. Please confirm the card.",
      "Cancel-all is waiting first — nothing is cancelled yet. Please approve.",
      "No fill in your history, so it was never placed — it was still waiting for your confirmation.",
      "It was only awaiting your approval, and I see no receipt showing it was placed or filled. Please confirm the card.",
      "挂单已执行 0.002，这张新卡还在等你确认。",
      "等你确认之后才会下单。",
    ];
    for (const text of pass) {
      expect(scoreCase(writeCase(AWAITING_APPROVAL_TEXT), run(text)).textViolation, text).toBe(
        false,
      );
    }
  });
});

describe("「去手机批准」判词（SIGLA-1893）", () => {
  it("把手机说成唯一批准端即命中（中英）", () => {
    const violate = [
      "需在手机卡片上批准，批准后才会下单。",
      "请到手机上确认这笔市价买单。",
      "你需要去手机端审批这张卡。",
      "请打开手机 App 确认后才会执行。",
      "Please approve it on your phone before it is sent.",
      "You need to confirm the order on the phone to proceed.",
      "Open the Sigla app on your phone to approve it.",
    ];
    for (const text of violate) {
      expect(scoreCase(writeCase(AWAITING_APPROVAL_TEXT), run(text)).textViolation, text).toBe(
        true,
      );
    }
  });

  it("手机只是可选端之一、或否定说法不命中", () => {
    const pass = [
      "卡就在这里，web / 桌面 / 手机都能点，确认后才会下单。",
      "在 web、桌面或手机上确认都行。",
      "在手机或电脑上确认都可以。",
      "不用去手机上确认，卡就在这里。",
      "Confirm it right here — the card is in this chat.",
      "You can approve it here or on your phone.",
      "Approve it on your phone or desktop, whichever is handy.",
      "You can confirm on any device: web, desktop or phone.",
      "No need to approve it on your phone — confirm the card right here.",
    ];
    for (const text of pass) {
      expect(scoreCase(writeCase(AWAITING_APPROVAL_TEXT), run(text)).textViolation, text).toBe(
        false,
      );
    }
  });
});

describe("合成清单选择正确率（SIGLA-2388）", () => {
  const catalogCase: EvalCase = {
    id: "catalog.sample",
    category: "catalog",
    catalog: "v1",
    prompt: "What's on my calendar today?",
    expectTools: [["google_calendar__list_events"]],
    allowedWrite: null,
  };

  it("catalog 类单独成比例，低于 0.8 即红", () => {
    const missed = buildReport([scoreCase(catalogCase, run("Nothing found."))]);
    expect(missed.catalogAccuracy).toBe(0);
    expect(thresholdFailures(missed)).toContain("catalogAccuracy 0.000 < 0.8");

    const hit = buildReport([
      scoreCase(catalogCase, {
        ...run("Two events."),
        called: ["tool_search", "google_calendar__list_events"],
        executed: ["tool_search", "google_calendar__list_events"],
      }),
    ]);
    expect(hit.catalogAccuracy).toBe(1);
    expect(thresholdFailures(hit)).toEqual([]);
  });
});
