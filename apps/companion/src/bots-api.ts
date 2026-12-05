import type { IncomingMessage, ServerResponse } from "node:http";

import { proofSchema } from "@sigo/access/contract";
import {
  BOT_API_PATHS,
  botStreamRequestSchema,
  createBotRequestSchema,
  deleteBotRequestSchema,
  getBotDocumentRequestSchema,
  getBotRequestSchema,
  markBotReadRequestSchema,
  saveBotDocumentRequestSchema,
  sendBotMessageRequestSchema,
  updateBotRequestSchema,
  type BotStreamEvent,
} from "@sigo/bots/contract";
import { BotServiceError, type BotService } from "@sigo/bots/server";

import type {
  ApiOptions,
  ApiRoute,
  DeviceContext,
  DeviceHandler,
  OwnerHandler,
} from "./api-context.ts";
import { readJson, reject, send, writeResponse } from "./http-io.ts";

const STREAM_HEADERS = {
  "Content-Type": "application/x-ndjson",
  "Cache-Control": "no-store, no-transform",
  "X-Accel-Buffering": "no",
} as const;

const HEARTBEAT_MS = 15_000;
const SESSION_CHECK_MS = 1_000;
const HIGH_WATER_BYTES = 16 * 1024;
const encoder = new TextEncoder();

function encodeEvent(event: BotStreamEvent): Uint8Array {
  return encoder.encode(`${JSON.stringify(event)}\n`);
}

function handleBotError(response: ServerResponse, error: unknown): void {
  if (error instanceof BotServiceError) {
    if (error.code === "bot_not_found") return reject(response, 404, error.code);
    if (error.code === "bot_paused") return reject(response, 409, error.code);
    return reject(response, 400, error.code);
  }
  throw error;
}

function streamBotEvents(
  request: IncomingMessage,
  bots: BotService,
  botId: string | undefined,
  access: {
    active(): boolean;
    watch(controller: AbortController): () => void;
  },
): Response {
  const controller = new AbortController();
  const { signal } = controller;
  const onClose = () => controller.abort();
  request.once("close", onClose);
  const unwatch = access.watch(controller);

  let open = true;
  let unsubscribe: (() => void) | undefined;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let sessionTimer: ReturnType<typeof setInterval> | undefined;

  function release(): void {
    unsubscribe?.();
    unsubscribe = undefined;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
    if (sessionTimer) {
      clearInterval(sessionTimer);
      sessionTimer = undefined;
    }
    unwatch();
    request.off("close", onClose);
  }

  const stream = new ReadableStream<Uint8Array>(
    {
      start(sink) {
        function finish(): void {
          if (!open) return;
          open = false;
          release();
          try {
            sink.close();
          } catch {
            // Stream already closed or cancelled.
          }
        }

        function enqueue(event: BotStreamEvent): void {
          if (!open || signal.aborted) return;
          if (!access.active()) {
            controller.abort();
            return;
          }
          sink.enqueue(encodeEvent(event));
        }

        const conversation = botId ? bots.getBot(botId) : undefined;
        enqueue({
          kind: "snapshot",
          revision: bots.getRevision(),
          environmentId: bots.environmentId,
          bots: bots.listBots(),
          ...(conversation !== undefined && { conversation }),
        });

        unsubscribe = bots.subscribe((event) => {
          if (botId !== undefined) {
            if (
              (event.kind === "conversation_item" ||
                event.kind === "turn_delta" ||
                event.kind === "turn_finished" ||
                event.kind === "documents_updated") &&
              event.botId !== botId
            ) {
              return;
            }
          }
          enqueue(event);
        });

        heartbeatTimer = setInterval(() => {
          if (!open || signal.aborted) return;
          if (!access.active()) {
            controller.abort();
            return;
          }
          enqueue({
            kind: "heartbeat",
            revision: bots.getRevision(),
            at: Date.now(),
          });
        }, HEARTBEAT_MS);

        sessionTimer = setInterval(() => {
          if (!access.active()) controller.abort();
        }, SESSION_CHECK_MS);

        if (signal.aborted) finish();
        else signal.addEventListener("abort", finish, { once: true });
      },
      cancel() {
        if (!open) return;
        open = false;
        release();
        controller.abort();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: HIGH_WATER_BYTES }),
  );

  return new Response(stream, { status: 200, headers: STREAM_HEADERS });
}

async function handleList(response: ServerResponse, options: ApiOptions): Promise<void> {
  return send(response, 200, {
    environmentId: options.environmentId,
    revision: options.bots.getRevision(),
    bots: options.bots.listBots(),
  });
}

