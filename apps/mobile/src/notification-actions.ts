import { PUSH_PLACEHOLDER } from "@sigo/notifications/contract";
import { requestIdentity, type InboxRequest } from "@sigo/terminals/contract";
import { requireOptionalNativeModule } from "expo";
import {
  addNotificationResponseReceivedListener,
  dismissNotificationAsync,
  getLastNotificationResponse,
  scheduleNotificationAsync,
  type NotificationResponse,
} from "expo-notifications";
import {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  deleteItemAsync,
  getItemAsync,
  setItemAsync,
} from "expo-secure-store";
import { Platform } from "react-native";
import { z } from "zod";

import { markInboxEntry, replyInboxRequest } from "./environment-api.ts";
import { relayConnectionFor } from "./environment/relay.ts";
import { pushActionIntent } from "./push-actions.ts";
import {
  CONFIRM_ACTIONS_IN_APP,
  decryptPush,
  findEnvelope,
  registerPushCategories,
} from "./push-notifications.ts";

// 锁屏通知动作（不进 App 执行）：按键和文本回复由系统在解锁后交给 App 后台执行，走与快速回复同一个
// `inbox/reply` 核对；过期或结果未知时换成一条本地通知，点开进快速回复页看过期说明或现状。
// 已读、稍后提醒不需要解锁；锁着时读不到设备钥和登记（钥匙串「解锁时可读」），先记下，下次回到前台补发。

