// `apps/bot` 的所有者状态端点（SIGLA-1664）：停用 / 恢复 / 删除全部 Bot 数据。
// 恢复时开着的 Routine（跨 bot 合计）超上限 → 409 `{ error: "ACTIVE_ROUTINE_LIMIT", mustDisable }`，单列成一种失败带上需关闭数。
import { HTTPError } from "ky";

import type { ContractClient } from "@sigla/contract-kit/client";
import { isRecord } from "@sigla/shared-kernel/server";

import {
  deleteOwnerDataEndpoint,
  resumeOwnerEndpoint,
  stopOwnerEndpoint,
} from "../../contract/accountEndpoints";
import { ownerSummaryOf, type BotOwnerSummary } from "./botAccessApi";
import { botContractClient } from "./botContract";

export type BotOwnerFailure =
  | "session_invalid"
  /** 全局暂停：调用方重拉 `/me` 让 Bot tab 换态。 */
  | "access_denied"
  | "active_routine_limit"
  | "unknown";

export class BotOwnerError extends Error {
  readonly failure: BotOwnerFailure;
  /** `active_routine_limit` 时：要先关掉几条开着的 Routine 才能恢复。 */
  readonly mustDisable: number;

  constructor(failure: BotOwnerFailure, mustDisable = 0) {
    super(`Bot owner request failed: ${failure}`);
    this.name = "BotOwnerError";
    this.failure = failure;
    this.mustDisable = mustDisable;
  }
}

async function failureOf(error: unknown): Promise<BotOwnerError> {
  if (!(error instanceof HTTPError)) return new BotOwnerError("unknown");
  const { status } = error.response;
  if (status === 401) return new BotOwnerError("session_invalid");
  if (status === 503) return new BotOwnerError("access_denied");
  if (status === 409) {
    const body: unknown = await error.response.json().catch(() => null);
    const mustDisable = isRecord(body) ? body["mustDisable"] : undefined;
    if (typeof mustDisable === "number" && Number.isSafeInteger(mustDisable) && mustDisable > 0)
      return new BotOwnerError("active_routine_limit", mustDisable);
  }
  return new BotOwnerError("unknown");
}

const ENDPOINTS = { stopOwnerEndpoint, resumeOwnerEndpoint, deleteOwnerDataEndpoint } as const;

async function call<T>(
  origin: string,
  accessToken: string,
  run: (client: ContractClient<typeof ENDPOINTS>) => Promise<T>,
): Promise<T> {
  try {
    return await run(botContractClient(origin, accessToken, ENDPOINTS));
  } catch (error) {
    throw await failureOf(error);
  }
}

export async function stopBotOwner(origin: string, accessToken: string): Promise<BotOwnerSummary> {
  const { owner } = await call(origin, accessToken, (client) => client.stopOwnerEndpoint());
  return ownerSummaryOf(owner);
}

export async function resumeBotOwner(
  origin: string,
  accessToken: string,
): Promise<BotOwnerSummary> {
  const { owner } = await call(origin, accessToken, (client) => client.resumeOwnerEndpoint());
  return ownerSummaryOf(owner);
}

/** 立即硬删全部 Bot 数据（服务端回 204）。 */
export async function deleteBotData(origin: string, accessToken: string): Promise<void> {
  await call(origin, accessToken, (client) => client.deleteOwnerDataEndpoint());
}