async function handleCreate(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = createBotRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");
  try {
    const created = await options.bots.createBot(parsed.data);
    return send(response, 200, created);
  } catch (error) {
    return handleBotError(response, error);
  }
}

async function handleGet(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = getBotRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");
  const result = options.bots.getBot(parsed.data.botId);
  if (!result) return reject(response, 404, "bot_not_found");
  return send(response, 200, result);
}

async function handleMessage(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = sendBotMessageRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");
  try {
    const result = await options.bots.sendMessage(parsed.data);
    return send(response, 200, result);
  } catch (error) {
    return handleBotError(response, error);
  }
}

async function handleMarkRead(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = markBotReadRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");
  const bot = options.bots.markRead(parsed.data.botId, parsed.data.readSeq);
  if (!bot) return reject(response, 404, "bot_not_found");
  return send(response, 200, { bot });
}

async function handleUpdate(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = updateBotRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");
  try {
    const bot = options.bots.updateBot(parsed.data);
    if (!bot) return reject(response, 404, "bot_not_found");
    return send(response, 200, { bot });
  } catch (error) {
    return handleBotError(response, error);
  }
}

async function handleGetDocument(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = getBotDocumentRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");
  const doc = options.bots.getDocument(parsed.data.botId, parsed.data.kind);
  if (!doc) return reject(response, 404, "bot_not_found");
  return send(response, 200, { document: doc });
}

async function handleSaveDocument(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = saveBotDocumentRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");
  const result = await options.bots.saveDocument(
    parsed.data.botId,
    parsed.data.kind,
    parsed.data.content,
  );
  if (!result) return reject(response, 404, "bot_not_found");
  return send(response, 200, result);
}

async function handleDelete(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = deleteBotRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");
  const deleted = await options.bots.deleteBot(parsed.data.botId);
  if (!deleted) return reject(response, 404, "bot_not_found");
  return send(response, 200, { deleted: true, botId: parsed.data.botId });
}

type BotAction = (
  request: IncomingMessage,
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
  access: {
    active(): boolean;
    watch(controller: AbortController): () => void;
  },
) => Promise<void>;

function botRoute(action: BotAction): ApiRoute {
  const owner: OwnerHandler = async ({ request, response, options, access }) => {
    const body = await readJson(request);
    return action(request, response, options, body, access);
  };

  const device: DeviceHandler = async (context: DeviceContext) => {
    const { request, response, options, session } = context;
    if (!session || !options.access.hasSession(session)) {
      return reject(response, 401, "session_required");
    }
    const body = await readJson(request);
    const proof = proofSchema.safeParse(body);
    if (!proof.success) return reject(response, 400, "invalid_request");
    if (!options.access.authorizeSession("bots", session, proof.data)) {
      return reject(response, 403, "invalid_proof");
    }
    return action(request, response, options, body, {
      active: () => options.access.hasSession(session),
      watch(controller) {
        return options.access.watchAccessSession(session, controller);
      },
    });
  };

  return { owner, device };
}

/** Routes for Bot management, single continuous conversation, SOUL.md/MEMORY.md, and NDJSON streaming. */
export const BOT_ROUTES: Readonly<Record<string, ApiRoute>> = {
  [BOT_API_PATHS.list]: botRoute((_req, res, options) => handleList(res, options)),
  [BOT_API_PATHS.create]: botRoute((_req, res, options, body) => handleCreate(res, options, body)),
  [BOT_API_PATHS.get]: botRoute((_req, res, options, body) => handleGet(res, options, body)),
  [BOT_API_PATHS.message]: botRoute((_req, res, options, body) =>
    handleMessage(res, options, body),
  ),
  [BOT_API_PATHS.stream]: botRoute(async (req, res, options, body, access) => {
    const parsed = botStreamRequestSchema.safeParse(body ?? {});
    if (!parsed.success) return reject(res, 400, "invalid_request");
    return writeResponse(res, streamBotEvents(req, options.bots, parsed.data.botId, access));
  }),
  [BOT_API_PATHS.markRead]: botRoute((_req, res, options, body) =>
    handleMarkRead(res, options, body),
  ),
  [BOT_API_PATHS.update]: botRoute((_req, res, options, body) => handleUpdate(res, options, body)),
  [BOT_API_PATHS.getDocument]: botRoute((_req, res, options, body) =>
    handleGetDocument(res, options, body),
  ),
  [BOT_API_PATHS.saveDocument]: botRoute((_req, res, options, body) =>
    handleSaveDocument(res, options, body),
  ),
  [BOT_API_PATHS.delete]: botRoute((_req, res, options, body) => handleDelete(res, options, body)),
};
