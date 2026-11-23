import type { LanguageModelV4, LanguageModelV4Middleware } from "@ai-sdk/provider";
import { wrapLanguageModel } from "ai";
import { z } from "zod";

import {
  PresetProviderSchema,
  type CredentialStatus,
  type ModelErrorCode,
  type ModelProvider,
  type ModelSlot,
  type PresetProvider,
  type ProviderRegion,
} from "@sigla/agent-tooling";
import {
  openSealedKey,
  rewrapSealedKey,
  sealApiKey,
  type KekRing,
} from "@sigla/shared-kernel/server";

import type {
  CustomEndpointCredential,
  ModelCredential,
  ModelSlotChoice,
  ModelSlots,
} from "../../domain/entities/modelCredential";
import type { CredentialBalance } from "../../domain/value-objects/model/credentialBalance";
import {
  checkEndpointUrl,
  CUSTOM_ENDPOINT_BASE_URL_MAX,
  CUSTOM_ENDPOINT_MAX_MODELS,
  CUSTOM_ENDPOINT_MODEL_ID_MAX,
  CUSTOM_ENDPOINT_NAME_MAX,
  endpointNameOf,
  type CustomEndpoint,
} from "../../domain/value-objects/model/customEndpoint";
import {
  ENABLED_PROVIDERS,
  isCatalogModel,
  providerCatalog,
} from "../../domain/value-objects/model/modelCatalog";
import { credentialStatusFor } from "../../domain/value-objects/model/modelError";
import { discoverEndpointModels } from "../../infrastructure/model-providers/discoverModels";
import {
  fetchBalance,
  hasBalanceEndpoint,
} from "../../infrastructure/model-providers/fetchBalance";
import {
  classifyModelCallError,
  probeModel,
} from "../../infrastructure/model-providers/probeModel";
import {
  createLanguageModel,
  modelTargetOf,
  type ModelTarget,
  type ProviderTransport,
} from "../../infrastructure/model-providers/providerClient";
import type { ModelAccessRepositories } from "../../infrastructure/sqlite/modelAccessDatabase";

// 模型凭证与模型槽的用例编排（SIGLA-1635 / SIGLA-1655 / SIGLA-1986）：白名单校验 → 验活 → 信封加密落库；只写不读。
// 跑在所有者 DO 里：明文 key 只在本服务方法的局部变量里存在，方法返回即丢，绝不进返回值、日志或错误。

const ModelIdSchema = z.string().trim().min(1).max(CUSTOM_ENDPOINT_MODEL_ID_MAX);
/** key 的长度上限只为挡垃圾输入，各家 key 都远短于此。 */
const ApiKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(512)
  .regex(/^[\x21-\x7e]+$/, "api key must be printable ASCII without spaces");

/** `POST /credentials` 请求体：只填 key。验活用目录默认模型，只有第一份凭证才用它填两个槽。 */
export const AddCredentialInputSchema = z.strictObject({
  provider: PresetProviderSchema,
  apiKey: ApiKeySchema,
});
export type AddCredentialInput = z.input<typeof AddCredentialInputSchema>;

/** 端点地址的形状上限；能不能用由 `checkEndpointUrl` 判（错误码 `endpoint_url_invalid`，不是 400）。 */
const BaseUrlSchema = z.string().max(CUSTOM_ENDPOINT_BASE_URL_MAX);

/**
 * `POST /custom-endpoints` 请求体（SIGLA-1996）：名称可选（缺省域名）、地址、key、选中的模型。每个模型都要通过带 tool 的验活才保存。
 */
export const AddCustomEndpointInputSchema = z.strictObject({
  name: z.string().max(CUSTOM_ENDPOINT_NAME_MAX).optional(),
  baseUrl: BaseUrlSchema,
  apiKey: ApiKeySchema,
  models: z
    .array(ModelIdSchema)
    .min(1)
    .max(CUSTOM_ENDPOINT_MAX_MODELS)
    .transform((models) => [...new Set(models)]),
});
export type AddCustomEndpointInput = z.input<typeof AddCustomEndpointInputSchema>;

