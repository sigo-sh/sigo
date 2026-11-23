/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 运营改绑的 D1 条件写（SIGLA-2320 review A1 / A2）在真 D1 里：检查归属与改指在同一事务，
// 读到的绑定在写之前被别人改了 → 整批回滚（不覆盖别人的改动）；单群覆盖投影整群替换是一个事务。
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import {
  BindingConflictError,
  createD1AutoGroupBindingOps,
  createD1GroupConfig,
} from "@sigla/social/server";

import { resetGroups, resetSocial } from "../social/testing/groupTestKit";

const NOW = "2026-11-13T00:00:00.000Z";

async function bindingOf(marketRef: string) {
  return env.SOCIAL_DB.prepare(
    "SELECT group_key, source FROM group_market_bindings WHERE market_ref = ? AND closed_at IS NULL",
  )
    .bind(marketRef)
    .first<{ group_key: string; source: string }>();
}

async function seedBinding(marketRef: string, groupKey: string) {
  await env.SOCIAL_DB.prepare(
    "INSERT INTO group_market_bindings (market_ref, group_key, source, bound_at) VALUES (?, ?, 'auto', ?)",
  )
    .bind(marketRef, groupKey, NOW)
    .run();
}

describe("运营改绑的条件写", () => {
  beforeEach(async () => {
    await resetSocial();
    await resetGroups();
    await env.SOCIAL_DB.prepare("DELETE FROM group_template_overrides").run();
  });

  it("全部期望兑现：落库的改指、现算的新插，一次改完", async () => {
    await seedBinding("perp:BTC", "asset:BTC");
    const ops = createD1AutoGroupBindingOps(env.SOCIAL_DB.withSession("first-primary"));
    const moved = await ops.assign({
      fromGroupKey: "asset:BTC",
      toGroupKey: "asset:MAJORS",
      stored: ["perp:BTC"],
      computed: ["perp:ETH"],
      now: NOW,
    });
    expect(moved).toBe(2);
    expect(await bindingOf("perp:BTC")).toEqual({ group_key: "asset:MAJORS", source: "operator" });
    expect(await bindingOf("perp:ETH")).toEqual({ group_key: "asset:MAJORS", source: "operator" });
  });

  it("读到的绑定在写之前被别人改绑：整批回滚，别人的改动原样保留", async () => {
    // 运营 A 读到 perp:BTC 在 asset:BTC、perp:SOL 在 asset:BTC；写之前运营 B 把 perp:BTC 改到了 asset:OG。
    await seedBinding("perp:BTC", "asset:OG");
    await seedBinding("perp:SOL", "asset:BTC");
    const ops = createD1AutoGroupBindingOps(env.SOCIAL_DB.withSession("first-primary"));
    await expect(
      ops.assign({
        fromGroupKey: "asset:BTC",
        toGroupKey: "asset:MAJORS",
        stored: ["perp:BTC", "perp:SOL"],
        computed: [],
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(BindingConflictError);
    expect(await bindingOf("perp:BTC")).toEqual({ group_key: "asset:OG", source: "auto" });
    expect(await bindingOf("perp:SOL")).toEqual({ group_key: "asset:BTC", source: "auto" });
  });

  it("现算的市场在写之前被别人落库：整批回滚", async () => {
    await seedBinding("perp:ETH", "asset:OG");
    const ops = createD1AutoGroupBindingOps(env.SOCIAL_DB.withSession("first-primary"));
    await expect(
      ops.assign({
        fromGroupKey: "asset:ETH",
        toGroupKey: "asset:MAJORS",
        stored: [],
        computed: ["perp:ETH"],
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(BindingConflictError);
    expect(await bindingOf("perp:ETH")).toEqual({ group_key: "asset:OG", source: "auto" });
  });

  it("单群覆盖投影整群替换（一个事务），读回与写入的字段集一致", async () => {
    const store = createD1GroupConfig(env.SOCIAL_DB.withSession("first-primary"), () => 0);
    await store.projectOverrides({
      groupId: "g1",
      templateKind: "asset",
      fields: ["rules", "mentions"],
      now: NOW,
    });
    await store.projectOverrides({
      groupId: "g1",
      templateKind: "asset",
      fields: ["rules"],
      now: NOW,
    });
    expect(await store.projectedOverrideFields("g1")).toEqual(["rules"]);
  });
});
