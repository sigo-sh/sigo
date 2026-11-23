import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { API_BASE } from "./base";
import { credentialViewSchema, modelSlotsSchema } from "./modelAccessViews";

/**
 * apps/bot 的所有者级端点（ADR-0319 §1，SIG-228），挂在 `/v1`：Bot tab 进入判定、配额 / 用量、停用 / 恢复 / 删除、模型接入方式、
 * 云电脑、交易策略与 kill switch、聊天 WS 票据。全部要所有者会话（Bearer，传输关注点）；全局暂停时除 `/me` 与删数据外回 503
 * `PAUSED`。入参只描述形状，业务规则由 domain schema / DO 判。错误体恒 `{ error }`（个别带额外字段，见各端点）。
 */

const T = "2026-11-20T00:00:00.000Z";

const CREDENTIAL_ID = "6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f";

// —— 模型凭证与模型槽 ——

const EXAMPLE_CREDENTIAL = {
  id: CREDENTIAL_ID,
  provider: "anthropic",
  endpoint: null,
  region: null,
  keyLast4: "a1b2",
  status: "ok",
  statusChangedAt: T,
  createdAt: T,
  updatedAt: T,
  balance: null,
} satisfies z.input<typeof credentialViewSchema>;

/**
 * 白名单外模型 `MODEL_NOT_ALLOWED`、key 或模型被 provider 拒（`INVALID_KEY` / `OUT_OF_CREDIT` / `MODEL_UNAVAILABLE` /
 * `CODING_PLAN_KEY` / `IP_RESTRICTED`）、自定义端点不能用（`ENDPOINT_URL_INVALID` / `TOOL_UNSUPPORTED` / `ENDPOINT_BLOCKED` /
 * `ENDPOINT_REDIRECTED` / `CONTEXT_OVERFLOW`）422；已连过 `CREDENTIAL_EXISTS`、删正被槽引用的 `CREDENTIAL_IN_USE` 409；开放开关没开
 * `CUSTOM_ENDPOINTS_DISABLED` 403；provider 限流 / 不可用（`RATE_LIMITED` / `PLAN_LIMIT_REACHED` / `UPSTREAM_ERROR`）503。
 */
const CREDENTIAL_ERRORS = [
  "NO_CREDENTIAL",
  "CREDENTIAL_EXISTS",
  "CREDENTIAL_IN_USE",
  "MODEL_NOT_ALLOWED",
  "INVALID_KEY",
  "OUT_OF_CREDIT",
  "MODEL_UNAVAILABLE",
  "CODING_PLAN_KEY",
  "IP_RESTRICTED",
  "TOOL_UNSUPPORTED",
  "ENDPOINT_BLOCKED",
  "ENDPOINT_REDIRECTED",
  "ENDPOINT_URL_INVALID",
  "CONTEXT_OVERFLOW",
  "CUSTOM_ENDPOINTS_DISABLED",
  "RATE_LIMITED",
  "PLAN_LIMIT_REACHED",
  "UPSTREAM_ERROR",
] as const;

const credentialBody = z.object({ credential: credentialViewSchema });

const slotChoice = z.strictObject({ credentialId: z.string(), modelId: z.string() });

export const credentialsEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/credentials`,
  request: z.strictObject({}),
  response: z.object({ credentials: z.array(credentialViewSchema) }),
  errors: [],
  examples: [{ name: "one", request: {}, response: { credentials: [EXAMPLE_CREDENTIAL] } }],
});

/** 验活通过才保存；第一份切到 `byok` 并填两个槽。 */
export const addCredentialEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/credentials`,
  request: z.strictObject({ provider: z.string(), apiKey: z.string() }),
  response: credentialBody,
  status: 201,
  errors: CREDENTIAL_ERRORS,
  examples: [
    {
      name: "add",
      request: { provider: "anthropic", apiKey: "sk-ant-example" },
      response: { credential: EXAMPLE_CREDENTIAL },
    },
  ],
});

/** 验活通过才换 key；带替代模型时用它验活，通过后引用这份凭证的槽一并换过去。 */
export const rotateCredentialEndpoint = defineEndpoint({
  method: "PUT",
  path: `${API_BASE}/credentials/:id`,
  request: z.strictObject({
    id: z.string(),
    apiKey: z.string(),
    replacementModelId: z.exactOptional(z.string()),
  }),
  response: credentialBody,
  errors: CREDENTIAL_ERRORS,
  examples: [
    {
      name: "rotate",
      request: { id: CREDENTIAL_ID, apiKey: "sk-ant-example-2" },
      response: { credential: EXAMPLE_CREDENTIAL },
    },
  ],
});