/** `POST /custom-endpoints/models` 请求体：填完地址和 key 后探测 `/models`。 */
export const DiscoverModelsInputSchema = z.strictObject({
  baseUrl: BaseUrlSchema,
  apiKey: ApiKeySchema,
});
export type DiscoverModelsInput = z.input<typeof DiscoverModelsInputSchema>;

/** 探测结果：端点没有 `/models` 或请求失败时 `models` 为空，表单转手填，不报错挡路。 */
export type DiscoverModelsResult =
  | { readonly ok: true; readonly models: readonly string[] }
  | { readonly ok: false; readonly error: CredentialFailure };

/**
 * `PUT /credentials/:id` 请求体：换 key。新 key 无权用当前模型时，带 `replacementModelId`（同一家的模型）改用它验活，通过后引用这份凭证的
 * 槽一并换过去；否则旧 key 已失效时既换不了 key（`model_unavailable`）也改不了槽（`invalid_key`）。
 */
export const RotateCredentialInputSchema = z.strictObject({
  apiKey: ApiKeySchema,
  replacementModelId: ModelIdSchema.optional(),
});
export type RotateCredentialInput = z.input<typeof RotateCredentialInputSchema>;

const ModelSlotChoiceSchema = z.strictObject({
  credentialId: z.string().min(1).max(64),
  modelId: ModelIdSchema,
});

/** `DELETE /credentials/:id` 请求体：凭证被槽引用时必须带 `replacement`，填进所有引用它的槽。 */
export const RemoveCredentialInputSchema = z.strictObject({
  replacement: ModelSlotChoiceSchema.optional(),
});
export type RemoveCredentialInput = z.input<typeof RemoveCredentialInputSchema>;

/** `PUT /model-slots` 请求体：两个槽各选「凭证 + 模型 id」，可跨凭证。 */
export const SetModelSlotsInputSchema = z.strictObject({
  chat: ModelSlotChoiceSchema,
  check: ModelSlotChoiceSchema,
});
export type SetModelSlotsInput = z.input<typeof SetModelSlotsInputSchema>;

/** 凭证的可回读面：永远不含 key 本身（SIGLA-1635「只写不读」）。 */
export interface CredentialView {
  readonly id: string;
  readonly provider: ModelProvider;
  /** 自定义端点才有（可回读：地址和模型都是用户自己填的）；预设服务商为 null。 */
  readonly endpoint: CustomEndpoint | null;
  /** 识别出的区域，只有目录声明要显示的服务商才有（GLM 判断不出归属，恒 null）。 */
  readonly region: ProviderRegion | null;
  readonly keyLast4: string;
  readonly status: CredentialStatus;
  readonly statusChangedAt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** 只有 OpenRouter / DeepSeek 且现查成功才有；不存。 */
  readonly balance: CredentialBalance | null;
}

/**
 * 写失败的原因：白名单外的模型、这家已经连过、凭证还被槽引用、自定义端点地址不能用（`endpoint_url_invalid`）或开关没开
 *（`custom_endpoints_disabled`），或 provider 归一错误码。
 */
export type CredentialFailure =
  | "model_not_allowed"
  | "credential_exists"
  | "credential_in_use"
  | "endpoint_url_invalid"
  | "custom_endpoints_disabled"
  | ModelErrorCode;

export type CredentialWriteResult =
  | { readonly ok: true; readonly credential: CredentialView }
  | { readonly ok: false; readonly error: CredentialFailure };

export type ModelSlotsWriteResult =
  | { readonly ok: true; readonly slots: ModelSlots }
  | { readonly ok: false; readonly error: CredentialFailure };

export type CredentialRemoveResult =
  { readonly ok: true } | { readonly ok: false; readonly error: CredentialFailure };

/** `resolveModel` 的结果：每次模型调用现建现丢的 provider 客户端 + 它属于哪个槽。 */
export interface ResolvedModel {
  readonly credentialId: string;
  readonly provider: ModelProvider;
  readonly modelId: string;
  readonly slot: ModelSlot;
  /** 解析那一刻的凭证状态；Routine 生效式由调用方据此判定。 */
  readonly status: CredentialStatus;
  /**
   * 已包好凭证状态中间件：调用失败按归一错误码改凭证状态（`invalid_key` / `out_of_credit`），调用成功把失效
   * 状态拉回 `ok`（「修好自动恢复」）。
   */
  readonly languageModel: LanguageModelV4;
}

