// 模型槽选择的纯函数与常量（SIGLA-1655）：选择行与表单共用。
import type { ModelProvider, ModelSlot, PresetProvider } from "@sigla/agent-tooling";

import { slotsUsing } from "../../domain/calculators/allowance/keyFailures";
import type { ModelSlotChoice, ModelSlots } from "../../domain/entities/modelCredential";
import {
  OFFERED_MODEL_CATALOG,
  providerCatalog,
  providerDisplayName,
} from "../../domain/value-objects/model/modelCatalog";
import type { BotCredential } from "../../infrastructure/client/botCredentialApi";

/** 模型的显示名：预设取目录产品名，自定义端点的模型没有产品名，原样显示 id。 */
export function modelLabel(provider: ModelProvider, modelId: string): string {
  if (provider === "custom") return modelId;
  return providerCatalog(provider).models.find((model) => model.id === modelId)?.label ?? modelId;
}

/** 凭证的显示名：预设取品牌名，自定义端点取它的名称（缺省域名）。 */
export function credentialLabel(credential: Pick<BotCredential, "provider" | "endpoint">): string {
  return providerDisplayName(credential.provider, credential.endpoint?.name ?? null);
}

/** 连过自定义端点（不论状态）：限额页据此告知「端点上的下单每笔确认，自动档不生效」（SIGLA-1997，ADR-0241 §5）。 */
export function hasCustomEndpoint(
  credentials: readonly Pick<BotCredential, "provider">[],
): boolean {
  return credentials.some((credential) => credential.provider === "custom");
}

/** 这份凭证能选的模型：预设 = 目录白名单，自定义端点 = 用户选过的。 */
function credentialModels(
  credential: Pick<BotCredential, "provider" | "endpoint">,
): { readonly modelId: string; readonly label: string }[] {
  if (credential.provider === "custom") {
    return (credential.endpoint?.models ?? []).map((modelId) => ({ modelId, label: modelId }));
  }
  return providerCatalog(credential.provider).models.map((model) => ({
    modelId: model.id,
    label: model.label,
  }));
}

/** 槽选择的模型名；凭证已不在时退回模型 id。 */
export function slotChoiceLabel(
  credentials: readonly BotCredential[],
  choice: ModelSlotChoice,
): string {
  const credential = credentials.find((item) => item.id === choice.credentialId);
  return credential === undefined
    ? choice.modelId
    : modelLabel(credential.provider, choice.modelId);
}

/** 有槽在用这份凭证。没有槽用的失效 key 不暂停任何东西，只在行上标状态，不挂告警。 */
export function isCredentialInUse(credentialId: string, slots: ModelSlots | null): boolean {
  return slotsUsing(credentialId, slots) !== null;
}

/** 这个槽引用的凭证；没接模型或凭证已不在 → null。 */
export function slotCredential<T extends { readonly id: string }>(
  credentials: readonly T[],
  slots: ModelSlots | null,
  slot: ModelSlot,
): T | null {
  const id = slots?.[slot].credentialId;
  return credentials.find((item) => item.id === id) ?? null;
}

/**
 * 断开一份凭证的三种情形，和服务端 `remove` 同一判定：`last` 删后回托管；`unused` 对 bot 没影响；`in_use` 要当场选替代，它填进 `slots`
 * 列出的所有槽。
 */
export type CredentialRemoval =
  | { readonly kind: "last" }
  | { readonly kind: "unused" }
  | { readonly kind: "in_use"; readonly slots: readonly ModelSlot[] };

export function credentialRemoval(
  id: string,
  credentials: readonly BotCredential[],
  slots: ModelSlots | null,
): CredentialRemoval {
  if (credentials.length <= 1) return { kind: "last" };
  const using = (["chat", "check"] as const).filter((slot) => slots?.[slot].credentialId === id);
  return using.length > 0 ? { kind: "in_use", slots: using } : { kind: "unused" };
}

/** 模型槽下拉的一组：一份已连接的凭证和它能选的模型。 */
export interface SlotModelGroup {
  readonly credentialId: string;
  readonly provider: ModelProvider;
  readonly label: string;
  readonly models: readonly { readonly modelId: string; readonly label: string }[];
}

