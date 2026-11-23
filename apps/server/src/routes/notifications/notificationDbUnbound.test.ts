import { describe, expect, it, vi } from "vitest";

import { openSubscriptionEndpoint } from "@sigla/notifications/contract";

import { createServerApp } from "../../app";
import { consumeNotificationBatch } from "./consumer";

// ADR-0330 §7：推送开关开着却没绑 NOTIFICATION_DB = 配置错，显式 fail-closed（错误日志 + 503 / Queue 重试），不静默降级。
describe("NOTIFICATION_DB 未绑定 fail-closed", () => {
  const env = { NOTIFICATIONS_ENABLED: "true" } as never;

  it("开通回 503 并记 notification_db_unbound；Queue 整批重试不丢", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = createServerApp({ now: () => 1000 });
    const response = await app.request(
      "/api/notifications/v1/subscriptions",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(openSubscriptionEndpoint.examples[0].request),
      },
      env,
    );
    expect(response.status).toBe(503);
    expect(error.mock.calls.flat().join("\n")).toContain("notification_db_unbound");

    const retryAll = vi.fn();
    const ack = vi.fn();
    await consumeNotificationBatch(
      { messages: [{ body: {}, ack, retry: vi.fn(), attempts: 1 }], retryAll } as never,
      env,
    );
    expect(retryAll).toHaveBeenCalledTimes(1);
    expect(ack).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