/**
 * harness 的模型解析端口（SIGLA-1615 `ResolveModel(owner, slot)`）。null = 所有者还没接模型。`modelId` = 用这个槽的凭证调另一个
 * 模型（压缩的摘要模型，ADR-0242 §8；调用方保证它在这家的白名单内），缺省用槽里选的模型。`threadId` = 这次调用属于哪个线程（bot id），
 * OpenCode Go 的 session 头按它哈希（ADR-0287 §4）；缺省 = 没有线程，用一次性值。
 */
export type ResolveModel = (
  ownerId: string,
  slot: ModelSlot,
  modelId?: string,
  threadId?: string,
) => Promise<ResolvedModel | null>;

/** 一份凭证的身份：状态写回与错误归一都按它。 */
type CredentialRef = Pick<ModelCredential, "id" | "provider">;

/** 自动判断区域的结果。 */
type RegionDetection =
  | { readonly ok: true; readonly region: ProviderRegion | null }
  | { readonly ok: false; readonly error: ModelErrorCode };

export interface ModelCredentialServiceDeps {
  readonly db: Pick<ModelAccessRepositories, "modelCredential" | "modelSlots" | "modelAccess">;
  /** Secrets Store 里的 KEK，按需现读（Secrets Store `get()` 是异步 RPC）。 */
  readonly keks: () => Promise<KekRing>;
  readonly transport: ProviderTransport;
  /**
   * 凭证状态真的切换了才回调（同值重写不回调），带切换后的那份凭证：失效（`invalid_key` / `out_of_credit`）时投一条所有者级
   * 推送，恢复不投（SIGLA-1663）。回调不得抛——它跑在模型调用的中间件里。
   */
  readonly onStatusChanged?: (credential: ModelCredential) => void;
  /** 对用户开放的 provider，缺省 `ENABLED_PROVIDERS`（SIGLA-1666）；测试覆盖未开放 provider 的 adapter 时传全集。 */
  readonly enabledProviders?: readonly PresetProvider[];
  /**
   * 自定义端点的开放开关（SIGLA-1996，KV `BOT_CONFIG.features`，缺省关）。关着时加端点、探测、换 key、把槽改到端点上都拒；已有的端点照常解析，
   * 不让已经在用的 bot 突然停摆。缺省 = 关。
   */
  readonly customEndpointsEnabled?: () => Promise<boolean>;
}

export class ModelCredentialService {
  private readonly deps: ModelCredentialServiceDeps;

  constructor(deps: ModelCredentialServiceDeps) {
    this.deps = deps;
  }

  /** `GET /credentials`：全部凭证；`withBalance` 时有余额接口的现查。 */
  list(ownerId: string, options: { readonly withBalance: boolean }): Promise<CredentialView[]> {
    return Promise.all(
      this.deps.db.modelCredential
        .list()
        .map((credential) => this.viewOf(ownerId, credential, options)),
    );
  }

  /** `GET /model-slots`：null = 还没接模型。 */
  slots(): ModelSlots | null {
    return this.deps.db.modelSlots.get();
  }

  /**
   * `POST /credentials`：服务商开关 → 用目录默认模型验活并判断区域 → 加密落库。不过不保存。第一份凭证切到 `byok` 并填
   * 两个槽；之后再加凭证不改开关和槽（ADR-0241）。
   */
  async add(ownerId: string, input: AddCredentialInput): Promise<CredentialWriteResult> {
    const { provider, apiKey } = AddCredentialInputSchema.parse(input);
    const modelId = providerCatalog(provider).defaultChatModel;
    if (!this.enabledProviders().includes(provider) || !isCatalogModel(provider, modelId)) {
      return { ok: false, error: "model_not_allowed" };
    }
    const { db } = this.deps;
    if (db.modelCredential.getByProvider(provider) !== null) {
      return { ok: false, error: "credential_exists" };
    }

    const detected = await this.detectRegion(provider, apiKey, [modelId]);
    if (!detected.ok) return { ok: false, error: detected.error };

    const sealedKey = await sealApiKey(await this.deps.keks(), apiKey, ownerId);
    // 验活 / 封装的 await 之间可能有并发写，落库前再判一次；下面这段没有 await，DO 单线程即原子。
    if (db.modelCredential.getByProvider(provider) !== null) {
      return { ok: false, error: "credential_exists" };
    }
    const first = db.modelCredential.list().length === 0;
    const id = db.modelCredential.add({
      provider,
      region: detected.region,
      sealedKey,
      keyLast4: apiKey.slice(-4),
    });
    if (first) {
      db.modelSlots.set({
        chat: { credentialId: id, modelId },
        check: { credentialId: id, modelId },
      });
      db.modelAccess.set("byok");
    }
    return { ok: true, credential: await this.mustView(ownerId, id) };
  }

