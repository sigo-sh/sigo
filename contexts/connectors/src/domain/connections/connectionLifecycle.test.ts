// 连接生命周期的纯函数（SIGLA-2393）：App 回跳地址按网络拼（SIGLA-2411）、完成码从回跳链接取、同源广播消息解码、Reconnect 卡解码进线程卡、Needs attention 与按 connector
// 分组、连接数上限的 KV 读。
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { maxConnectionsOf } from "../connectors/connectorConfig";
import {
  appConnectReturnUrl,
  completionCodeOf,
  decodeConnectDoneMessage,
  MAX_CONNECTIONS_PER_CONNECTOR,
} from "./connectionDraft";
import {
  attentionCount,
  connectionGroups,
  connectionLabel,
  needsAttention,
  type ConnectionView,
} from "./connectionProtocol";

const CODE = "A1_-".repeat(10) + "abc";

describe("appConnectReturnUrl（ADR-0303 §3）", () => {
  it("scheme 按网络取，完成码只在给了时带上，且能被 completionCodeOf 读回", () => {
    expect(appConnectReturnUrl("mainnet")).toBe("sigla://connections/done");
    expect(appConnectReturnUrl("testnet")).toBe("sigla-testnet://connections/done");
    const withCode = appConnectReturnUrl("testnet", CODE);
    expect(withCode).toBe(`sigla-testnet://connections/done?c=${CODE}`);
    expect(completionCodeOf(withCode)).toBe(CODE);
  });
});

describe("completionCodeOf", () => {
  it("query 或 fragment 里形状正确的完成码", () => {
    expect(completionCodeOf(`sigla://connections/done?c=${CODE}`)).toBe(CODE);
    expect(completionCodeOf(`https://sigla.pro/connect-done.html#c=${CODE}`)).toBe(CODE);
  });

  it("没带 / 形状不对 / 坏链接 → null", () => {
    expect(completionCodeOf("sigla://connections/done")).toBeNull();
    expect(completionCodeOf("sigla://connections/done?c=short")).toBeNull();
    expect(completionCodeOf(`sigla://connections/done?c=${CODE}!`)).toBeNull();
    expect(completionCodeOf("not a url")).toBeNull();
  });
});

describe("decodeConnectDoneMessage", () => {
  it("只认 sigla_connect_done，完成码可为 null，坏码拒", () => {
    expect(decodeConnectDoneMessage({ type: "sigla_connect_done", code: CODE })).toEqual({
      type: "sigla_connect_done",
      code: CODE,
    });
    expect(decodeConnectDoneMessage({ type: "sigla_connect_done", code: null })).toEqual({
      type: "sigla_connect_done",
      code: null,
    });
    expect(decodeConnectDoneMessage({ type: "sigla_connect_done", code: "x" })).toBeNull();
    expect(decodeConnectDoneMessage({ type: "other", code: CODE })).toBeNull();
    expect(decodeConnectDoneMessage("x")).toBeNull();
  });
});

function view(overrides: Partial<ConnectionView>): ConnectionView {
  return {
    connectionId: "c",
    connectorId: "google_calendar",
    title: "Google Calendar",
    alias: "a",
    externalAccount: "a@example.com",
    status: "active",
    builtin: false,
    writable: false,
    needsNoTrainingModel: false,
    writeAuthorized: false,
    grants: [],
    files: null,
    ...overrides,
  };
}

describe("Needs attention 与分组", () => {
  const list = [
    view({ connectionId: "hl", connectorId: "hl", title: "Hyperliquid", builtin: true }),
    view({ connectionId: "g1", alias: "work" }),
    view({ connectionId: "g2", alias: "home", status: "needs_reauth" }),
  ];

  it("needs_reauth 才算需处理", () => {
    expect(list.map(needsAttention)).toEqual([false, false, true]);
    expect(attentionCount(list)).toBe(1);
  });

  it("显示名：同 connector 多个连接才带别名", () => {
    expect(connectionLabel(list[1]!, list)).toBe("Google Calendar · work");
    expect(connectionLabel(list[1]!, [list[0]!, list[1]!])).toBe("Google Calendar");
    expect(connectionLabel(list[0]!, list)).toBe("Hyperliquid");
  });

  it("按 connector 分组，组序 = 首个连接的先后（HL 第一）", () => {
    expect(
      connectionGroups(list).map((group) => [
        group.connectorId,
        group.connections.map((connection) => connection.connectionId),
      ]),
    ).toEqual([
      ["hl", ["hl"]],
      ["google_calendar", ["g1", "g2"]],
    ]);
  });
});

describe("maxConnectionsOf", () => {
  it("缺省 5；KV 给了合法值用它；坏值退缺省", () => {
    expect(maxConnectionsOf(null)).toBe(MAX_CONNECTIONS_PER_CONNECTOR);
    expect(maxConnectionsOf({ v: 1, maxConnectionsPerConnector: 3 })).toBe(3);
    expect(maxConnectionsOf({ v: 1, maxConnectionsPerConnector: 0 })).toBe(5);
    expect(maxConnectionsOf({ v: 2, maxConnectionsPerConnector: 3 })).toBe(5);
  });
});
