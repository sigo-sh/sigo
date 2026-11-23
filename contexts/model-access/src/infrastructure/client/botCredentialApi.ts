// `apps/bot` 的模型凭证与模型槽端点（BYOK，SIGLA-1655 / SIGLA-1986）：`/credentials`（按 id 增删改 + verify）+ `/model-slots`。
// 只写不读：凭证响应永远只有 id / provider / 末 4 位 / 状态 / 时间 / 余额，key 一次性交给服务端验活后不再出现。
// 失败体 `{ error }` 归成封闭的 `BotCredentialFailure`，界面按它出文案；401 单列（会话失效，调用方清 token）。线上形状由
// `@sigla/bot/contract` 派生（SIG-228）。
import { HTTPError } from "ky";

import type { ModelErrorCode, PresetProvider } from "@sigla/agent-tooling";
import type { DeepReadonly, EndpointInput, EndpointResult } from "@sigla/contract-kit";
import type { ContractClient } from "@sigla/contract-kit/client";

import {
  addCredentialEndpoint,
  addCustomEndpointEndpoint,
  credentialsEndpoint,
  customEndpointsEndpoint,
  discoverEndpointModelsEndpoint,
  modelSlotsEndpoint,
  removeCredentialEndpoint,
  rotateCredentialEndpoint,
  setModelSlotsEndpoint,
  verifyCredentialEndpoint,
} from "../../contract/modelAccessEndpoints";
import type { ModelSlotChoice, ModelSlots } from "../../domain/entities/modelCredential";
import { botContractClient } from "./botContract";

/** 凭证的可回读面（只写不读：没有 key 本身）；自定义端点才有 `endpoint`，识别不出区域为 null。 */
export type BotCredential = EndpointResult<typeof credentialsEndpoint>["credentials"][number];
/** 自定义端点凭证的端点部分（SIGLA-1996）：名称、Base URL、选中的模型 id。 */
export type BotCredentialEndpoint = NonNullable<BotCredential["endpoint"]>;

/**
 * 写失败的原因：服务端归一码 + 白名单外 / 这家已连过 / 凭证被槽引用 / 没有凭证 / 会话失效 / 网络或形状不对。`context_overflow` 只出在
 * Run 的模型调用上（验活是最小请求），凭证写不会回它；真回了按 `unknown` 解（不在 `FAILURES` 里）。
 */
export type BotCredentialFailure =
  | Exclude<ModelErrorCode, "context_overflow">
  | "model_not_allowed"
  | "credential_exists"
  | "credential_in_use"
  | "endpoint_url_invalid"
  | "custom_endpoints_disabled"
  | "no_credential"
  | "session_invalid"
  /** 服务端回了 HTTP 错误但错误码不认识（常见于后端版本落后于前端）；与网络不通的 `unknown` 分开，别让用户去查网络。 */
  | "server_error"
  | "unknown";

export class BotCredentialError extends Error {
  readonly failure: BotCredentialFailure;

  constructor(failure: BotCredentialFailure) {
    super(`Bot credential request failed: ${failure}`);
    this.name = "BotCredentialError";
    this.failure = failure;
  }
}

export type AddCredentialRequest = EndpointInput<typeof addCredentialEndpoint> & {
  readonly provider: PresetProvider;
};
/** `POST /custom-endpoints`：名称可选（缺省域名）。 */
export type AddCustomEndpointRequest = DeepReadonly<
  EndpointInput<typeof addCustomEndpointEndpoint>
>;
export type DiscoverModelsRequest = EndpointInput<typeof discoverEndpointModelsEndpoint>;

export type RotateCredentialRequest = Omit<EndpointInput<typeof rotateCredentialEndpoint>, "id"> & {
  readonly credentialId: string;
};

export interface RemoveCredentialRequest {
  readonly credentialId: string;
  /** 这份凭证被槽引用时必填，填进所有引用它的槽。 */
  readonly replacement?: ModelSlotChoice;
}

