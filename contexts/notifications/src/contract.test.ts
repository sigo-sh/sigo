import { randomBytes, randomUUID } from "node:crypto";

import { describe, expect, test } from "vitest";

import {
  PUSH_PLACEHOLDER,
  PUSH_PLACEHOLDER_BODIES,
  pushGatewaySendSchema,
  sealedPushMessageSchema,
} from "./contract.ts";

function baseMessage() {
  return {
    ttl: 60,
    priority: "high" as const,
    data: {
      registration: randomUUID(),
      sealed: randomBytes(64).toString("base64"),
    },
    title: "Sigo" as const,
  };
}

describe("sealedPushMessageSchema placeholder compatibility", () => {
  test("accepts both the new English placeholder and legacy Chinese placeholder", () => {
    expect(PUSH_PLACEHOLDER_BODIES).toEqual([
      "New notification. Open Sigo to view.",
      "有新提醒，打开应用查看。",
    ]);
    // Companion still emits the legacy placeholder in Stage 1 until the switchover ticket.
    expect(PUSH_PLACEHOLDER.body).toBe("有新提醒，打开应用查看。");

    for (const body of ["New notification. Open Sigo to view.", "有新提醒，打开应用查看。"]) {
      const parsed = sealedPushMessageSchema.safeParse({ ...baseMessage(), body });
      expect(parsed.success).toBe(true);
      const gatewaySend = pushGatewaySendSchema.safeParse({
        id: randomUUID(),
        device: "phone",
        message: { ...baseMessage(), body },
      });
      expect(gatewaySend.success).toBe(true);
    }
  });

  test("accepts omitted placeholder body for data-only notifications", () => {
    const parsed = sealedPushMessageSchema.safeParse(baseMessage());
    expect(parsed.success).toBe(true);
  });

  test("rejects arbitrary non-placeholder body or title strings", () => {
    for (const body of ["", "New alert", "Secret terminal output", "有新提醒"]) {
      const parsed = sealedPushMessageSchema.safeParse({ ...baseMessage(), body });
      expect(parsed.success).toBe(false);
    }
    expect(
      sealedPushMessageSchema.safeParse({
        ...baseMessage(),
        title: "Secret title",
        body: "New notification. Open Sigo to view.",
      }).success,
    ).toBe(false);
  });
});