/**
 * 删行即销毁它的 DEK；删最后一份回 `hosted`；被槽引用的必须带替代（验活通过才一并换槽和删除），不带 409。DELETE 不带请求体，
 * 替代的「凭证 + 模型」走查询串的两个标量（两个都给才算带了替代）。
 */
export const removeCredentialEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${API_BASE}/credentials/:id`,
  request: z.strictObject({
    id: z.string(),
    replacementCredentialId: z.exactOptional(z.string()),
    replacementModelId: z.exactOptional(z.string()),
  }),
  response: z.undefined(),
  status: 204,
  errors: CREDENTIAL_ERRORS,
  examples: [
    { name: "remove", request: { id: CREDENTIAL_ID }, response: undefined },
    {
      name: "remove with a replacement",
      request: { id: CREDENTIAL_ID, replacementCredentialId: "other", replacementModelId: "gpt-5" },
      response: undefined,
    },
  ],
});

/** 用户修好 key（充值 / 解除上限）后重新检查，通过即把状态拉回 `ok`。 */
export const verifyCredentialEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/credentials/:id/verify`,
  request: z.strictObject({ id: z.string() }),
  response: credentialBody,
  errors: CREDENTIAL_ERRORS,
  examples: [
    {
      name: "recheck",
      request: { id: CREDENTIAL_ID },
      response: { credential: EXAMPLE_CREDENTIAL },
    },
  ],
});

/** 自定义端点的开放开关（客户端据此显示入口，ADR-0241 §4）。 */
export const customEndpointsEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/custom-endpoints`,
  request: z.strictObject({}),
  response: z.object({ enabled: z.boolean() }),
  errors: [],
  examples: [{ name: "enabled", request: {}, response: { enabled: true } }],
});

/** 每个模型都过带 tool 的验活才保存；名称可选（缺省域名）。 */
export const addCustomEndpointEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/custom-endpoints`,
  request: z.strictObject({
    name: z.exactOptional(z.string()),
    baseUrl: z.string(),
    apiKey: z.string(),
    models: z.array(z.string()),
  }),
  response: credentialBody,
  status: 201,
  errors: CREDENTIAL_ERRORS,
  examples: [
    {
      name: "add",
      request: { baseUrl: "https://llm.example.com/v1", apiKey: "key", models: ["model-a"] },
      response: {
        credential: {
          ...EXAMPLE_CREDENTIAL,
          provider: "custom",
          endpoint: {
            name: "llm.example.com",
            baseUrl: "https://llm.example.com/v1",
            models: ["model-a"],
          },
        },
      },
    },
  ],
});

/** 探测端点的 `/models`，没有或失败为空数组（表单转手填）。 */
export const discoverEndpointModelsEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/custom-endpoints/models`,
  request: z.strictObject({ baseUrl: z.string(), apiKey: z.string() }),
  response: z.object({ models: z.array(z.string()) }),
  errors: CREDENTIAL_ERRORS,
  examples: [
    {
      name: "discover",
      request: { baseUrl: "https://llm.example.com/v1", apiKey: "key" },
      response: { models: ["model-a", "model-b"] },
    },
  ],
});

/** `slots: null` = 还没接模型。 */
export const modelSlotsEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/model-slots`,
  request: z.strictObject({}),
  response: z.object({ slots: modelSlotsSchema.nullable() }),
  errors: [],
  examples: [{ name: "not yet", request: {}, response: { slots: null } }],
});

/** 两个槽各选「凭证 + 模型 id」（可跨凭证）：逐个验活，全过才写，失败时原选择不变。 */
export const setModelSlotsEndpoint = defineEndpoint({
  method: "PUT",
  path: `${API_BASE}/model-slots`,
  request: z.strictObject({ chat: slotChoice, check: slotChoice }),
  response: z.object({ slots: modelSlotsSchema }),
  errors: CREDENTIAL_ERRORS,
  examples: [
    {
      name: "set",
      request: {
        chat: { credentialId: CREDENTIAL_ID, modelId: "claude-sonnet" },
        check: { credentialId: CREDENTIAL_ID, modelId: "claude-haiku" },
      },
      response: {
        slots: {
          chat: { credentialId: CREDENTIAL_ID, modelId: "claude-sonnet" },
          check: { credentialId: CREDENTIAL_ID, modelId: "claude-haiku" },
        },
      },
    },
  ],
});
