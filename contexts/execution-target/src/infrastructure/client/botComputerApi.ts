// `apps/bot` 的云电脑设置端点（SIGLA-2206，规格 §9.5）：`GET /computer` 读状态与最近一次重置，`POST /computer/reset` 重置。
// 所有者级：一台电脑归所有者、名下 bot 共用。重置是破坏性动作，二次确认在客户端。
import { HTTPError } from "ky";

import { computerEndpoint, resetComputerEndpoint } from "../../contract/computerEndpoints";
import type { ComputerSettingsView } from "../../domain/value-objects/computer/computerSettingsProtocol";
import { botContractClient } from "./botContract";

export type BotComputerFailure =
  | "session_invalid"
  /** 全局暂停：调用方重拉 `/me` 让 Bot tab 换态。 */
  | "access_denied"
  /** 产物 / 上传的路径里 bot 已不在（被删等）。 */
  | "bot_not_found"
  /** 云电脑产物已不在（bot 被删等）。 */
  | "artifact_not_found"
  /** 上传超过单文件上限（25 MB，与产物同值）。 */
  | "upload_too_large"
  /** 云电脑当前不可用（熔断 / 没配置 / 权益不覆盖）。 */
  | "computer_unavailable"
  | "unknown";

export class BotComputerError extends Error {
  readonly failure: BotComputerFailure;

  constructor(failure: BotComputerFailure) {
    super(`Bot computer request failed: ${failure}`);
    this.name = "BotComputerError";
    this.failure = failure;
  }
}

function failureOf(error: unknown): BotComputerError {
  if (!(error instanceof HTTPError)) return new BotComputerError("unknown");
  const { status } = error.response;
  if (status === 401) return new BotComputerError("session_invalid");
  if (status === 503) return new BotComputerError("access_denied");
  return new BotComputerError("unknown");
}

const ENDPOINTS = { computerEndpoint, resetComputerEndpoint } as const;

export async function fetchComputerSettings(
  origin: string,
  accessToken: string,
): Promise<ComputerSettingsView> {
  try {
    return await botContractClient(origin, accessToken, ENDPOINTS).computerEndpoint();
  } catch (error) {
    throw failureOf(error);
  }
}

/** 重置云电脑（服务端回 204）：销毁实例、删 snapshot 与 R2 工作区备份，产物保留。 */
export async function resetComputer(origin: string, accessToken: string): Promise<void> {
  try {
    await botContractClient(origin, accessToken, ENDPOINTS).resetComputerEndpoint();
  } catch (error) {
    throw failureOf(error);
  }
}
