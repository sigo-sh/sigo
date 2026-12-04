import type { NotificationResponse } from "expo-notifications";
import { beforeEach, expect, test, vi } from "vitest";

import { PUSH_ACTION } from "./push-actions.ts";

// Background execution for lock-screen notification actions: queued read/snooze marks when locked, and local notices when replies fail.
// Native boundaries (keychain, notifications, Relay) are mocked so only this module's queuing and fallback logic is tested.

const store = new Map<string, string>();
const listeners: ((response: NotificationResponse) => void)[] = [];

vi.mock("expo", () => ({ requireOptionalNativeModule: () => null }));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 0,
  getItemAsync: vi.fn(async (key: string) => store.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => void store.set(key, value)),
  deleteItemAsync: vi.fn(async (key: string) => void store.delete(key)),
}));
vi.mock("expo-notifications", () => ({
  addNotificationResponseReceivedListener: (listener: (response: NotificationResponse) => void) =>
    listeners.push(listener),
  dismissNotificationAsync: vi.fn(async () => undefined),
  getLastNotificationResponse: () => null,
  scheduleNotificationAsync: vi.fn(async () => "scheduled"),
}));
vi.mock("./environment-api.ts", () => ({
  markInboxEntry: vi.fn(),
  replyInboxRequest: vi.fn(),
}));
vi.mock("./environment/relay.ts", () => ({ relayConnectionFor: () => ({}) }));
vi.mock("./push-notifications.ts", () => ({
  CONFIRM_ACTIONS_IN_APP: false,
  decryptPush: vi.fn(),
  findEnvelope: (data: { envelope?: unknown }) => data.envelope,
  registerPushCategories: async () => undefined,
}));

const { markInboxEntry, replyInboxRequest } = await import("./environment-api.ts");
const { decryptPush } = await import("./push-notifications.ts");
const { scheduleNotificationAsync } = await import("expo-notifications");
const { flushPendingMarks, listenNotificationActions } = await import("./notification-actions.ts");

const PENDING = "sigo.push-pending-marks";

function envelope(id: string) {
  return { registration: id, sealed: id };
}

function decrypted(id: string): Awaited<ReturnType<typeof decryptPush>> {
  const reference = { environmentId: "environment", coreId: "core", address: id };
  return {
    computer: { service: new URL("https://service.test"), environmentId: "environment" },
    content: {
      state: "blocked",
      title: "agent",
      collapse: `collapse-${id}`,
      request: { reference, createdAt: 1, turn: 1, blockedAt: 1 },
    },
  } as unknown as Awaited<ReturnType<typeof decryptPush>>;
}

function respond(id: string, action: string, data: unknown = { envelope: envelope(id) }) {
  const response = {
    actionIdentifier: action,
    notification: { request: { identifier: `notification-${id}`, content: { data } } },
  } as unknown as NotificationResponse;
  for (const listener of listeners) listener(response);
}

function pending() {
  const stored = store.get(PENDING);
  return stored ? (JSON.parse(stored) as { envelope: unknown; action: string }[]) : [];
}

beforeEach(() => {
  store.clear();
  vi.mocked(markInboxEntry).mockReset();
  vi.mocked(replyInboxRequest).mockReset();
  vi.mocked(decryptPush).mockReset();
  vi.mocked(scheduleNotificationAsync).mockClear();
});

listenNotificationActions();

test("补发期间新记下的已读不会被补发结束时的写回覆盖", async () => {
  store.set(PENDING, JSON.stringify([{ envelope: envelope("a"), action: "read" }]));
  vi.mocked(decryptPush).mockImplementation(async (data) =>
    decrypted((data as { registration: string }).registration),
  );
  let release = () => {};
  vi.mocked(markInboxEntry)
    .mockImplementationOnce(
      () => new Promise<never>((resolve) => (release = () => resolve(undefined as never))),
    )
    .mockRejectedValueOnce(new Error("locked"));

  const flushing = flushPendingMarks();
  await vi.waitFor(() => expect(markInboxEntry).toHaveBeenCalledTimes(1));
  // While flushing a, tapping "Mark as read" on b from the lock screen cannot send yet and gets queued.
  respond("b", PUSH_ACTION.read);
  await vi.waitFor(() => expect(markInboxEntry).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setTimeout(resolve, 0));
  release();
  await flushing;
  await vi.waitFor(() => expect(pending()).toEqual([{ envelope: envelope("b"), action: "read" }]));
});

test("schedules an unconfirmed local notice with placeholder title when decryption fails during reply", async () => {
  vi.mocked(decryptPush).mockRejectedValue(
    new Error("Device key for this notification was not found."),
  );
  respond("c", PUSH_ACTION.key1);
  await vi.waitFor(() => expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1));
  expect(vi.mocked(scheduleNotificationAsync).mock.calls[0]?.[0]).toMatchObject({
    content: {
      title: "Sigo",
      body: "Could not confirm delivery. Tap to check this request.",
    },
    trigger: null,
  });
});

test("schedules a stale-request local notice when background reply reports the request is no longer active", async () => {
  vi.mocked(decryptPush).mockResolvedValue(decrypted("d"));
  vi.mocked(replyInboxRequest).mockResolvedValue({
    status: "handled",
    handler: null,
    agent: null,
  });
  respond("d", PUSH_ACTION.key1);
  await vi.waitFor(() => expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1));
  expect(vi.mocked(scheduleNotificationAsync).mock.calls[0]?.[0]).toMatchObject({
    identifier: "collapse-d",
    content: {
      title: "agent",
      body: "Not sent: this request is stale. Tap to see who handled it.",
    },
    trigger: null,
  });
});
