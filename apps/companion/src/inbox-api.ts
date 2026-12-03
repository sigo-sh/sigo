import type { ServerResponse } from "node:http";

import { proofSchema } from "@sigo/access/contract";
import {
  INBOX_PATHS,
  inboxTargetSchema,
  pushRegistrationForGatewaySchema,
} from "@sigo/notifications/contract";
import { resolveAlert } from "@sigo/notifications/server";
import {
  inboxMarkRequestSchema,
  inboxPreviewRequestSchema,
  inboxReplyRequestSchema,
  requestIdentity,
  type ControlHolder,
  type InboxRequest,
} from "@sigo/terminals/contract";
import { markAgentSeen, previewRequest, readInbox, replyToRequest } from "@sigo/terminals/server";

import type {
  ApiOptions,
  ApiRoute,
  DeviceContext,
  DeviceHandler,
  OwnerHandler,
} from "./api-context.ts";
import { readJson, reject, send, writeResponse } from "./http-io.ts";
import { streamInbox } from "./workbench.ts";

// Inbox 与推送登记（ADR-0007、ADR-0014）。本机主人不带证明、以「这台电脑」答复；受信设备每次带设备证明，
// 以设备身份答复，并记下提醒的投递与已读。推送登记只属于受信设备。

/** 快速回复最多等 core 这么久（核对、发送、重读三次往返）。 */
const QUICK_REPLY_TIMEOUT_MS = 15_000;

/**
 * 快速回复的两个端点：`preview` 核对请求并给末尾几行，`reply` 核对后以这台设备的身份接管并发送。
 * 请求过期时都返回 200 和过期说明（谁、何时处理过、agent 现在的状态），不发任何字节。
 */
async function quickReply(
  path: string,
  response: ServerResponse,
  { coreSessions, environmentId, terminalControl, watchCore }: ApiOptions,
  body: unknown,
  device: {
    holder: ControlHolder;
    active: () => boolean;
    replied: (request: InboxRequest) => void;
  },
): Promise<void> {
  const reply = path === INBOX_PATHS.reply ? inboxReplyRequestSchema.safeParse(body) : undefined;
  const preview = reply ? undefined : inboxPreviewRequestSchema.safeParse(body);
  if (!(reply ?? preview)?.success) return reject(response, 400, "invalid_request");
  const controller = new AbortController();
  const unwatch = watchCore(controller);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(QUICK_REPLY_TIMEOUT_MS)]);
  const context = { coreSessions, environmentId, control: terminalControl };
  try {
    // 先记下这台设备在答复：发送后 core 状态一变，推送循环就会撤回，这台设备不该再收到「已在别处处理」。
    // 请求已过期时它会收到本地的过期提示，同样不需要撤回通知。
    if (reply?.success) device.replied(reply.data.request);
    const result = reply?.success
      ? await replyToRequest(context, reply.data.request, reply.data.input, device.holder, signal)
      : preview?.success
        ? await previewRequest(context, preview.data.request, signal)
        : undefined;
    if (!result) return reject(response, 400, "invalid_request");
    if (result === "outcome_unknown") {
      return send(response, 504, { error: "outcome_unknown", outcomeUnknown: true });
    }
    // 回复可能已经发出：会话此刻失效时不回 401，免得客户端按「先接入再重试」把同一输入再发一次。
    if (!device.active())
      return reply
        ? reject(response, 410, "session_ended")
        : reject(response, 401, "session_required");
    if (result === "core_unavailable") return reject(response, 503, result);
    return send(response, 200, result);
  } finally {
    unwatch();
  }
}

async function applyInboxMark(
  response: ServerResponse,
  { marks, coreSessions, environmentId, watchCore }: ApiOptions,
  body: unknown,
  active: () => boolean,
): Promise<void> {
  const parsed =
    typeof body === "object" && body && "mark" in body
      ? inboxMarkRequestSchema.safeParse(body.mark)
      : undefined;
  if (!parsed?.success || parsed.data.entry.reference.environmentId !== environmentId)
    return reject(response, 400, "invalid_request");
  const { action, entry } = parsed.data;
  if (action === "read" && (entry.state === "done" || entry.state === "idle")) {
    const controller = new AbortController();
    const unwatch = watchCore(controller);
    try {
      await markAgentSeen(
        coreSessions,
        environmentId,
        entry,
        active,
        AbortSignal.any([controller.signal, AbortSignal.timeout(QUICK_REPLY_TIMEOUT_MS)]),
      );
    } catch {
      return reject(response, 503, "core_unavailable");
    } finally {
      unwatch();
    }
  } else {
    marks.mark(action, entry);
  }
  return send(response, 200, { marked: true });
}

// ---- 本机主人 ----

const ownerInbox: OwnerHandler = async ({ response, options }) => {
  const projected = options.inbox.current();
  if (!projected) return reject(response, 503, "core_unavailable");
  return send(response, 200, projected.inbox);
};

const ownerQuickReply: OwnerHandler = async ({ request, response, options, caller, path }) =>
  quickReply(path, response, options, await readJson(request), {
    holder: { kind: "computer" },
    active: caller.active,
    replied: () => undefined,
  });