  /** `POST /custom-endpoints/models`：校验地址后探测 `/models`；失败给空列表。 */
  async discoverModels(input: DiscoverModelsInput): Promise<DiscoverModelsResult> {
    const { baseUrl, apiKey } = DiscoverModelsInputSchema.parse(input);
    if (!(await this.customEnabled())) return { ok: false, error: "custom_endpoints_disabled" };
    const checked = checkEndpointUrl(baseUrl);
    if (!checked.ok) return { ok: false, error: "endpoint_url_invalid" };
    return {
      ok: true,
      models: await discoverEndpointModels(checked.baseUrl, apiKey, this.deps.transport),
    };
  }

  /**
   * `POST /custom-endpoints`：开关 → 地址校验 → 每个选中的模型都过带 tool 的验活 → 加密落库。不过不保存。端点可以有多个；第一份凭证同样切到
   * `byok` 并用第一个模型填两个槽。
   */
  async addCustomEndpoint(
    ownerId: string,
    input: AddCustomEndpointInput,
  ): Promise<CredentialWriteResult> {
    const { name, baseUrl, apiKey, models } = AddCustomEndpointInputSchema.parse(input);
    if (!(await this.customEnabled())) return { ok: false, error: "custom_endpoints_disabled" };
    const checked = checkEndpointUrl(baseUrl);
    if (!checked.ok) return { ok: false, error: "endpoint_url_invalid" };
    const target: ModelTarget = { provider: "custom", baseUrl: checked.baseUrl };
    const failure = await this.probe(target, apiKey, models);
    if (failure !== null) return { ok: false, error: failure };

    const sealedKey = await sealApiKey(await this.deps.keks(), apiKey, ownerId);
    const { db } = this.deps;
    // 下面这段没有 await，DO 单线程即原子
    const first = db.modelCredential.list().length === 0;
    const id = db.modelCredential.add({
      provider: "custom",
      endpoint: { name: endpointNameOf(name, checked.host), baseUrl: checked.baseUrl, models },
      sealedKey,
      keyLast4: apiKey.slice(-4),
    });
    const [firstModel] = models;
    if (first && firstModel !== undefined) {
      const choice = { credentialId: id, modelId: firstModel };
      db.modelSlots.set({ chat: choice, check: choice });
      db.modelAccess.set("byok");
    }
    return { ok: true, credential: await this.mustView(ownerId, id) };
  }

  /**
   * `PUT /credentials/:id`：换 key，用这份凭证正在用的模型（带了替代模型就用它）验活并重新判断区域。不过不保存，已有凭证和槽保持原样——一把
   * 粘错的新 key 不改旧 key 的状态。不带替代模型时槽不动。null = 没有这份凭证。
   */
  async rotate(
    ownerId: string,
    id: string,
    input: RotateCredentialInput,
  ): Promise<CredentialWriteResult | null> {
    const { db } = this.deps;
    const credential = db.modelCredential.get(id);
    if (credential === null) return null;
    const { apiKey, replacementModelId } = RotateCredentialInputSchema.parse(input);
    const writable = await this.writable(credential);
    if (writable !== null) return { ok: false, error: writable };
    if (replacementModelId !== undefined && !offersModel(credential, replacementModelId)) {
      return { ok: false, error: "model_not_allowed" };
    }
    const modelIds =
      replacementModelId === undefined ? this.modelsInUse(credential) : [replacementModelId];
    const detected =
      credential.provider === "custom"
        ? await this.probeEndpoint(credential, apiKey, modelIds)
        : await this.detectRegion(credential.provider, apiKey, modelIds);
    if (!detected.ok) return { ok: false, error: detected.error };

    const sealedKey = await sealApiKey(await this.deps.keks(), apiKey, ownerId);
    // 下面这段没有 await，换 key 和换槽在 DO 里一起生效
    if (db.modelCredential.get(id) === null) return null;
    db.modelCredential.rotate(id, {
      sealedKey,
      keyLast4: apiKey.slice(-4),
      region: detected.region,
    });
    if (replacementModelId !== undefined) {
      this.repointSlots(id, { credentialId: id, modelId: replacementModelId });
    }
    return { ok: true, credential: await this.mustView(ownerId, id) };
  }

