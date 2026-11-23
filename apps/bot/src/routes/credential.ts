import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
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
} from "@sigla/model-access/contract";
import {
  AddCredentialInputSchema,
  AddCustomEndpointInputSchema,
  DiscoverModelsInputSchema,
  RemoveCredentialInputSchema,
  RotateCredentialInputSchema,
  SetModelSlotsInputSchema,
  type CredentialFailure,
  type CredentialWriteResult,
  type ModelSlotsWriteResult,
} from "@sigla/model-access/server";

import type { BotEnv } from "../app";
import { domainInput, HttpError } from "../http";
import { open, ownerStub } from "./session";

/**
 * 模型凭证与模型槽（BYOK，SIGLA-1655 / SIGLA-1986）。只写不读：凭证响应只有 id / provider / 区域 / 末 4 位 / 状态 / 时间 / 余额。
 *
 * 失败体恒 `{ error }`：白名单外模型 `MODEL_NOT_ALLOWED`、key 或模型被 provider 拒（`INVALID_KEY` /
 * `OUT_OF_CREDIT` / `MODEL_UNAVAILABLE` / `CODING_PLAN_KEY` / `IP_RESTRICTED`）回 422；这家已连过 `CREDENTIAL_EXISTS`、删正被槽引用的凭证 `CREDENTIAL_IN_USE` 回 409；
 * provider 限流 / 不可用（`RATE_LIMITED` / `UPSTREAM_ERROR`）回 503——都不是客户端请求本身坏了。
 *
 * 自定义端点（SIGLA-1996）：地址不能用 `ENDPOINT_URL_INVALID`、模型没调 tool `TOOL_UNSUPPORTED`、平台拒连 `ENDPOINT_BLOCKED`、端点回 3xx
 * `ENDPOINT_REDIRECTED` 回 422；开放开关没开 `CUSTOM_ENDPOINTS_DISABLED` 回 403。
 */
const FAILURE_STATUS: Readonly<Record<CredentialFailure, 403 | 409 | 422 | 503>> = {
  credential_exists: 409,
  credential_in_use: 409,
  model_not_allowed: 422,
  invalid_key: 422,
  out_of_credit: 422,
  model_unavailable: 422,
  coding_plan_key: 422,
  ip_restricted: 422,
  tool_unsupported: 422,
  endpoint_blocked: 422,
  endpoint_redirected: 422,
  endpoint_url_invalid: 422,
  // 验活是最小请求，正常撞不上上下文窗口；真撞上（窗口极小的自定义端点）这模型就用不了（客户端按 unknown 解，SIGLA-2006）
  context_overflow: 422,
  custom_endpoints_disabled: 403,
  rate_limited: 503,
  plan_limit_reached: 503,
  upstream_error: 503,
};

function failure(error: CredentialFailure): never {
  throw new HttpError(FAILURE_STATUS[error], error.toUpperCase());
}

function credentialOf(result: CredentialWriteResult | null) {
  if (result === null) throw new HTTPException(404, { message: "NO_CREDENTIAL" });
  if (!result.ok) return failure(result.error);
  return { credential: result.credential };
}

function slotsOf(result: ModelSlotsWriteResult | null) {
  if (result === null) throw new HTTPException(404, { message: "NO_CREDENTIAL" });
  if (!result.ok) return failure(result.error);
  return { slots: result.slots };
}

export const credentialRoutes = new Hono<BotEnv>();

/** `{ credentials: CredentialView[] }`。 */
mountEndpoint(
  credentialRoutes,
  credentialsEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return { credentials: await stub.modelAccess().listCredentials(owner) };
  },
  open,
);

/** 201：验活通过才保存；第一份切到 `byok` 并填两个槽。 */
mountEndpoint(
  credentialRoutes,
  addCredentialEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    return credentialOf(
      await stub.modelAccess().addCredential(owner, domainInput(AddCredentialInputSchema, input)),
    );
  },
  open,
);

/** 验活通过才换 key；带替代模型时用它验活，通过后引用这份凭证的槽一并换过去。 */
mountEndpoint(
  credentialRoutes,
  rotateCredentialEndpoint,
  async ({ id, ...input }, c) => {
    const { owner, stub } = ownerStub(c);
    return credentialOf(
      await stub
        .modelAccess()
        .rotateCredential(owner, id, domainInput(RotateCredentialInputSchema, input)),
    );
  },
  open,
);

/**
 * 204，删行即销毁它的 DEK；删最后一份回 `hosted`；被槽引用的必须带替代（查询串 `replacementCredentialId` +
 * `replacementModelId`），验活通过才一并换槽和删除，不带回 409。
 */
mountEndpoint(
  credentialRoutes,
  removeCredentialEndpoint,
  async ({ id, replacementCredentialId, replacementModelId }, c) => {
    const { owner, stub } = ownerStub(c);
    const input =
      replacementCredentialId === undefined && replacementModelId === undefined
        ? {}
        : { replacement: { credentialId: replacementCredentialId, modelId: replacementModelId } };
    const removed = await stub
      .modelAccess()
      .removeCredential(owner, id, domainInput(RemoveCredentialInputSchema, input));
    if (removed === null) throw new HTTPException(404, { message: "NO_CREDENTIAL" });
    if (!removed.ok) return failure(removed.error);
    return undefined;
  },
  open,
);

/** 用户修好 key（充值 / 解除上限）后重新检查，通过即把状态拉回 `ok`。 */
mountEndpoint(
  credentialRoutes,
  verifyCredentialEndpoint,
  async ({ id }, c) => {
    const { owner, stub } = ownerStub(c);
    return credentialOf(await stub.modelAccess().verifyCredential(owner, id));
  },
  open,
);

/**
 * 自定义端点（SIGLA-1996，ADR-0241 §4）。`GET` → `{ enabled }`（开放开关，客户端据此显示入口）；`POST` → 201：每个模型都过带
 * tool 的验活才保存。之后的换 key / 重新检查 / 删除 / 改槽与预设服务商同走 `/credentials/:id` 和 `/model-slots`。
 */
mountEndpoint(
  credentialRoutes,
  customEndpointsEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return { enabled: await stub.modelAccess().customEndpointsEnabled(owner) };
  },
  open,
);

mountEndpoint(
  credentialRoutes,
  addCustomEndpointEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    return credentialOf(
      await stub
        .modelAccess()
        .addCustomEndpoint(owner, domainInput(AddCustomEndpointInputSchema, input)),
    );
  },
  open,
);

/** 探测 `/models`，没有或失败为空数组（表单转手填）。 */
mountEndpoint(
  credentialRoutes,
  discoverEndpointModelsEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    const result = await stub
      .modelAccess()
      .discoverEndpointModels(owner, domainInput(DiscoverModelsInputSchema, input));
    if (!result.ok) return failure(result.error);
    return { models: result.models };
  },
  open,
);

/** `{ slots: ModelSlots | null }`（null = 还没接模型）。 */
mountEndpoint(
  credentialRoutes,
  modelSlotsEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerStub(c);
    return { slots: await stub.modelAccess().modelSlots(owner) };
  },
  open,
);

/** 两个槽各 `{ credentialId, modelId }`（可跨凭证）：逐个验活，全过才写，失败时原选择不变。 */
mountEndpoint(
  credentialRoutes,
  setModelSlotsEndpoint,
  async (input, c) => {
    const { owner, stub } = ownerStub(c);
    return slotsOf(
      await stub.modelAccess().setModelSlots(owner, domainInput(SetModelSlotsInputSchema, input)),
    );
  },
  open,
);