export function slotModelGroups(credentials: readonly BotCredential[]): SlotModelGroup[] {
  return credentials.map((credential) => ({
    credentialId: credential.id,
    provider: credential.provider,
    label: credentialLabel(credential),
    models: credentialModels(credential),
  }));
}

/** 断开时能选的替代：别的凭证的模型。 */
export function replacementModelGroups(
  credentials: readonly BotCredential[],
  removedId: string,
): SlotModelGroup[] {
  return slotModelGroups(credentials.filter((credential) => credential.id !== removedId));
}

/**
 * 换 key 被 `model_unavailable` 拒后能改选的模型：这家目录里的模型，去掉已知被拒的那个（验活第一个失败就停，所以两个槽用不同模型时不知道是哪个，
 * 都留着）。没有可选的 → null。
 */
export function rotationModelGroup(
  credential: BotCredential,
  slots: ModelSlots | null,
): SlotModelGroup | null {
  const inUse = new Set(
    (slots === null ? [] : [slots.chat, slots.check])
      .filter((choice) => choice.credentialId === credential.id)
      .map((choice) => choice.modelId),
  );
  const all = credentialModels(credential);
  // 没有槽在用时服务端拿目录默认模型（自定义端点是它的第一个模型）验活
  const fallback =
    credential.provider === "custom"
      ? all[0]?.modelId
      : providerCatalog(credential.provider).defaultChatModel;
  const rejected = inUse.size === 0 ? fallback : [...inUse][0];
  const models = all.filter((model) => inUse.size > 1 || model.modelId !== rejected);
  if (models.length === 0) return null;
  return {
    credentialId: credential.id,
    provider: credential.provider,
    label: credentialLabel(credential),
    models,
  };
}

/**
 * 切槽进度和失败文案要的名字。改的是哪个槽由调用方传（写成功后要等读回，这段时间 `slots` 已是新值，从差异反推会判错槽）。目标凭证已被断开，或
 * 另一个槽后来变了（比如断开时换了替代）→ null，这次切换不再有意义。
 */
export function slotSwitchView(
  credentials: readonly BotCredential[],
  slots: ModelSlots,
  slot: ModelSlot,
  target: ModelSlots,
): {
  readonly model: string;
  readonly current: string;
  readonly provider: ModelProvider;
} | null {
  const credential = credentials.find((item) => item.id === target[slot].credentialId);
  if (credential === undefined) return null;
  const other = slot === "chat" ? "check" : "chat";
  if (slotChoiceValue(target[other]) !== slotChoiceValue(slots[other])) return null;
  return {
    model: slotChoiceLabel(credentials, target[slot]),
    current: slotChoiceLabel(credentials, slots[slot]),
    provider: credential.provider,
  };
}

// 下拉的 value 只能是字符串。凭证 id 和模型 id 都不含换行。
const CHOICE_SEPARATOR = "\n";

export function slotChoiceValue(choice: ModelSlotChoice): string {
  return `${choice.credentialId}${CHOICE_SEPARATOR}${choice.modelId}`;
}

export function parseSlotChoiceValue(value: string): ModelSlotChoice | null {
  const index = value.indexOf(CHOICE_SEPARATOR);
  if (index <= 0) return null;
  return { credentialId: value.slice(0, index), modelId: value.slice(index + 1) };
}

/** 改一个槽，另一个槽的凭证和模型不动（两槽可跨凭证）。 */
export function withSlotChoice(
  slots: ModelSlots,
  slot: ModelSlot,
  choice: ModelSlotChoice,
): ModelSlots {
  return { ...slots, [slot]: choice };
}

/** 添加服务商列表的一行。 */
export interface OfferedProviderRow {
  readonly provider: PresetProvider;
  readonly label: string;
  readonly credential: BotCredential | null;
}

/** 只列已开放的服务商（`ENABLED_PROVIDERS`），每家至多一份凭证。 */
export function offeredProviderRows(credentials: readonly BotCredential[]): OfferedProviderRow[] {
  return OFFERED_MODEL_CATALOG.map(({ provider, label }) => ({
    provider,
    label,
    credential: credentials.find((item) => item.provider === provider) ?? null,
  }));
}