  /**
   * `PUT /model-slots`：逐个用已存 key 验活新选择，全部通过才写，失败时原选择不变；验活结果同时更新对应凭证的状态。
   * null = 引用了不存在的凭证。
   */
  async setSlots(
    ownerId: string,
    input: SetModelSlotsInput,
  ): Promise<ModelSlotsWriteResult | null> {
    const slots = SetModelSlotsInputSchema.parse(input);
    const { modelCredential } = this.deps.db;
    const choices = [slots.chat, slots.check];
    const credentials: ModelCredential[] = [];
    for (const choice of choices) {
      const credential = modelCredential.get(choice.credentialId);
      if (credential === null) return null;
      if (!this.isSelectable(credential, choice.modelId)) {
        return { ok: false, error: "model_not_allowed" };
      }
      credentials.push(credential);
    }
    // 开关关着时不能把槽新改到端点上；原本就在端点上的选择照旧
    const current = this.deps.db.modelSlots.get();
    const movesOntoEndpoint = credentials.some(
      (credential, index) =>
        credential.provider === "custom" &&
        (current === null ||
          ![current.chat, current.check].some(
            (choice) =>
              choice.credentialId === credential.id && choice.modelId === choices[index]?.modelId,
          )),
    );
    if (movesOntoEndpoint && !(await this.customEnabled())) {
      return { ok: false, error: "custom_endpoints_disabled" };
    }

    // 只验新选择：已经在槽上的「凭证 + 模型」不重验。改一个槽时另一个槽的 key 若已失效，重验会让这次本来无关的切换失败（失效由那个槽自己的卡片提示）
    const pairOf = (choice: ModelSlotChoice) => `${choice.credentialId}\n${choice.modelId}`;
    const probed = new Set<string>(
      current === null ? [] : [current.chat, current.check].map(pairOf),
    );
    for (const [index, choice] of choices.entries()) {
      const pair = pairOf(choice);
      const credential = credentials[index];
      if (credential === undefined || probed.has(pair)) continue;
      probed.add(pair);
      const apiKey = await this.openKey(ownerId, credential.id);
      if (apiKey === null) return null;
      const failure = await this.probe(modelTargetOf(credential), apiKey, [choice.modelId]);
      this.applyProbeOutcome(credential.id, failure);
      if (failure !== null) return { ok: false, error: failure };
    }
    // 验活的 await 之间凭证可能被删：不留指向已删凭证的槽。
    if (choices.some((choice) => modelCredential.get(choice.credentialId) === null)) return null;
    this.deps.db.modelSlots.set(slots);
    return { ok: true, slots };
  }

  /**
   * `POST /credentials/:id/verify`：用已存 key 重新验活（用户充值 / 解除上限后点「重新检查」）。
   * 通过 → 状态回 `ok`；`invalid_key` / `out_of_credit` → 写状态；限流等瞬时错误不改状态。
   */
  async verify(ownerId: string, id: string): Promise<CredentialWriteResult | null> {
    const credential = this.deps.db.modelCredential.get(id);
    if (credential === null) return null;
    const apiKey = await this.openKey(ownerId, id);
    if (apiKey === null) return null;
    const failure = await this.probe(
      modelTargetOf(credential),
      apiKey,
      this.modelsInUse(credential).slice(0, 1),
    );
    this.applyProbeOutcome(id, failure);
    if (failure !== null) return { ok: false, error: failure };
    // 验活的 await 之间凭证可能被删
    if (this.deps.db.modelCredential.get(id) === null) return null;
    return { ok: true, credential: await this.mustView(ownerId, id) };
  }

