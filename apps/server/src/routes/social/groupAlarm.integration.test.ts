import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetUsers } from "../users/testing/pairingTestKit";
import { createGroup, groupUser, resetGroups, resetSocial } from "./testing/groupTestKit";

// 群 DO 的 alarm 走 `runAlarm`（SIG-128，ADR-0330 §2）：某一段（归档）整体抛错，投影 outbox 仍按到期时刻重挂 alarm。

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

afterEach(() => vi.restoreAllMocks());

type Spied = {
  processArchiveWork(): Promise<void>;
  writeProjection(projection: unknown): Promise<void>;
};

describe("SocialGroup alarm 先排后干", () => {
  it("归档 task 抛错 + 投影写失败：投影 outbox 的行还在，alarm 仍被重挂（不晚于兜底一分钟）", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const owner = await groupUser();
    const { groupId } = await createGroup(owner);
    const stub = env.SOCIAL_GROUP.getByName(groupId);
    await runInDurableObject(stub, async (instance, state) => {
      const spied = instance as unknown as Spied;
      vi.spyOn(spied, "processArchiveWork").mockRejectedValue(new TypeError("archive boom"));
      vi.spyOn(spied, "writeProjection").mockRejectedValue(new Error("d1 down"));
      // 拨到远处：由 runDurableObjectAlarm 强制触发一次，不被运行时自己提前跑掉。
      await state.storage.setAlarm(Date.now() + 3_600_000);
    });

    await runDurableObjectAlarm(stub);

    const { next, pending } = await runInDurableObject(stub, async (_instance, state) => ({
      next: await state.storage.getAlarm(),
      pending: state.storage.sql
        .exec("SELECT COUNT(*) AS n FROM outbox WHERE topic = 'group_projection'")
        .one()["n"],
    }));
    expect(pending).toBeGreaterThan(0);
    expect(next).not.toBeNull();
    expect(next! - Date.now()).toBeLessThanOrEqual(60_000);
  });
});
