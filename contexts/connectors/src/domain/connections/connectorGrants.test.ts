import { describe, expect, it } from "vitest";

import { connectorGrantsKey } from "@sigla/agent-tooling";

import { initialGrantsForNewBot, isGrantUpgrade, type Connection } from "./connection";
import { connectorGrantsOf } from "./connectorGrants";

const connection = (overrides: Partial<Connection>): Connection => ({
  connectionId: "hl",
  connectorId: "hl",
  alias: "hl",
  externalAccount: null,
  status: "active",
  scopes: [],
  createdAt: "2026-11-14T00:00:00.000Z",
  ...overrides,
});

const HL = connection({});
const WORK = connection({ connectionId: "c1", connectorId: "gcal", alias: "work" });
const HOME = connection({ connectionId: "c2", connectorId: "gcal", alias: "personal" });

describe("connectorGrantsOf（ADR-0290 §3）", () => {
  it("off 不出现；同一 connector 多个连接取最高级、别名按连接序", () => {
    expect(
      connectorGrantsOf(
        [HL, WORK, HOME],
        [
          { connectionId: "hl", level: "off" },
          { connectionId: "c1", level: "read" },
          { connectionId: "c2", level: "write" },
        ],
      ),
    ).toEqual({
      gcal: { level: "write", aliases: ["work", "personal"], writeAliases: ["personal"] },
    });
  });

  it("disconnected 的连接不进门；没有授予行 = off", () => {
    expect(
      connectorGrantsOf(
        [HL, { ...WORK, status: "disconnected" }, HOME],
        [{ connectionId: "c1", level: "write" }],
      ),
    ).toEqual({});
    expect(
      connectorGrantsOf(
        [{ ...HL, status: "needs_reauth" }],
        [{ connectionId: "hl", level: "read" }],
      ),
    ).toEqual({ hl: { level: "read", aliases: ["hl"], writeAliases: [] } });
  });

  it("门的键与 connector 列举顺序无关", () => {
    expect(
      connectorGrantsKey({
        hl: { level: "write", aliases: ["hl"], writeAliases: ["hl"] },
        gcal: { level: "read", aliases: ["work"], writeAliases: [] },
      }),
    ).toBe(
      connectorGrantsKey({
        gcal: { level: "read", aliases: ["work"], writeAliases: [] },
        hl: { level: "write", aliases: ["hl"], writeAliases: ["hl"] },
      }),
    );
  });
});

describe("initialGrantsForNewBot", () => {
  it("HL 取模板默认值，其余连接 read，已断开的不授予", () => {
    expect(
      initialGrantsForNewBot([HL, WORK, { ...HOME, status: "disconnected" }], "b1", "write"),
    ).toEqual([
      { connectionId: "hl", botId: "b1", level: "write" },
      { connectionId: "c1", botId: "b1", level: "read" },
    ]);
  });
});

describe("isGrantUpgrade", () => {
  it("只有往上调才是升级（不乐观）", () => {
    expect(isGrantUpgrade("off", "read")).toBe(true);
    expect(isGrantUpgrade("read", "write")).toBe(true);
    expect(isGrantUpgrade("write", "read")).toBe(false);
    expect(isGrantUpgrade("read", "read")).toBe(false);
  });
});