const FAILURES: ReadonlySet<string> = new Set<BotCredentialFailure>([
  "invalid_key",
  "out_of_credit",
  "rate_limited",
  "plan_limit_reached",
  "model_unavailable",
  "upstream_error",
  "coding_plan_key",
  "ip_restricted",
  "tool_unsupported",
  "endpoint_blocked",
  "endpoint_redirected",
  "endpoint_url_invalid",
  "custom_endpoints_disabled",
  "model_not_allowed",
  "credential_exists",
  "credential_in_use",
  "no_credential",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function failureOf(error: unknown): Promise<BotCredentialFailure> {
  if (!(error instanceof HTTPError)) return "unknown";
  if (error.response.status === 401) return "session_invalid";
  try {
    const body: unknown = await error.response.json();
    const code = isRecord(body) && typeof body["error"] === "string" ? body["error"] : "";
    const failure = code.toLowerCase();
    return FAILURES.has(failure) ? (failure as BotCredentialFailure) : "server_error";
  } catch {
    return "server_error";
  }
}

// 验活要等 provider 回一次（两槽不同则两次），单次上限 30 s，分区服务商还可能先吃一次国际区的 401；要长于服务端最坏耗时，否则
// 服务端已保存、界面却报超时。读只是查库 + 现查余额。
const WRITE_TIMEOUT_MS = 75_000;
const READ_TIMEOUT_MS = 15_000;

const ENDPOINTS = {
  credentialsEndpoint,
  addCredentialEndpoint,
  rotateCredentialEndpoint,
  removeCredentialEndpoint,
  verifyCredentialEndpoint,
  customEndpointsEndpoint,
  addCustomEndpointEndpoint,
  discoverEndpointModelsEndpoint,
  modelSlotsEndpoint,
  setModelSlotsEndpoint,
} as const;

type Client = ContractClient<typeof ENDPOINTS>;

async function request<T>(
  origin: string,
  accessToken: string,
  timeout: number,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  try {
    return await run(botContractClient(origin, accessToken, ENDPOINTS, timeout));
  } catch (error) {
    throw new BotCredentialError(await failureOf(error));
  }
}

export function createBotCredentialApi(origin: string, accessToken: string) {
  const read = <T>(run: (client: Client) => Promise<T>) =>
    request(origin, accessToken, READ_TIMEOUT_MS, run);
  const write = <T>(run: (client: Client) => Promise<T>) =>
    request(origin, accessToken, WRITE_TIMEOUT_MS, run);
  return {
    /** 空 = 还没接模型。 */
    list: async (): Promise<BotCredential[]> =>
      (await read((client) => client.credentialsEndpoint())).credentials,
    add: async (input: AddCredentialRequest): Promise<BotCredential> =>
      (await write((client) => client.addCredentialEndpoint(input))).credential,
    addCustomEndpoint: async (input: AddCustomEndpointRequest): Promise<BotCredential> =>
      (await write((client) => client.addCustomEndpointEndpoint(input))).credential,
    customEndpointsEnabled: async () =>
      (await read((client) => client.customEndpointsEndpoint())).enabled,
    /** 探测端点的模型列表；端点没有 `/models` 时为空数组（表单转手填）。 */
    discoverModels: async (input: DiscoverModelsRequest) =>
      (await write((client) => client.discoverEndpointModelsEndpoint(input))).models,
    rotate: async ({ credentialId, ...body }: RotateCredentialRequest): Promise<BotCredential> =>
      (await write((client) => client.rotateCredentialEndpoint({ id: credentialId, ...body })))
        .credential,
    verify: async (credentialId: string): Promise<BotCredential> =>
      (await write((client) => client.verifyCredentialEndpoint({ id: credentialId }))).credential,
    remove: async ({ credentialId, replacement }: RemoveCredentialRequest) => {
      await write((client) =>
        client.removeCredentialEndpoint({
          id: credentialId,
          ...(replacement === undefined
            ? {}
            : {
                replacementCredentialId: replacement.credentialId,
                replacementModelId: replacement.modelId,
              }),
        }),
      );
    },
    /** null = 还没接模型。 */
    slots: async (): Promise<ModelSlots | null> =>
      (await read((client) => client.modelSlotsEndpoint())).slots,
    setSlots: async (slots: ModelSlots): Promise<ModelSlots> =>
      (await write((client) => client.setModelSlotsEndpoint(slots))).slots,
  };
}