  /**
   * `DELETE /credentials/:id`：删行即销毁它的 DEK。删最后一份同时清槽并切回 `hosted`；没被引用的直接删；被引用的必须带替代，替代和改槽一样
   * 先验活，通过才一并换槽和删除，失败时凭证和槽都不变。不留指向已删凭证的槽。null = 这份凭证或替代引用的凭证不存在。
   */
  async remove(
    ownerId: string,
    id: string,
    input: RemoveCredentialInput,
  ): Promise<CredentialRemoveResult | null> {
    const { replacement } = RemoveCredentialInputSchema.parse(input);
    const { modelCredential } = this.deps.db;
    if (modelCredential.get(id) === null) return null;
    // 带替代 = 用户确认的是替代弹层。替代已不在时不能往下走：这份可能刚成了最后一把，会没给提示就切回 `hosted`
    if (replacement !== undefined && replacement.credentialId === id) {
      return { ok: false, error: "credential_in_use" };
    }
    const credential =
      replacement === undefined ? null : modelCredential.get(replacement.credentialId);
    if (replacement !== undefined && credential === null) return null;
    if (this.removeIfUnreferenced(id)) return { ok: true };
    if (replacement === undefined || credential === null) {
      return { ok: false, error: "credential_in_use" };
    }

    if (!this.isSelectable(credential, replacement.modelId)) {
      return { ok: false, error: "model_not_allowed" };
    }
    const apiKey = await this.openKey(ownerId, credential.id);
    if (apiKey === null) return null;
    const failure = await this.probe(modelTargetOf(credential), apiKey, [replacement.modelId]);
    this.applyProbeOutcome(credential.id, failure);
    if (failure !== null) return { ok: false, error: failure };

    // 验活的 await 之间凭证和槽都可能变，重新判定；下面这段没有 await，换槽和删除在 DO 里一起生效
    if (modelCredential.get(id) === null) return null;
    if (modelCredential.get(replacement.credentialId) === null) return null;
    if (this.removeIfUnreferenced(id)) return { ok: true };
    this.repointSlots(id, replacement);
    modelCredential.delete(id);
    return { ok: true };
  }

  /** `ResolveModel(owner, slot)`：现解密这个槽引用的凭证、现建 provider 客户端。 */
  readonly resolveModel: ResolveModel = async (ownerId, slot, modelId, threadId) => {
    const { modelCredential, modelSlots } = this.deps.db;
    const choice = modelSlots.get()?.[slot];
    const credential = modelCredential.forSlot(slot);
    if (choice === undefined || credential === null) return null;
    const apiKey = await this.openKey(ownerId, credential.id);
    if (apiKey === null) return null;
    const resolvedModelId = modelId ?? choice.modelId;
    const model = createLanguageModel({
      ...modelTargetOf(credential),
      apiKey,
      modelId: resolvedModelId,
      transport: this.deps.transport,
      threadId: threadId ?? null,
    });
    return {
      credentialId: credential.id,
      provider: credential.provider,
      modelId: resolvedModelId,
      slot,
      status: credential.status,
      languageModel: wrapLanguageModel({ model, middleware: this.statusMiddleware(credential) }),
    };
  };

  /** 删掉这份凭证，前提是不需要替代：它是最后一份（清槽、切回 `hosted`），或没有槽引用它。 */
  private removeIfUnreferenced(id: string): boolean {
    const { modelCredential, modelSlots, modelAccess } = this.deps.db;
    if (modelCredential.list().length === 1) {
      modelSlots.clear();
      modelCredential.delete(id);
      modelAccess.set("hosted");
      return true;
    }
    const slots = modelSlots.get();
    if (slots?.chat.credentialId === id || slots?.check.credentialId === id) return false;
    modelCredential.delete(id);
    return true;
  }

