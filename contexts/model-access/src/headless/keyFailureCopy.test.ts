import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { KeyFailure } from "@sigla/agent-tooling";

import {
  botRowKeyReason,
  chatKeyNoticeCopy,
  keyFailureNoticeCopy,
  statusSinceText,
} from "./keyFailureCopy";

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });
// 当天的时刻：只显示时分（用本地时区构造，免得断言依赖跑测试的时区）
const SINCE = (() => {
  const today = new Date();
  today.setHours(10, 42, 0, 0);
  return today.toISOString();
})();

const WATCH: KeyFailure = {
  credentialId: "d",
  provider: "deepseek",
  endpointName: null,
  region: null,
  reason: "invalid_key",
  since: SINCE,
  chat: false,
  check: true,
  pausedRoutines: 2,
  pausedBotIds: ["risk"],
};
const CHAT: KeyFailure = {
  ...WATCH,
  credentialId: "a",
  provider: "anthropic",
  chat: true,
  check: false,
  pausedRoutines: 1,
  pausedBotIds: ["brief"],
};

function notice(failure: KeyFailure, all: readonly KeyFailure[] = [failure]) {
  return keyFailureNoticeCopy(i18n, failure, all);
}

// 期望值照抄稿 web-bot-models / mobile-bot-models 的 watchInvalid / outOfCredit / chatInvalid（两壳一致）
describe("keyFailureNoticeCopy：设置页失效卡的细分写法", () => {
  it("巡检槽失效：稿 watchInvalid", () => {
    expect(notice(WATCH)).toEqual({
      title: "Your DeepSeek key stopped working",
      body: "DeepSeek rejected the key at 10:42. The watch model and 2 routines are paused. Chat still works.",
    });
  });

  it("余额不足：稿 outOfCredit", () => {
    expect(notice({ ...WATCH, reason: "out_of_credit" })).toEqual({
      title: "Your DeepSeek account is out of credit",
      body: "DeepSeek stopped at 10:42. The watch model and 2 routines are paused. Chat still works.",
    });
  });

  it("对话槽失效：稿 chatInvalid", () => {
    expect(notice(CHAT)).toEqual({
      title: "Your Anthropic key stopped working",
      body: "Anthropic rejected the key at 10:42. Chat and 1 routine are paused. Routines on the watch model still run.",
    });
  });

  it("没有被暂停的 Routine：不写数字", () => {
    expect(notice({ ...WATCH, pausedRoutines: 0 }).body).toBe(
      "DeepSeek rejected the key at 10:42. The watch model is paused. Chat still works.",
    );
    expect(notice({ ...CHAT, pausedRoutines: 0 }).body).toBe(
      "Anthropic rejected the key at 10:42. Chat is paused. Routines on the watch model still run.",
    );
  });

  it("一把 key 占两个槽：没有另一个槽可以说", () => {
    expect(notice({ ...CHAT, check: true, pausedRoutines: 3 }).body).toBe(
      "Anthropic rejected the key at 10:42. Chat and 3 routines are paused.",
    );
  });

  it("两把 key 各占一个槽同时失效：都不说另一个槽还好", () => {
    expect(notice(CHAT, [CHAT, WATCH]).body).toBe(
      "Anthropic rejected the key at 10:42. Chat and 1 routine are paused.",
    );
    expect(notice(WATCH, [CHAT, WATCH]).body).toBe(
      "DeepSeek rejected the key at 10:42. The watch model and 2 routines are paused.",
    );
  });
});

describe("chatKeyNoticeCopy：线程里的失效卡", () => {
  it("点名服务商（稿 keyInvalid）", () => {
    expect(
      chatKeyNoticeCopy(i18n, {
        reason: "invalid_key",
        provider: "deepseek",
        endpointName: null,
        since: SINCE,
      }),
    ).toEqual({
      title: "Your DeepSeek key stopped working",
      body: "DeepSeek rejected the key at 10:42. Replace it, switch the chat model, or stop using your own keys.",
    });
    expect(
      chatKeyNoticeCopy(i18n, {
        reason: "out_of_credit",
        provider: "deepseek",
        endpointName: null,
        since: SINCE,
      }),
    ).toEqual({
      title: "Your DeepSeek account is out of credit",
      body: "DeepSeek stopped at 10:42. Top up, switch the chat model, or stop using your own keys.",
    });
  });

  it("读模型还没回时只有拒绝码：不编服务商", () => {
    const copy = chatKeyNoticeCopy(i18n, {
      reason: "invalid_key",
      provider: null,
      endpointName: null,
      since: null,
    });
    expect(copy.title).toBe("Your API key stopped working");
    expect(copy.body).toBe("Your provider rejected the key. Fix it, or stop using your own key.");
  });
});

describe("botRowKeyReason：bot 行的暂停原因", () => {
  it("无徽标的行自带 Paused（稿 mobile-bot）；有徽标的行不重复（稿 web-bot）", () => {
    expect(botRowKeyReason(i18n, WATCH, { badge: false })).toBe(
      "Paused: your DeepSeek key stopped working. Replace it or switch models.",
    );
    expect(botRowKeyReason(i18n, WATCH, { badge: true })).toBe(
      "Your DeepSeek key stopped working. Replace it or switch models.",
    );
    expect(botRowKeyReason(i18n, { ...WATCH, reason: "out_of_credit" }, { badge: false })).toBe(
      "Paused: your DeepSeek account is out of credit. Top up or switch models.",
    );
  });
});

describe("statusSinceText", () => {
  it("今天只写时分，更早的带日期", () => {
    expect(statusSinceText(i18n, SINCE)).toBe("10:42");
    const earlier = new Date(SINCE);
    earlier.setFullYear(earlier.getFullYear() - 1);
    expect(statusSinceText(i18n, earlier.toISOString())).toMatch(/10:42/);
    expect(statusSinceText(i18n, earlier.toISOString())).not.toBe("10:42");
  });
});
