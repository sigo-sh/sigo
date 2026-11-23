import type { Locale } from "@sigla/i18n-locales/server";

import type { ExpoMessage } from "../../domain/pushMessages";
import {
  createFakeConversations,
  createFakeExpo,
  createFakeUsers,
  createMemoryNotificationStore,
} from "../../testing";
import { createNotifications } from "../notifications";
import type { ConversationPushSource, ExpoSendResult } from "../ports";

export const NOW = Date.parse("2026-11-18T12:00:00.000Z");

/** 内存仓储 + 假 Expo + 假 users 的用例装配；`account()` 每个账户一个 Bearer（无登录设备的老会话）。 */
export function harness(
  options: {
    kinds?: readonly string[];
    conversations?: Partial<ConversationPushSource>;
    expo?: (message: ExpoMessage) => ExpoSendResult | undefined;
  } = {},
) {
  const store = createMemoryNotificationStore(
    options.kinds === undefined ? {} : { kinds: options.kinds },
  );
  const expo = createFakeExpo(options.expo);
  const users = createFakeUsers();
  const logs: string[] = [];
  let seq = 0;
  const notifications = createNotifications({
    features: { enabled: true, fills: true, conversations: true },
    store: () => store,
    users,
    conversations: createFakeConversations(options.conversations),
    expo,
    fillStream: null,
    newId: () => `00000000-0000-4000-8000-${String((seq += 1)).padStart(12, "0")}`,
    log: (event) => logs.push(event),
  });
  function account(card?: { displayName: string | null; username: string | null }) {
    const userId = crypto.randomUUID();
    const bearer = `bearer-${userId}`;
    users.users.push({
      userId,
      sessions: { [bearer]: null },
      ...(card ? { card: { ...card, deactivated: false } } : {}),
    });
    return { userId, bearer };
  }
  function device(locale: Locale = "en-US") {
    return {
      installationId: crypto.randomUUID(),
      token: `ExpoPushToken[${crypto.randomUUID()}]`,
      locale,
      platform: "ios" as const,
    };
  }
  return { store, expo, users, logs, notifications, account, device };
}
