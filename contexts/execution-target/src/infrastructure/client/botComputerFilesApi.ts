// `apps/bot` 的云电脑文件端点（SIGLA-2203 / 2204，ADR-0257 §8）：产物下载 `GET /bots/:botId/artifacts/:artifactId`、
// 文件上传 `POST /bots/:botId/uploads`。同样是 Bearer + 会话，失败体是 `{ error: CODE }`；token 永不进 URL。
import ky, { HTTPError } from "ky";

import { BotComputerError, type BotComputerFailure } from "./botComputerApi";
import type { ExecutionTargetRuntime, OwnerSessionRef } from "./executionTargetRuntime";
import { withOwnerSession } from "./ownerSession";

/** `POST /bots/:botId/uploads` 的回执：路径即用户消息里那行「Uploaded to …」；`staged` = 等下次唤醒落盘。 */
export interface ComputerUploadReceipt {
  readonly path: string;
  readonly staged: boolean;
}

/**
 * 上传的入参（SIGLA-2211）：文件名与原始字节分开——web 的 `File` 自带 `name`，RN 侧从系统文件选择器拿到的是
 * 缓存文件 URI（`fetch(uri).blob()` 得字节，名字另带）。两壳共用这一份，壳只负责凑出这两个字段。
 */
export interface ComputerUploadFile {
  readonly name: string;
  readonly body: Blob;
}

const TRANSFER_TIMEOUT_MS = 60_000;

const CODE_FAILURES: Readonly<Record<string, BotComputerFailure>> = {
  PAUSED: "access_denied",
  BOT_NOT_FOUND: "bot_not_found",
  ARTIFACT_NOT_FOUND: "artifact_not_found",
  UPLOAD_TOO_LARGE: "upload_too_large",
  COMPUTER_UNAVAILABLE: "computer_unavailable",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function failureOf(error: unknown): Promise<BotComputerError> {
  if (!(error instanceof HTTPError)) return new BotComputerError("unknown");
  if (error.response.status === 401) return new BotComputerError("session_invalid");
  try {
    const body: unknown = await error.response.json();
    const code = isRecord(body) && typeof body["error"] === "string" ? body["error"] : "";
    return new BotComputerError(CODE_FAILURES[code] ?? "unknown");
  } catch (parseError) {
    console.warn("[Bot computer files] Error body wasn’t JSON", error.response.status, parseError);
    return new BotComputerError("unknown");
  }
}

const botPath = (botId: string) => `/bots/${encodeURIComponent(botId)}`;

/** 二进制下载（产物）：字节不进 JSON 解码，直接回 Blob。 */
export async function fetchComputerArtifact(
  origin: string,
  accessToken: string,
  botId: string,
  artifactId: string,
): Promise<Blob> {
  try {
    const response = await ky(
      `${origin}${botPath(botId)}/artifacts/${encodeURIComponent(artifactId)}`,
      {
        method: "get",
        headers: { authorization: `Bearer ${accessToken}` },
        timeout: TRANSFER_TIMEOUT_MS,
        retry: 0,
      },
    );
    return await response.blob();
  } catch (error) {
    throw await failureOf(error);
  }
}

export function decodeUploadReceipt(body: unknown): ComputerUploadReceipt {
  if (isRecord(body) && typeof body["path"] === "string" && body["path"] !== "") {
    return { path: body["path"], staged: body["staged"] === true };
  }
  throw new BotComputerError("unknown");
}

/** 原始字节上传：body 直接是 `Blob`，文件名走 query（服务端按它定 `/workspace/uploads/` 下的名字）。 */
export async function uploadComputerFile(
  origin: string,
  accessToken: string,
  botId: string,
  upload: ComputerUploadFile,
): Promise<ComputerUploadReceipt> {
  try {
    const response = await ky(
      `${origin}${botPath(botId)}/uploads?name=${encodeURIComponent(upload.name)}`,
      {
        method: "post",
        headers: { authorization: `Bearer ${accessToken}` },
        body: upload.body,
        timeout: TRANSFER_TIMEOUT_MS,
        retry: 0,
      },
    );
    return decodeUploadReceipt(await response.json());
  } catch (error) {
    if (error instanceof BotComputerError) throw error;
    throw await failureOf(error);
  }
}

/** 带所有者会话调一次文件端点：三种「没法发请求」的失败都落成 {@link BotComputerError}。 */
export function withComputerFiles<T>(
  runtime: ExecutionTargetRuntime,
  session: OwnerSessionRef | null | undefined,
  run: (origin: string, accessToken: string) => Promise<T>,
): Promise<T> {
  return withOwnerSession(runtime, session, {
    run,
    error: (kind) =>
      new BotComputerError(kind === "session_invalid" ? "session_invalid" : "unknown"),
    isSessionInvalid: (error) =>
      error instanceof BotComputerError && error.failure === "session_invalid",
  });
}
