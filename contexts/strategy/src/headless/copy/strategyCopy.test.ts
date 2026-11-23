import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { DeploymentEvent } from "../../index";
import {
  backtestFailureLabel,
  isRiskLimitRejection,
  latestEvent,
  PAUSE_REASON,
  savedByText,
  STOP_REASON,
} from "./strategyCopy";

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });
i18n.activate("en-US");

describe("strategyCopy", () => {
  it("暂停 / 停止原因取 en-US 文案", () => {
    expect(i18n._(PAUSE_REASON.kill_switch)).toBe("Bot trading stopped");
    expect(i18n._(STOP_REASON.drawdown)).toBe("Drawdown limit reached");
  });

  it("回测失败码映射到人话，未知码兜底 Script error", () => {
    expect(i18n._(backtestFailureLabel("no_data"))).toBe("No market data");
    expect(i18n._(backtestFailureLabel("whatever"))).toBe("Script error");
  });

  it("版本出处：无出处 / 所有者 / 有名 Bot / 已删 Bot", () => {
    const none = () => null;
    expect(savedByText(i18n, null, none)).toBe("Saved");
    expect(savedByText(i18n, { kind: "user" }, none)).toBe("Edited by you");
    expect(savedByText(i18n, { kind: "bot", botId: "b1", threadId: null }, () => "Alpha")).toBe(
      "Saved by Alpha",
    );
    expect(savedByText(i18n, { kind: "bot", botId: "b1", threadId: null }, none)).toBe(
      "Saved by a bot",
    );
  });

  it("风控限额代码判别：全是下划线小写串才算，空列表与 HL 原话不算", () => {
    expect(isRiskLimitRejection(["daily_notional_limit"])).toBe(true);
    expect(isRiskLimitRejection([])).toBe(false);
    expect(isRiskLimitRejection(["Insufficient margin to place order."])).toBe(false);
  });

  it("latestEvent 取同类里排在最前（最新）的一条", () => {
    const events = [
      { kind: "resumed", time: 3 },
      { kind: "paused", time: 2, reason: "user" },
      { kind: "paused", time: 1, reason: "errors" },
    ] as unknown as DeploymentEvent[];
    expect(latestEvent(events, "paused")?.time).toBe(2);
    expect(latestEvent(events, "stopped")).toBeNull();
  });
});
