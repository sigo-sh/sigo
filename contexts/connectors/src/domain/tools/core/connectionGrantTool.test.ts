import { describe, expect, it } from "vitest";

import { HL_CONNECTION_ID, type GrantLevel, type WriteMode } from "../../connections/connection";
import {
  connectionGrantIntentOf,
  connectionGrantWidens,
  ProposeConnectionGrantInputSchema,
} from "./connectionGrantTool";

const CAL = "0b6f3a52-6f0e-4f3b-9a51-2f1f3f1f3f1f";

function candidate(
  overrides: {
    readonly connectionId?: string;
    readonly alias?: string;
    readonly level?: GrantLevel;
    readonly writeMode?: WriteMode;
    readonly status?: "active" | "needs_reauth" | "disconnected";
    readonly writable?: boolean;
  } = {},
) {
  return {
    connection: {
      connectionId: overrides.connectionId ?? CAL,
      connectorId: "google_calendar",
      alias: overrides.alias ?? "work",
      externalAccount: "alice@corp.com",
      status: overrides.status ?? "active",
    },
    level: overrides.level ?? "read",
    writeMode: overrides.writeMode ?? "ask",
    title: "Google Calendar",
    writable: overrides.writable ?? true,
  } as const;
}

const input = (patch: Record<string, unknown> = {}) =>
  ProposeConnectionGrantInputSchema.parse({ connection: "work", reason: "notes", ...patch });

describe("connectionGrantIntentOf（建卡时从库里读连接快照，SIGLA-2396）", () => {
  it("只读 → Write：意图带连接快照与改前改后", () => {
    expect(connectionGrantIntentOf(input(), [candidate()], HL_CONNECTION_ID)).toEqual({
      connectionId: CAL,
      connectorId: "google_calendar",
      title: "Google Calendar",
      alias: "work",
      externalAccount: "alice@corp.com",
      before: { level: "read", writeMode: "ask" },
      after: { level: "write", writeMode: "ask" },
      reason: "notes",
    });
  });

  it("Write 上切 auto_own；不给 writeMode 时沿用现在的确认方式", () => {
    const writer = candidate({ level: "write", writeMode: "auto_own" });
    expect(
      connectionGrantIntentOf(input({ writeMode: "ask" }), [writer], HL_CONNECTION_ID),
    ).toMatchObject({
      before: { level: "write", writeMode: "auto_own" },
      after: { level: "write", writeMode: "ask" },
    });
    expect(connectionGrantIntentOf(input(), [writer], HL_CONNECTION_ID)).toBe("unchanged");
  });

  it.each([
    ["别名不在本 bot 的连接里", input({ connection: "home" }), [candidate()], "unknown_connection"],
    ["授予是 off（模型看不到）", input(), [candidate({ level: "off" })], "unknown_connection"],
    ["已断开", input(), [candidate({ status: "disconnected" })], "unknown_connection"],
    ["待重新授权", input(), [candidate({ status: "needs_reauth" })], "unavailable"],
    ["connector 没有写 tool", input(), [candidate({ writable: false })], "not_writable"],
    [
      "HL",
      input({ connection: "hl" }),
      [candidate({ connectionId: HL_CONNECTION_ID, alias: "hl" })],
      "hl_connection",
    ],
  ] as const)("提不了：%s", (_name, given, candidates, error) => {
    expect(connectionGrantIntentOf(given, candidates, HL_CONNECTION_ID)).toBe(error);
  });

  it("入参是 strictObject：带 level / 额外字段即不合契约", () => {
    expect(
      ProposeConnectionGrantInputSchema.safeParse({
        connection: "work",
        reason: "x",
        level: "write",
      }).success,
    ).toBe(false);
  });
});

describe("放宽权限的判定（ADR-0292 §7）", () => {
  it.each([
    [{ level: "read", writeMode: "ask" }, { level: "write", writeMode: "ask" }, true],
    [{ level: "write", writeMode: "ask" }, { level: "write", writeMode: "auto_own" }, true],
    [{ level: "read", writeMode: "ask" }, { level: "write", writeMode: "auto_own" }, true],
    [{ level: "write", writeMode: "auto_own" }, { level: "write", writeMode: "ask" }, false],
  ] as const)("%j → %j：%s", (before, after, widens) => {
    expect(connectionGrantWidens({ before, after })).toBe(widens);
  });
});
