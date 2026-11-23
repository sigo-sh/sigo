// 所有者自加 MCP 的端点（SIGLA-2405，ADR-0293 / ADR-0295 §6）：添加（探测 → 保存即冻结）、复核页、改叠加层、刷新出 diff 与重新冻结、
// 降档选保留。线上形状由本 context 的 `/contract` 派生（SIG-228）。失败体 `{ error, max? }`，码同 `CustomMcpFailure`（小写）；401 仍归
// `session_invalid`（会话失效，调用方清 token）。
import { HTTPError } from "ky";

import type { ContractClient } from "@sigla/contract-kit/client";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import {
  customMcpAuthorizeEndpoint,
  customMcpServerEndpoint,
  customMcpServersEndpoint,
  keepCustomMcpEndpoint,
  probeCustomMcpEndpoint,
  refreezeCustomMcpEndpoint,
  refreshCustomMcpEndpoint,
  saveCustomMcpEndpoint,
  updateCustomMcpEndpoint,
} from "../../contract/connectionEndpoints";
import type { AuthorizeConnectionView } from "../../domain/connections/connectionDraft";
import {
  CUSTOM_MCP_FAILURES,
  type CustomMcpAuthorizeRequest,
  type CustomMcpFailure,
  type CustomMcpOverlayRequest,
  type CustomMcpProbeRequest,
  type CustomMcpProbeView,
  type CustomMcpRefreezeRequest,
  type CustomMcpRefreshView,
  type CustomMcpSaveRequest,
  type CustomMcpServersView,
  type CustomMcpServerView,
} from "../../domain/connectors/custom-mcp/customMcpProtocol";
import { botContractClient } from "./botContract";
import { ConnectorsApiError } from "./connectorsApi";

/** 自加 MCP 端点的失败：`customFailure` 是服务端给的码，`max` 只随 `plan_limit`（null = 不限）。 */
export class CustomMcpApiError extends ConnectorsApiError {
  readonly customFailure: CustomMcpFailure | null;
  readonly max: number | null;

  constructor(
    failure: ConstructorParameters<typeof ConnectorsApiError>[0],
    customFailure: CustomMcpFailure | null,
    max: number | null,
  ) {
    super(failure);
    this.name = "CustomMcpApiError";
    this.customFailure = customFailure;
    this.max = max;
  }
}

/** 探测要连对方 server：比普通端点给更长的超时（服务端单次出网上限 30 s，含 initialize + tools/list）。 */
const TIMEOUT_MS = 45_000;

async function failureOf(error: unknown): Promise<CustomMcpApiError> {
  if (!(error instanceof HTTPError)) return new CustomMcpApiError("unknown", null, null);
  if (error.response.status === 401) return new CustomMcpApiError("session_invalid", null, null);
  if (error.response.status === 503) return new CustomMcpApiError("paused", null, null);
  const body: unknown = await error.response.json().catch(() => null);
  const code = isRecord(body) ? body["error"] : null;
  const max = isRecord(body) && typeof body["max"] === "number" ? body["max"] : null;
  if (isOneOf(CUSTOM_MCP_FAILURES, code)) return new CustomMcpApiError("unknown", code, max);
  return new CustomMcpApiError(
    code === "VALIDATION_ERROR" ? "validation_error" : "unknown",
    null,
    null,
  );
}

const ENDPOINTS = {
  customMcpServersEndpoint,
  customMcpAuthorizeEndpoint,
  probeCustomMcpEndpoint,
  saveCustomMcpEndpoint,
  customMcpServerEndpoint,
  updateCustomMcpEndpoint,
  refreshCustomMcpEndpoint,
  refreezeCustomMcpEndpoint,
  keepCustomMcpEndpoint,
} as const;

async function call<T>(
  origin: string,
  accessToken: string,
  run: (client: ContractClient<typeof ENDPOINTS>) => Promise<T>,
): Promise<T> {
  try {
    return await run(botContractClient(origin, accessToken, ENDPOINTS, TIMEOUT_MS));
  } catch (error) {
    throw await failureOf(error);
  }
}

/** 自加 MCP 的端点方法（`useCustomMcp` 经所有者会话调）。 */
export function customMcpApi(origin: string, accessToken: string) {
  const send = <T>(run: (client: ContractClient<typeof ENDPOINTS>) => Promise<T>) =>
    call(origin, accessToken, run);
  return {
    customMcpServers: (): Promise<CustomMcpServersView> =>
      send((client) => client.customMcpServersEndpoint()),
    /** 新加 OAuth server：发现授权服务器、建授权草稿（SIGLA-2406）。之后的交接同官方目录 connector。 */
    authorizeCustomMcp: (request: CustomMcpAuthorizeRequest): Promise<AuthorizeConnectionView> =>
      send((client) => client.customMcpAuthorizeEndpoint(request)),
    probeCustomMcp: (request: CustomMcpProbeRequest): Promise<CustomMcpProbeView> =>
      send((client) => client.probeCustomMcpEndpoint(request)),
    saveCustomMcp: async (request: CustomMcpSaveRequest): Promise<string> =>
      (await send((client) => client.saveCustomMcpEndpoint(request))).connectionId,
    customMcpServer: (connectionId: string): Promise<CustomMcpServerView> =>
      send((client) => client.customMcpServerEndpoint({ connectionId })),
    updateCustomMcp: (
      connectionId: string,
      request: CustomMcpOverlayRequest,
    ): Promise<CustomMcpServerView> =>
      send((client) => client.updateCustomMcpEndpoint({ connectionId, ...request })),
    refreshCustomMcp: (connectionId: string): Promise<CustomMcpRefreshView> =>
      send((client) => client.refreshCustomMcpEndpoint({ connectionId })),
    refreezeCustomMcp: (
      connectionId: string,
      request: CustomMcpRefreezeRequest,
    ): Promise<CustomMcpServerView> =>
      send((client) => client.refreezeCustomMcpEndpoint({ connectionId, ...request })),
    keepCustomMcp: async (connectionIds: readonly string[]) => {
      await send((client) => client.keepCustomMcpEndpoint({ connectionIds }));
    },
  };
}

/** 失败里服务端给的自加 MCP 码与档位上限（`plan_limit` 时）；别的失败为 null。 */
export function customMcpFailureOf(
  error: unknown,
): { readonly failure: CustomMcpFailure; readonly max: number | null } | null {
  return error instanceof CustomMcpApiError && error.customFailure !== null
    ? { failure: error.customFailure, max: error.max }
    : null;
}