  /** 把引用这份凭证的槽换成 `choice`，别的槽不动。 */
  private repointSlots(id: string, choice: ModelSlotChoice): void {
    const { modelSlots } = this.deps.db;
    const slots = modelSlots.get();
    if (slots === null) return;
    modelSlots.set({
      chat: slots.chat.credentialId === id ? choice : slots.chat,
      check: slots.check.credentialId === id ? choice : slots.check,
    });
  }

  /** harness 在中间件之外拿到的模型错误（如流中途断开）也走同一套归一 + 改这份凭证的状态。 */
  recordModelError(credential: CredentialRef, error: unknown): ModelErrorCode {
    const code = classifyModelCallError(credential.provider, error);
    const status = credentialStatusFor(code);
    if (status !== null) this.setStatus(credential.id, status);
    return code;
  }

  private setStatus(id: string, status: CredentialStatus): void {
    const { modelCredential } = this.deps.db;
    if (!modelCredential.setStatus(id, status)) return;
    const changed = modelCredential.get(id);
    if (changed !== null) this.deps.onStatusChanged?.(changed);
  }

  private statusMiddleware(credential: CredentialRef): LanguageModelV4Middleware {
    const settle = async <T>(call: () => PromiseLike<T>): Promise<T> => {
      try {
        const result = await call();
        this.applyProbeOutcome(credential.id, null);
        return result;
      } catch (error) {
        this.recordModelError(credential, error);
        throw error;
      }
    };
    return {
      specificationVersion: "v4",
      wrapGenerate: ({ doGenerate }) => settle(doGenerate),
      wrapStream: ({ doStream }) => settle(doStream),
    };
  }

  /** 验活 / 调用结论落到凭证状态：通过 → ok（只在不是 ok 时写）；失效类错误 → 写；其余不动。 */
  private applyProbeOutcome(id: string, failure: ModelErrorCode | null): void {
    if (failure === null) {
      if (this.deps.db.modelCredential.get(id)?.status !== "ok") this.setStatus(id, "ok");
      return;
    }
    const status = credentialStatusFor(failure);
    if (status !== null) this.setStatus(id, status);
  }

  /**
   * 判断 key 属于哪个区（ADR-0241 §6）：按目录顺序试，只有 `invalid_key` 才试下一个——别的失败说明这个区认这把 key，换区也没用。
   * 全部 `invalid_key` 就是这把 key 无效。
   */
  private async detectRegion(
    provider: PresetProvider,
    apiKey: string,
    modelIds: readonly string[],
  ): Promise<RegionDetection> {
    for (const { region } of providerCatalog(provider).endpoints) {
      const failure = await this.probe({ provider, region }, apiKey, modelIds);
      if (failure === null) return { ok: true, region };
      if (failure !== "invalid_key") return { ok: false, error: failure };
    }
    return { ok: false, error: "invalid_key" };
  }

  /** 自定义端点换 key：没有区域可判，验活通过即可。 */
  private async probeEndpoint(
    credential: CustomEndpointCredential,
    apiKey: string,
    modelIds: readonly string[],
  ): Promise<RegionDetection> {
    const failure = await this.probe(modelTargetOf(credential), apiKey, modelIds);
    return failure === null ? { ok: true, region: null } : { ok: false, error: failure };
  }

  /**
   * 每个不同的模型都验活，按给定顺序取第一个失败。预设服务商逐个发、第一个失败就停；自定义端点并发（每个最多 30 s，一次最多 10 个模型，串行会
   * 超过客户端的写超时）。
   */
  private async probe(
    target: ModelTarget,
    apiKey: string,
    modelIds: readonly string[],
  ): Promise<ModelErrorCode | null> {
    const probeOne = (modelId: string) =>
      probeModel(
        target.provider,
        createLanguageModel({ ...target, apiKey, modelId, transport: this.deps.transport }),
      );
    const unique = [...new Set(modelIds)];
    if (target.provider === "custom") {
      const failures = await Promise.all(unique.map(probeOne));
      return failures.find((failure) => failure !== null) ?? null;
    }
    for (const modelId of unique) {
      const failure = await probeOne(modelId);
      if (failure !== null) return failure;
    }
    return null;
  }

