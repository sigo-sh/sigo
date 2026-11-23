import { describe, expect, it } from "vitest";

import {
  isConversationalPushKind,
  MAX_ACCOUNTS_PER_DEVICE,
  MAX_DEVICES_PER_ACCOUNT,
  MAX_FILLS_ACCOUNTS,
  PUSH_KINDS,
  pushCapacityViolation,
  pushKindRegistry,
  pushLaneOf,
  pushLaneOfPayload,
  type PushKind,
} from "./pushKinds";

describe("推送种类登记", () => {
  it("能开通 / 投递 = 代码里的种类 ∩ 库里登记过的；每个登记对象只读一次表", async () => {
    let reads = 0;
    const registry = pushKindRegistry(async () => {
      reads += 1;
      return ["bot", "fills", "social"];
    });
    expect(await registry.has("bot")).toBe(true);
    expect(await registry.has("strategy")).toBe(false);
    expect(await registry.has("fills")).toBe(true);
    expect(reads).toBe(1);
  });
});

describe("种类 → 车道（ADR-0330 §4）", () => {
  it("每一种都有车道：成交 / Bot / 待签 / 部署走 txn，私信与群走 social", () => {
    const lanes = Object.fromEntries(PUSH_KINDS.map((kind) => [kind, pushLaneOf(kind)]));
    expect(lanes).toEqual({
      fills: "txn",
      bot: "txn",
      sign: "txn",
      strategy: "txn",
      dm: "social",
      dm_request: "social",
      group_mention: "social",
      group_reply: "social",
      group_digest: "social",
    } satisfies Record<PushKind, string>);
  });

  it("会话型（投递前回查收件箱）恰好是 social 车道的那些", () => {
    expect(PUSH_KINDS.filter(isConversationalPushKind)).toEqual(
      PUSH_KINDS.filter((kind) => pushLaneOf(kind) === "social"),
    );
  });

  it("outbox 载荷 → 车道：按 kind 判；已读同步走 social；不认识的种类抛错（整批重排，不错投）", () => {
    expect(pushLaneOfPayload({ v: 1, kind: "bot" })).toBe("txn");
    expect(pushLaneOfPayload({ v: 1, kind: "group_digest" })).toBe("social");
    expect(pushLaneOfPayload({ v: 1, kind: "dm_read" })).toBe("social");
    expect(() => pushLaneOfPayload({ kind: "toString" })).toThrow(TypeError);
    expect(() => pushLaneOfPayload(null)).toThrow(TypeError);
  });
});

describe("订阅容量（与 NOTIFICATION_DB 三个触发器同口径）", () => {
  const ids = (prefix: string, n: number) =>
    new Set(Array.from({ length: n }, (_, i) => `${prefix}${i}`));
  const base = {
    kind: "bot" as PushKind,
    userId: "u-new",
    deviceId: "d-new",
    accountsOnDevice: new Set<string>(),
    devicesOfAccount: new Set<string>(),
    fillsAccounts: new Set<string>(),
  };

  it("一台设备至多 10 个账户；已在这台设备上的账户再开不占新额度", () => {
    const full = ids("u", MAX_ACCOUNTS_PER_DEVICE);
    expect(pushCapacityViolation({ ...base, accountsOnDevice: full })).toBe("device");
    expect(pushCapacityViolation({ ...base, accountsOnDevice: full, userId: "u3" })).toBeNull();
    expect(
      pushCapacityViolation({ ...base, accountsOnDevice: ids("u", MAX_ACCOUNTS_PER_DEVICE - 1) }),
    ).toBeNull();
  });

  it("一个账户至多 10 台未失效设备；已在名单里的设备不占新额度", () => {
    const full = ids("d", MAX_DEVICES_PER_ACCOUNT);
    expect(pushCapacityViolation({ ...base, devicesOfAccount: full })).toBe("account");
    expect(pushCapacityViolation({ ...base, devicesOfAccount: full, deviceId: "d0" })).toBeNull();
  });

  it("fills 至多 5 个账户（单条 WS 配额），只管 fills 种类", () => {
    const full = ids("u", MAX_FILLS_ACCOUNTS);
    expect(pushCapacityViolation({ ...base, kind: "fills", fillsAccounts: full })).toBe("fills");
    expect(pushCapacityViolation({ ...base, kind: "bot", fillsAccounts: full })).toBeNull();
    expect(
      pushCapacityViolation({ ...base, kind: "fills", fillsAccounts: full, userId: "u1" }),
    ).toBeNull();
  });
});
