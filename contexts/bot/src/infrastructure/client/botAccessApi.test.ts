import { describe, expect, it } from "vitest";

import type { KeyFailure } from "@sigla/agent-tooling";

import { decodeBotAccess, templatesUsable } from "./botAccessApi";

/** `/me` 的所有者摘要（线上形状，`@sigla/bot/contract` 的 `ownerViewSchema`）。 */
function owner(fields: Record<string, unknown>) {
  return { status: "active", purgeAt: null, keyFailures: null, modelAccess: "hosted", ...fields };
}

const KEY_FAILURE: KeyFailure = {
  credentialId: "c1",
  provider: "deepseek",
  endpointName: null,
  region: null,
  reason: "invalid_key",
  since: "2026-11-06T10:42:00.000Z",
  chat: true,
  check: false,
  pausedRoutines: 1,
  pausedBotIds: ["b1"],
};

describe("decodeBotAccess：失效带区域（SIGLA-1995）", () => {
  const decode = (failure: unknown) =>
    decodeBotAccess({ status: "ok", owner: owner({ keyFailures: [failure] }) });

  it("region 按契约解出（缺字段 / 坏值整份作废，SIG-228）", () => {
    expect(decode({ ...KEY_FAILURE, provider: "kimi", region: "cn" })).toMatchObject({
      keyFailures: [{ region: "cn" }],
    });
    const { region: _region, ...legacy } = KEY_FAILURE;
    expect(() => decode(legacy)).toThrow();
    expect(() => decode({ ...KEY_FAILURE, region: "eu" })).toThrow();
  });
});

describe("decodeBotAccess（apps/bot GET /me）", () => {
  it("三种服务端结果原样解出", () => {
    expect(decodeBotAccess({ status: "ok", owner: owner({ keyFailures: null }) })).toEqual({
      status: "ok",
      ownerStatus: "active",
      purgeAt: null,
      keyFailures: null,
    });
    expect(
      decodeBotAccess({
        status: "ok",
        owner: owner({ keyFailures: [KEY_FAILURE] }),
      }),
    ).toEqual({
      status: "ok",
      ownerStatus: "active",
      purgeAt: null,
      keyFailures: [KEY_FAILURE],
    });
    expect(
      decodeBotAccess({
        status: "ok",
        owner: owner({ status: "stopped", purgeAt: "2027-04-23T00:00:00.000Z", keyFailures: [] }),
      }),
    ).toEqual({
      status: "ok",
      ownerStatus: "stopped",
      purgeAt: "2027-04-23T00:00:00.000Z",
      keyFailures: [],
    });
    expect(decodeBotAccess({ status: "paused" })).toEqual({ status: "paused" });
  });

  it("坏形状一律抛（界面出重试），不伪装成维护中", () => {
    for (const body of [
      null,
      { status: "not_allowlisted", userId: "u-1" },
      { status: "ok", owner: { status: "weird", keyFailures: [] } },
      { status: "ok", owner: { status: "active", keyFailures: "broken" } },
      { status: "ok", owner: { status: "active", keyFailures: [{ provider: "deepseek" }] } },
      {
        status: "ok",
        owner: { status: "active", keyFailures: [{ ...KEY_FAILURE, provider: "unknown" }] },
      },
      { status: "ok", owner: { status: "active" } },
      { status: "ok", owner: { status: "active" } },
      { status: "ok", owner: { status: "stopped", purgeAt: 1, keyFailures: null } },
      { status: "ok" },
    ])
      expect(() => decodeBotAccess(body)).toThrow();
  });
});

describe("templatesUsable（模板能否启用，SIGLA-1949）", () => {
  const ok = { status: "ok", ownerStatus: "active", purgeAt: null } as const;
  it("托管（无在用 key）恒可；自带 key 要对话槽可用；不知道 = undefined", () => {
    expect(templatesUsable({ ...ok, keyFailures: null })).toBe(true);
    expect(templatesUsable({ ...ok, keyFailures: [] })).toBe(true);
    expect(templatesUsable({ ...ok, keyFailures: [KEY_FAILURE] })).toBe(false);
    // 只有巡检槽失效：聊天照常，模板照常能启用（走它的 Routine 暂停）
    expect(
      templatesUsable({ ...ok, keyFailures: [{ ...KEY_FAILURE, chat: false, check: true }] }),
    ).toBe(true);
    expect(templatesUsable({ status: "paused" })).toBeUndefined();
    expect(templatesUsable("error")).toBeUndefined();
    expect(templatesUsable(undefined)).toBeUndefined();
  });
});
