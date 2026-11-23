import { createExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";

import { NO_TRACE } from "@sigla/observability/testing";

import { SessionRpc } from "../users/sessionRpc";
import {
  account,
  db,
  device,
  managed,
  opened,
  resetPushTestState,
  runtime,
} from "./testing/pushTestKit";

// bot 休眠判定经 `SessionRpc.activeBotPushSubscriptions` 问的那一个数（SIGLA-1664）：与投递同一口径。

beforeEach(resetPushTestState);

const rpc = (env = runtime) => new SessionRpc(createExecutionContext(), env);

describe("SessionRpc.activeBotPushSubscriptions", () => {
  it("只数本账户、bot 种类、未撤订且设备仍有效的订阅", async () => {
    const owner = await account();
    const other = await account();
    const first = await opened(owner, device());
    await opened(owner, device());
    await opened(owner, device(), "fills");
    await opened(other, device());
    expect(await rpc().activeBotPushSubscriptions({ userId: owner.userId }, NO_TRACE)).toBe(2);

    const revoked = await managed(first.subscriptionId, first.managementSecret, {
      method: "DELETE",
    });
    expect(revoked.ok).toBe(true);
    expect(await rpc().activeBotPushSubscriptions({ userId: owner.userId }, NO_TRACE)).toBe(1);

    await db().prepare("UPDATE push_devices SET disabled_at = '2026-10-25T00:00:00.000Z'").run();
    expect(await rpc().activeBotPushSubscriptions({ userId: owner.userId }, NO_TRACE)).toBe(0);
  });

  it("推送栈没开 → 抛错（bot 不据此判零订阅）", async () => {
    const owner = await account();
    await expect(
      rpc({ ...runtime, NOTIFICATIONS_ENABLED: "false" }).activeBotPushSubscriptions(
        { userId: owner.userId },
        NO_TRACE,
      ),
    ).rejects.toThrow("NOTIFICATIONS_UNAVAILABLE");
  });
});
