// `apps/bot` 的 `GET /model-access`（SIGLA-1945，ADR-0239 §3）：模型接入方式 + 平台额度的已用比例 / 是否耗尽 / 重置时刻 /
// 起步额度到期（SIGLA-1947）+ 近 7 日每日额度已用比例 + Routine 当日上限停到何时（SIGLA-1949）+ 托管熔断（SIGLA-1951）；`PUT /model-access` 显式切换方式（SIGLA-1948）。
// 不含美元数与模型；比例是服务端 domain calculator 算好的十进制串，壳只格式化。线上形状由 `@sigla/bot/contract` 派生（SIG-228）。
import { HTTPError } from "ky";

import type { ModelAccessMode } from "@sigla/agent-tooling";
import type { ContractClient } from "@sigla/contract-kit/client";

import { modelAccessEndpoint, setModelAccessEndpoint } from "../../contract/accountEndpoints";
import type { ModelAccessView } from "../../domain/value-objects/chatProtocol";
import { botContractClient } from "./botContract";

/** `no_credential` = 没有凭证却要切 `byok`（409）。 */
export type BotModelAccessFailure = "session_invalid" | "no_credential" | "unknown";

export class BotModelAccessError extends Error {
  readonly failure: BotModelAccessFailure;

  constructor(failure: BotModelAccessFailure) {
    super(`Bot model access request failed: ${failure}`);
    this.name = "BotModelAccessError";
    this.failure = failure;
  }
}

const ENDPOINTS = { modelAccessEndpoint, setModelAccessEndpoint } as const;

export function fetchBotModelAccess(origin: string, accessToken: string): Promise<ModelAccessView> {
  return request(origin, accessToken, (client) => client.modelAccessEndpoint());
}

/** `PUT /model-access { mode }`：显式切换方式（凭证不动），回切换后的视图。 */
export function putBotModelAccess(
  origin: string,
  accessToken: string,
  mode: ModelAccessMode,
): Promise<ModelAccessView> {
  return request(origin, accessToken, (client) => client.setModelAccessEndpoint({ mode }));
}

async function request(
  origin: string,
  accessToken: string,
  run: (client: ContractClient<typeof ENDPOINTS>) => Promise<ModelAccessView>,
): Promise<ModelAccessView> {
  try {
    return await run(botContractClient(origin, accessToken, ENDPOINTS));
  } catch (error) {
    throw new BotModelAccessError(failureOf(error));
  }
}

function failureOf(error: unknown): BotModelAccessFailure {
  if (!(error instanceof HTTPError)) return "unknown";
  if (error.response.status === 401) return "session_invalid";
  return error.response.status === 409 ? "no_credential" : "unknown";
}
