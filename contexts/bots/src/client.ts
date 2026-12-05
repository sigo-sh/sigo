import {
  BOT_API_PATHS,
  botStreamEventSchema,
  createBotResponseSchema,
  deleteBotResponseSchema,
  getBotDocumentResponseSchema,
  getBotResponseSchema,
  listBotsResponseSchema,
  markBotReadResponseSchema,
  saveBotDocumentResponseSchema,
  sendBotMessageResponseSchema,
  updateBotResponseSchema,
  type BotDocumentKind,
  type BotStreamEvent,
  type CreateBotRequest,
  type CreateBotResponse,
  type DeleteBotResponse,
  type GetBotDocumentResponse,
  type GetBotResponse,
  type ListBotsResponse,
  type MarkBotReadResponse,
  type SaveBotDocumentResponse,
  type SendBotMessageRequest,
  type SendBotMessageResponse,
  type UpdateBotRequest,
  type UpdateBotResponse,
} from "./contract.ts";

/** Maximum single NDJSON event line length accepted from `/api/bots/stream` (fail closed on overflow). */
export const MAX_BOT_STREAM_LINE_BYTES: number = 512 * 1024;

/** Minimal transport abstraction injected by Web, Desktop, or Mobile shells. */
export interface BotApiTransport {
  postJson(path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>;
  openStream(path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<Response>;
}

export async function listBots(
  transport: BotApiTransport,
  signal?: AbortSignal,
): Promise<ListBotsResponse> {
  const raw = await transport.postJson(BOT_API_PATHS.list, {}, signal);
  return listBotsResponseSchema.parse(raw);
}

export async function createBot(
  transport: BotApiTransport,
  request: CreateBotRequest,
  signal?: AbortSignal,
): Promise<CreateBotResponse> {
  const raw = await transport.postJson(
    BOT_API_PATHS.create,
    {
      name: request.name,
      preset: request.preset,
      avatar: request.avatar,
      ...(request.responsibility !== undefined && { responsibility: request.responsibility }),
      ...(request.runtime !== undefined && { runtime: request.runtime }),
      ...(request.agentDriver !== undefined && { agentDriver: request.agentDriver }),
      ...(request.imports !== undefined && { imports: request.imports }),
    },
    signal,
  );
  return createBotResponseSchema.parse(raw);
}

export async function getBot(
  transport: BotApiTransport,
  botId: string,
  signal?: AbortSignal,
): Promise<GetBotResponse> {
  const raw = await transport.postJson(BOT_API_PATHS.get, { botId }, signal);
  return getBotResponseSchema.parse(raw);
}

export async function sendBotMessage(
  transport: BotApiTransport,
  request: SendBotMessageRequest,
  signal?: AbortSignal,
): Promise<SendBotMessageResponse> {
  const raw = await transport.postJson(
    BOT_API_PATHS.message,
    {
      botId: request.botId,
      text: request.text,
      operationId: request.operationId,
    },
    signal,
  );
  return sendBotMessageResponseSchema.parse(raw);
}

export async function markBotRead(
  transport: BotApiTransport,
  botId: string,
  readSeq: number,
  signal?: AbortSignal,
): Promise<MarkBotReadResponse> {
  const raw = await transport.postJson(BOT_API_PATHS.markRead, { botId, readSeq }, signal);
  return markBotReadResponseSchema.parse(raw);
}

export async function updateBot(
  transport: BotApiTransport,
  request: UpdateBotRequest,
  signal?: AbortSignal,
): Promise<UpdateBotResponse> {
  const raw = await transport.postJson(
    BOT_API_PATHS.update,
    {
      botId: request.botId,
      action: request.action,
      ...(request.name !== undefined && { name: request.name }),
    },
    signal,
  );
  return updateBotResponseSchema.parse(raw);
}

export async function getBotDocument(
  transport: BotApiTransport,
  botId: string,
  kind: BotDocumentKind,
  signal?: AbortSignal,
): Promise<GetBotDocumentResponse> {
  const raw = await transport.postJson(BOT_API_PATHS.getDocument, { botId, kind }, signal);
  return getBotDocumentResponseSchema.parse(raw);
}

export async function saveBotDocument(
  transport: BotApiTransport,
  botId: string,
  kind: BotDocumentKind,
  content: string,
  signal?: AbortSignal,
): Promise<SaveBotDocumentResponse> {
  const raw = await transport.postJson(
    BOT_API_PATHS.saveDocument,
    { botId, kind, content },
    signal,
  );
  return saveBotDocumentResponseSchema.parse(raw);
}

export async function deleteBot(
  transport: BotApiTransport,
  botId: string,
  signal?: AbortSignal,
): Promise<DeleteBotResponse> {
  const raw = await transport.postJson(BOT_API_PATHS.delete, { botId }, signal);
  return deleteBotResponseSchema.parse(raw);
}

/**
 * Consume the NDJSON `/api/bots/stream` response line-by-line with strict Zod validation
 * and a hard per-line byte limit (fails closed on overflow or malformed JSON).
 */
export async function streamBots(
  transport: BotApiTransport,
  options: {
    readonly botId?: string | undefined;
    readonly signal?: AbortSignal | undefined;
    readonly onEvent: (event: BotStreamEvent) => void;
  },
): Promise<void> {
  const response = await transport.openStream(
    BOT_API_PATHS.stream,
    options.botId ? { botId: options.botId } : {},
    options.signal,
  );
  if (!response.ok || !response.body) {
    throw new Error(`Bot stream rejected with status ${response.status}.`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      if (buffer.length > MAX_BOT_STREAM_LINE_BYTES) {
        throw new Error("Bot stream event line exceeded maximum allowed size.");
      }
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex).trim();
        buffer = buffer.slice(newlineIndex + 1);
        if (line.length > 0) {
          const parsed = botStreamEventSchema.parse(JSON.parse(line));
          options.onEvent(parsed);
        }
        newlineIndex = buffer.indexOf("\n");
      }
    }
    const trailing = (buffer + decoder.decode()).trim();
    if (trailing.length > 0) {
      throw new Error("Bot stream terminated with an incomplete NDJSON frame.");
    }
  } finally {
    reader.releaseLock();
  }
}
