// `apps/bot` 的 `GET /usage`（SIGLA-1665）：按 UTC 日 × bot 的 token 用量与约花费（服务端从 `runs` 现聚合、十进制求和）。
// 今日配额余量另走 `GET /quota`（`./botQuotaApi`）。花费是服务端给的估值，壳只格式化、标「约」。线上形状由
// `@sigla/bot/contract` 的 `usageEndpoint` 派生（SIG-228）。
import { HTTPError } from "ky";

import type { EndpointResult } from "@sigla/contract-kit";

import { usageEndpoint } from "../../contract/accountEndpoints";
import { botContractClient } from "./botContract";

/** 按日 × bot 的用量；`buckets` 新日在前。 */
export type BotUsage = EndpointResult<typeof usageEndpoint>;
export type UsageTotals = BotUsage["totals"];
export type UsageBucket = BotUsage["buckets"][number];

export class BotUsageError extends Error {
  readonly failure: "session_invalid" | "unknown";

  constructor(failure: "session_invalid" | "unknown") {
    super(`Bot usage request failed: ${failure}`);
    this.name = "BotUsageError";
    this.failure = failure;
  }
}

/** 缺省窗口 = 服务端的「含今天的近 7 个 UTC 日」。 */
export async function fetchBotUsage(origin: string, accessToken: string): Promise<BotUsage> {
  try {
    return await botContractClient(origin, accessToken, { usageEndpoint }).usageEndpoint();
  } catch (error) {
    throw new BotUsageError(
      error instanceof HTTPError && error.response.status === 401 ? "session_invalid" : "unknown",
    );
  }
}
