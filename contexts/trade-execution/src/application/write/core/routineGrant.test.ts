import { describe, expect, it } from "vitest";

import { WriteOriginSchema } from "../../../domain/value-objects/write/writeOrigin";
import { setup } from "../../../infrastructure/sqlite/__fixtures__/tradeExecutionDbHarness";
import { storedClaimsReader } from "./storedClaimsReader";

// Routine 交易授权（SIG-91，ADR-0320 §7）：授权只住执行环境自己的表；调用方（bot）申报的 claims 里没有预算字段，报什么都不能让没授权的
// Routine 自动执行。
describe("storedClaimsReader · Routine 交易授权", () => {
  const routineClaims = (routineId: string | null) => ({
    entry: "app" as const,
    claims: {
      modelOrigin: null,
      taintSources: [],
      skillsInContext: [],
      customEndpointContext: false,
      toolCalls: [],
    },
    routine: { routineId, taskUntrusted: false, webhook: null },
  });

  it("没有授权的 Routine：claims 申报什么都读不出预算（autoTrade = null）", () => {
    const { repos } = setup();
    repos.runClaims.save("run-1", routineClaims("rt-1"));
    const reader = storedClaimsReader(repos.runClaims, repos.routineGrants);
    expect(reader.routineGrant("run-1")).toEqual({ routineId: "rt-1", autoTrade: null });
  });

  it("授权在执行环境里开了才读得到；Routine 已删（routineId null）按没开", () => {
    const { repos } = setup();
    repos.runClaims.save("run-1", routineClaims("rt-1"));
    repos.runClaims.save("run-2", routineClaims(null));
    repos.routineGrants.set("rt-1", "100");
    const reader = storedClaimsReader(repos.runClaims, repos.routineGrants);
    expect(reader.routineGrant("run-1")).toMatchObject({
      routineId: "rt-1",
      autoTrade: { budgetUsd: "100" },
    });
    expect(reader.routineGrant("run-2")).toBeNull();
    expect(reader.routineGrant("run-unknown")).toBeUndefined();
  });
});

describe("RoutineTradeGrantRepository", () => {
  it("原值重提不动起算；调低保留起算；调高重新起算；撤销幂等", () => {
    const { repos, advance } = setup();
    const opened = repos.routineGrants.set("rt-1", "100");
    advance(60_000);
    expect(repos.routineGrants.set("rt-1", "100")).toEqual(opened);
    expect(repos.routineGrants.set("rt-1", "50", { keepSince: true }).since).toBe(opened.since);
    const raised = repos.routineGrants.set("rt-1", "200");
    expect(raised.since).not.toBe(opened.since);
    expect(repos.routineGrants.revoke("rt-1")).toBe(true);
    expect(repos.routineGrants.revoke("rt-1")).toBe(false);
    expect(repos.routineGrants.get("rt-1")).toBeNull();
  });
});

describe("执行账本自带 Routine 来源（SIG-91）", () => {
  it("autoSubmittedForRoutine 只数该 Routine 起算后、策略放行且已提交的尝试", () => {
    const { repos, advance } = setup();
    const base = {
      approvalId: "a",
      botId: "bot",
      venue: "hl",
      network: "testnet" as const,
      account: "0x1",
      request: {},
    };
    const auto = repos.executions.register({
      ...base,
      clientOrderId: "c1",
      routineId: "rt-1",
      auto: true,
    })!;
    repos.executions.register({ ...base, approvalId: "b", clientOrderId: "c2", routineId: "rt-1" });
    repos.executions.register({
      ...base,
      approvalId: "c",
      clientOrderId: "c3",
      routineId: "rt-2",
      auto: true,
    });
    advance(1000);
    repos.executions.advance(auto, "submit");
    expect(
      repos.executions
        .autoSubmittedForRoutine("rt-1", "2026-10-24T00:00:00.000Z")
        .map((e) => e.clientOrderId),
    ).toEqual(["c1"]);
    expect(repos.executions.autoSubmittedForRoutine("rt-1", "2026-10-25T00:00:00.000Z")).toEqual(
      [],
    );
  });
});

describe("WriteOrigin · routine claims 没有预算字段（SIG-91）", () => {
  const origin = (extra: Record<string, unknown>) => ({
    type: "routine",
    botId: "bot",
    routineId: "rt-1",
    runId: "run-1",
    toolCallId: "call-1",
    claims: {
      modelOrigin: null,
      taintSources: [],
      skillsInContext: [],
      customEndpointContext: false,
      toolCalls: [],
      taskUntrusted: false,
      webhook: null,
      ...extra,
    },
  });

  it("调用方带 autoTrade / remainingBudgetUsd 一律被入口 schema 拒（strict），无从放宽", () => {
    expect(WriteOriginSchema.safeParse(origin({})).success).toBe(true);
    expect(
      WriteOriginSchema.safeParse(origin({ autoTrade: { budgetUsd: "1000", since: "x" } })).success,
    ).toBe(false);
    expect(WriteOriginSchema.safeParse(origin({ remainingBudgetUsd: "1000" })).success).toBe(false);
  });
});
