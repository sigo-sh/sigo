// `apps/bot` 的 `GET /quota`（SIGLA-1663）：今日（UTC）检索 / 推送配额余量，数据来自所有者 DO 的 `quota_counters`。
// Bot 设置页与用量页（SIGLA-1665）的两行余量；按日 × bot 的 token 花费走 `GET /usage`（`botUsageApi`）。线上形状由
// `@sigla/bot/contract` 的 `quotaEndpoint` 派生（SIG-228）。
import { HTTPError } from "ky";

import type { EndpointResult } from "@sigla/contract-kit";

import { quotaEndpoint } from "../../contract/accountEndpoints";
import { botContractClient } from "./botContract";

export type BotQuota = EndpointResult<typeof quotaEndpoint>;
export type QuotaUsage = BotQuota["search"];

export class BotQuotaError extends Error {
  readonly failure: "session_invalid" | "unknown";

  constructor(failure: "session_invalid" | "unknown") {
    super(`Bot quota request failed: ${failure}`);
    this.name = "BotQuotaError";
    this.failure = failure;
  }
}

export async function fetchBotQuota(origin: string, accessToken: string): Promise<BotQuota> {
  try {
    return await botContractClient(origin, accessToken, { quotaEndpoint }).quotaEndpoint();
  } catch (error) {
    throw new BotQuotaError(
      error instanceof HTTPError && error.response.status === 401 ? "session_invalid" : "unknown",
    );
  }
}