const ownerOpen: OwnerHandler = async ({ request, response, options, caller }) => {
  const target = inboxTargetSchema.safeParse(await readJson(request));
  if (!target.success) return reject(response, 400, "invalid_request");
  // 提醒投递只属于设备；本机主人只按请求或终端打开。
  if ("deliveryId" in target.data) return reject(response, 404, "delivery_unavailable");
  const pending = "request" in target.data ? target.data.request : target.data.terminal;
  const result = await readInbox(options.coreSessions, options.environmentId).then(
    (inbox) => inbox.resolve(pending),
    () => ({ status: "core_unavailable" }) as const,
  );
  if (!caller.active()) return reject(response, 401, "session_required");
  return send(response, 200, result);
};

// ---- 受信设备 ----

/** 受信设备的 Inbox 请求：已有会话、带合法证明的那台通知设备，以及原样的请求体。 */
type DeviceInboxHandler = (
  context: DeviceContext & { session: string },
  device: string,
  body: unknown,
) => Promise<void>;

/** 受信设备的 Inbox 与推送登记共用的前置：要会话、要设备证明，按用途核对通知设备。 */
function deviceInbox(purpose: "inbox" | "push-register", run: DeviceInboxHandler): DeviceHandler {
  return async (context) => {
    const { request, response, options, session } = context;
    if (!session || !options.access.hasSession(session))
      return reject(response, 401, "session_required");
    const body = await readJson(request);
    const proof = proofSchema.safeParse(body);
    if (!proof.success) return reject(response, 400, "invalid_request");
    const device = options.access.authorizeNotificationDevice(purpose, session, proof.data);
    if (!device) return reject(response, 403, "invalid_proof");
    return run({ ...context, session }, device, body);
  };
}

const devicePushRegister = deviceInbox(
  "push-register",
  async ({ response, options }, device, body) => {
    const registration = pushRegistrationForGatewaySchema.safeParse(body);
    if (!registration.success) return reject(response, 400, "invalid_request");
    options.notifications.register(device, registration.data);
    return send(response, 200, { registered: true });
  },
);

const deviceInboxList = deviceInbox("inbox", async ({ response, options }) => {
  const projected = options.inbox.current();
  if (!projected) return reject(response, 503, "core_unavailable");
  return send(response, 200, projected.inbox);
});

const deviceMark = deviceInbox("inbox", async ({ response, options, session }, _device, body) =>
  applyInboxMark(response, options, body, () => options.access.hasSession(session)),
);

const deviceQuickReply = deviceInbox(
  "inbox",
  async ({ response, options, session, path }, device, body) =>
    quickReply(path, response, options, body, {
      holder: { kind: "device", name: options.access.sessionDeviceName(session) ?? null },
      active: () => options.access.hasSession(session),
      // 这台设备在答复：它收到的提醒算已读，之后不再给它发「已在别处处理」。
      replied: (answered) => options.notifications.recordReplied(device, answered),
    }),
);

const deviceStream = deviceInbox("inbox", async ({ response, options, session }) =>
  writeResponse(
    response,
    streamInbox(options.inbox, {
      active: () => options.access.hasSession(session),
      watch(controller) {
        const unwatchSession = options.access.watchAccessSession(session, controller);
        const unwatchCore = options.watchCore(controller);
        return () => {
          unwatchSession();
          unwatchCore();
        };
      },
    }),
  ),
);

const deviceOpen = deviceInbox("inbox", async ({ response, options, session }, device, body) => {
  const { notifications, coreSessions, environmentId, access } = options;
  const target = inboxTargetSchema.safeParse(body);
  if (!target.success) return reject(response, 400, "invalid_request");
  const deliveryId = "deliveryId" in target.data ? target.data.deliveryId : undefined;
  const pending =
    "deliveryId" in target.data
      ? notifications.open(device, target.data.deliveryId)
      : "request" in target.data
        ? target.data.request
        : target.data.terminal;
  if (!pending) return reject(response, 404, "delivery_unavailable");
  const result = await readInbox(coreSessions, environmentId).then(
    (inbox) =>
      deliveryId
        ? resolveAlert(pending, (resolved) => inbox.resolve(resolved))
        : inbox.resolve(pending),
    () => ({ status: "core_unavailable" }) as const,
  );
  if (!access.hasSession(session)) return reject(response, 401, "session_required");
  // 从提醒点开、请求仍有效：这条在所有设备上都算已读。
  if (deliveryId && result.status === "current" && "createdAt" in pending)
    options.marks.mark("read", requestIdentity(pending));
  return send(response, 200, {
    ...result,
    delivery: deliveryId && notifications.recordRead(device, deliveryId, result),
  });
});

/** Inbox 与推送登记的路由。 */
export const INBOX_ROUTES: Readonly<Record<string, ApiRoute>> = {
  [INBOX_PATHS.inbox]: { owner: ownerInbox, device: deviceInboxList },
  [INBOX_PATHS.stream]: {
    owner: async ({ response, options, access }) =>
      writeResponse(response, streamInbox(options.inbox, access)),
    device: deviceStream,
  },
  [INBOX_PATHS.mark]: {
    owner: async ({ request, response, options, caller }) =>
      applyInboxMark(response, options, await readJson(request), caller.active),
    device: deviceMark,
  },
  [INBOX_PATHS.preview]: { owner: ownerQuickReply, device: deviceQuickReply },
  [INBOX_PATHS.reply]: { owner: ownerQuickReply, device: deviceQuickReply },
  [INBOX_PATHS.open]: { owner: ownerOpen, device: deviceOpen },
  [INBOX_PATHS.pushRegister]: { device: devicePushRegister },
};
