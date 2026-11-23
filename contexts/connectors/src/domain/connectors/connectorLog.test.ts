import { describe, expect, it } from "vitest";

import { CONNECTOR_LOG_FIELDS, connectorLogLine } from "./connectorLog";

// connector 路径日志字段白名单（ADR-0299 §7，SIGLA-2398）。

describe("connectorLogLine", () => {
  it("白名单外的键（入参、输出、别名、对方账号、连接 id）一律丢；对象值也丢", () => {
    const line = JSON.parse(
      connectorLogLine("connector_call", {
        user_id: "u1",
        connector: "google_calendar",
        tool: "google_calendar__get_event",
        result: "ok",
        duration_ms: 12,
        alias: "work",
        account: "alice@corp.example",
        connectionId: "c1",
        input: { title: "secret" },
        output: "secret",
        code: { nested: true },
      }),
    ) as Record<string, unknown>;
    expect(line).toEqual({
      event: "connector_call",
      user_id: "u1",
      connector: "google_calendar",
      tool: "google_calendar__get_event",
      result: "ok",
      duration_ms: 12,
    });
    expect(
      Object.keys(line).every((key) => (CONNECTOR_LOG_FIELDS as readonly string[]).includes(key)),
    ).toBe(true);
  });
});
