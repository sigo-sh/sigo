import { describe, expect, it } from "vitest";

import { setup } from "./__fixtures__/ownerDbHarness";

const PRO = {
  planKey: "pro",
  accessUntil: "2026-12-01T00:00:00.000Z",
  version: 3,
  features: { "bot.hosted_premium_model": 1, "bot.platform_allowance_daily": 2_000_000 },
};

describe("entitlement_snapshot（会话带来的权益快照，按 version 失效）", () => {
  it("没有行 = null（从未带过会话）；记下后读回同形", () => {
    const { repos } = setup();
    expect(repos.entitlement.get()).toBeNull();
    repos.entitlement.record(PRO);
    expect(repos.entitlement.get()).toEqual(PRO);
  });

  it("同值不写（recorded_at 不动）；version 变了即改写", () => {
    const { repos, storage, advance } = setup();
    const recordedAt = () =>
      storage.sql
        .exec<{ recorded_at: string }>("SELECT recorded_at FROM bot_entitlement_snapshot")
        .one().recorded_at;
    repos.entitlement.record(PRO);
    const first = recordedAt();
    advance(1_000);
    repos.entitlement.record(PRO);
    expect(recordedAt()).toBe(first);
    repos.entitlement.record({
      ...PRO,
      planKey: "free",
      accessUntil: null,
      version: 0,
      features: {},
    });
    expect(repos.entitlement.get()).toMatchObject({ planKey: "free", version: 0 });
    expect(recordedAt()).not.toBe(first);
  });

  it("坏行读回 null（fail-closed 到 free）", () => {
    const { repos, storage } = setup();
    repos.entitlement.record(PRO);
    storage.sql.exec("UPDATE bot_entitlement_snapshot SET features_json = '{\"v\":2}'");
    expect(repos.entitlement.get()).toBeNull();
  });
});