  /** 这份凭证验活该用的模型：槽正在用的（名单已下线的除外），没有就用目录默认模型。 */
  private modelsInUse(credential: ModelCredential): string[] {
    const slots = this.deps.db.modelSlots.get();
    const inUse = (slots === null ? [] : [slots.chat, slots.check])
      .filter((choice) => choice.credentialId === credential.id)
      .map((choice) => choice.modelId)
      .filter((modelId) => offersModel(credential, modelId));
    if (inUse.length > 0) return inUse;
    // 端点的模型列表非空（schema `.min(1)` + 仓储 CHECK），取不到时退回空列表 = 不验活，调用方按「没有可验的模型」处理
    return credential.provider === "custom"
      ? credential.endpoint.models.slice(0, 1)
      : [providerCatalog(credential.provider).defaultChatModel];
  }

  /** 解开已存 key；DEK 还挂在旧 KEK 版本上就顺手重包（KEK 轮换的惰性迁移）。 */
  private async openKey(ownerId: string, id: string): Promise<string | null> {
    const { modelCredential } = this.deps.db;
    const sealed = modelCredential.getSealedKey(id);
    if (sealed === null) return null;
    const keks = await this.deps.keks();
    const apiKey = await openSealedKey(keks, sealed, ownerId);
    const rewrapped = await rewrapSealedKey(keks, sealed, ownerId);
    if (rewrapped !== null) modelCredential.replaceSealedKey(id, rewrapped);
    return apiKey;
  }

  private enabledProviders(): readonly PresetProvider[] {
    return this.deps.enabledProviders ?? ENABLED_PROVIDERS;
  }

  private async customEnabled(): Promise<boolean> {
    return (await this.deps.customEndpointsEnabled?.()) ?? false;
  }

  /** 这份凭证能不能写（换 key）：预设服务商要已开放，自定义端点要开关开着。 */
  private async writable(credential: ModelCredential): Promise<CredentialFailure | null> {
    if (credential.provider === "custom") {
      return (await this.customEnabled()) ? null : "custom_endpoints_disabled";
    }
    return this.enabledProviders().includes(credential.provider) ? null : "model_not_allowed";
  }

  /** 预设：provider 已开放、模型在白名单；自定义端点：模型是用户选过的。 */
  private isSelectable(credential: ModelCredential, modelId: string): boolean {
    if (credential.provider === "custom") return offersModel(credential, modelId);
    return (
      this.enabledProviders().includes(credential.provider) &&
      isCatalogModel(credential.provider, modelId)
    );
  }

  private async viewOf(
    ownerId: string,
    credential: ModelCredential,
    options: { readonly withBalance: boolean },
  ): Promise<CredentialView> {
    let balance: CredentialBalance | null = null;
    if (
      options.withBalance &&
      credential.provider !== "custom" &&
      hasBalanceEndpoint(credential.provider)
    ) {
      const apiKey = await this.openKey(ownerId, credential.id);
      balance =
        apiKey === null
          ? null
          : await fetchBalance(credential.provider, apiKey, credential.region, this.deps.transport);
    }
    return toView(credential, balance);
  }

  private async mustView(ownerId: string, id: string): Promise<CredentialView> {
    const credential = this.deps.db.modelCredential.get(id);
    if (credential === null) throw new Error("model credential vanished after write");
    return this.viewOf(ownerId, credential, { withBalance: true });
  }
}

/** 这份凭证提供这个模型：预设看目录白名单，自定义端点看用户选过的。 */
function offersModel(credential: ModelCredential, modelId: string): boolean {
  return credential.provider === "custom"
    ? credential.endpoint.models.includes(modelId)
    : isCatalogModel(credential.provider, modelId);
}

function toView(credential: ModelCredential, balance: CredentialBalance | null): CredentialView {
  return {
    id: credential.id,
    provider: credential.provider,
    endpoint: credential.endpoint,
    region:
      credential.provider !== "custom" && providerCatalog(credential.provider).displaysRegion
        ? credential.region
        : null,
    keyLast4: credential.keyLast4,
    status: credential.status,
    statusChangedAt: credential.statusChangedAt,
    createdAt: credential.createdAt,
    updatedAt: credential.updatedAt,
    balance,
  };
}