/** 回复经中继要核对、发送、重读三次往返；与快速回复页同一上限。 */
const REPLY_TIMEOUT_MS = 25_000;
/** 后台记标记的上限：iOS 只给后台执行几十秒。 */
const MARK_TIMEOUT_MS = 10_000;
/** 锁着时没能送出的已读 / 稍后提醒：只存密封信封和动作，首次解锁后可读。 */
const PENDING_MARKS = "sigo.push-pending-marks";
const pendingStorage = { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
const pendingMarksSchema = z.array(
  z.object({ envelope: z.unknown(), action: z.enum(["read", "snooze"]) }),
);

/**
 * iOS：系统为后台动作拉起 App 后，原生层（`patches/expo-notifications@58.1.9.patch`）先不交还后台时间，
 * 等这里处理完再结束，否则 App 会在经中继发出按键前被挂起。最长约 25 秒由原生层兜底。
 */
const emitter = requireOptionalNativeModule<{ finishNotificationResponse?: (key: string) => void }>(
  "ExpoNotificationsEmitter",
);

function finishResponse(response: NotificationResponse) {
  if (Platform.OS !== "ios") return;
  emitter?.finishNotificationResponse?.(
    `${response.notification.request.identifier}\n${response.actionIdentifier}`,
  );
}

/** 本地通知 data 上的标记：点开它进快速回复页（看过期说明或现状），而不是核对后进终端。 */
export const OPEN_QUICK_REPLY = "sigo.quickReply";

async function readPendingMarks() {
  const stored = await getItemAsync(PENDING_MARKS, pendingStorage).catch(() => null);
  if (!stored) return [];
  try {
    const parsed = pendingMarksSchema.safeParse(JSON.parse(stored));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

type PendingMark = z.infer<typeof pendingMarksSchema>[number];

/** 待补发队列的读改写串行执行：补发写回时不会覆盖期间新记下的标记。 */
let queue: Promise<void> = Promise.resolve();

function withQueue(task: () => Promise<void>): Promise<void> {
  const next = queue.then(task);
  queue = next.catch(() => undefined);
  return next;
}

async function writePendingMarks(marks: PendingMark[]) {
  if (marks.length) await setItemAsync(PENDING_MARKS, JSON.stringify(marks), pendingStorage);
  else await deleteItemAsync(PENDING_MARKS, pendingStorage);
}

function queueMark(envelope: unknown, action: "read" | "snooze") {
  return withQueue(async () =>
    writePendingMarks([...(await readPendingMarks()), { envelope, action }].slice(-50)),
  );
}

async function sendMark(envelope: unknown, action: "read" | "snooze") {
  const { computer, content } = await decryptPush(envelope);
  if (!content.request) return;
  await markInboxEntry(
    relayConnectionFor(computer.service, computer.environmentId),
    requestIdentity(content.request),
    action,
    AbortSignal.timeout(MARK_TIMEOUT_MS),
  );
}

let flushing: Promise<void> | undefined;

/** 回到前台时补发锁着时记下的已读 / 稍后提醒；还发不出去的留到下次。同时只有一次补发。 */
export function flushPendingMarks(): Promise<void> {
  flushing ??= flush().finally(() => {
    flushing = undefined;
  });
  return flushing;
}

async function flush() {
  const pending = await readPendingMarks();
  const sent: string[] = [];
  for (const mark of pending) {
    try {
      await sendMark(mark.envelope, mark.action);
      sent.push(JSON.stringify(mark));
    } catch {
      // 还发不出去：留在队列里。
    }
  }
  if (!sent.length) return;
  // 发送期间可能又记下了新标记：重新读队列，只删掉已发出的那几条。
  await withQueue(async () => {
    const left = [];
    for (const mark of await readPendingMarks()) {
      const index = sent.indexOf(JSON.stringify(mark));
      if (index === -1) left.push(mark);
      else sent.splice(index, 1);
    }
    await writePendingMarks(left);
  });
}

/** 换成一条本地通知，点开进快速回复页；替换键相同的旧通知（Android tag）被它替换。 */
async function notifyOutcome(
  envelope: unknown,
  title: string,
  body: string,
  collapse: string | null,
) {
  await scheduleNotificationAsync({
    ...(collapse && { identifier: collapse }),
    content: {
      title,
      body,
      data: { ...(envelope as Record<string, unknown>), [OPEN_QUICK_REPLY]: true },
      interruptionLevel: "active",
    },
    trigger: null,
  });
}

const UNCONFIRMED = "Could not confirm delivery. Tap to check this request.";

async function reply(envelope: unknown, input: Parameters<typeof replyInboxRequest>[2]) {
  let decrypted;
  try {
    decrypted = await decryptPush(envelope);
  } catch {
    // 解不开（设备钥丢失、登记已撤销）：没拿到标题和替换键，用占位标题提示去 App 里核对。
    await notifyOutcome(envelope, PUSH_PLACEHOLDER.title, UNCONFIRMED, null);
    return;
  }
  const { computer, content } = decrypted;
  const request: InboxRequest | null = content.state === "blocked" ? content.request : null;
  if (!request) return;
  try {
    const result = await replyInboxRequest(
      relayConnectionFor(computer.service, computer.environmentId),
      request,
      input,
      AbortSignal.timeout(REPLY_TIMEOUT_MS),
    );
    if (result.status === "sent") return;
    await notifyOutcome(
      envelope,
      content.title,
      "Not sent: this request is stale. Tap to see who handled it.",
      content.collapse,
    );
  } catch {
    // 断线或超时：可能送达也可能没有，不自动重发。
    await notifyOutcome(envelope, content.title, UNCONFIRMED, content.collapse);
  }
}

/** 处理一次不进 App 的通知动作；点按通知本身和需要进 App 确认的动作留给界面。 */
async function handle(response: NotificationResponse) {
  const { actionIdentifier, userText, notification } = response;
  const intent = pushActionIntent(actionIdentifier, userText);
  if (intent.kind === "none" || (intent.kind === "reply" && CONFIRM_ACTIONS_IN_APP)) return;
  const envelope = findEnvelope(notification.request.content.data);
  if (!envelope) return;
  // Android 点动作按钮不会自动收起通知；iOS 已收起，这里重复调用无害。
  await dismissNotificationAsync(notification.request.identifier).catch(() => undefined);
  if (intent.kind === "reply") {
    await reply(envelope, intent.input).catch(() => undefined);
    return;
  }
  try {
    await sendMark(envelope, intent.action);
  } catch {
    await queueMark(envelope, intent.action).catch(() => undefined);
  }
}

let handled: string | undefined;

function receive(response: NotificationResponse) {
  // 冷启动时同一条响应既是 last response 又会触发监听：按通知和动作去重。
  const key = `${response.notification.request.identifier}\n${response.actionIdentifier}`;
  if (handled === key) return;
  handled = key;
  void handle(response).finally(() => finishResponse(response));
}

/**
 * 在 JS 入口最早处调用：系统为通知动作在后台拉起 App 时，界面可能还没挂载，监听要先装上。
 * 同时补登记通知类别（升级后旧安装也有按键）。
 */
export function listenNotificationActions(): void {
  addNotificationResponseReceivedListener(receive);
  const last = getLastNotificationResponse();
  if (last) receive(last);
  void registerPushCategories().catch(() => undefined);
}
