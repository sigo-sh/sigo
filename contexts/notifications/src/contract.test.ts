import { randomBytes, randomUUID } from "node:crypto";

import { describe, expect, test } from "vitest";

import {
  PUSH_PLACEHOLDER,
  PUSH_PLACEHOLDER_BODIES,
  PUSH_UNREADABLE,
  pushAlertText,
  pushGatewaySendSchema,
  sealedPushMessageSchema,
  type PushContent,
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
    expect(PUSH_PLACEHOLDER).toEqual({
      title: "Sigo",
      body: "New notification. Open Sigo to view.",
    });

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

describe("pushAlertText and unreadable copy", () => {
  const baseContent: Omit<PushContent, "state" | "message"> = {
    deliveryId: randomUUID(),
    title: "claude",
    tail: [],
    thread: "t1",
    request: null,
    collapse: null,
  };

  test("formats English fallback labels for each push state", () => {
    expect(pushAlertText({ ...baseContent, state: "blocked", message: null })).toEqual({
      title: "claude",
      body: "Needs you",
    });
    expect(pushAlertText({ ...baseContent, state: "error", message: "   " })).toEqual({
      title: "claude",
      body: "Error",
    });
    expect(pushAlertText({ ...baseContent, state: "done", message: null })).toEqual({
      title: "claude",
      body: "Done",
    });
    expect(
      pushAlertText({ ...baseContent, state: "handled", message: "ignored", tail: ["ignored"] }),
    ).toEqual({
      title: "claude",
      body: "Handled elsewhere",
    });
  });

  test("uses English unreadable fallback copy", () => {
    expect(PUSH_UNREADABLE).toEqual({
      title: "Sigo",
      body: "Unable to decrypt this notification. Open Sigo to re-enable notifications.",
    });
  });
});
