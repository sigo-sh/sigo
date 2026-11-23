// 断开时选替代、换 key 时改选模型的表单状态（SIGLA-1993）：两壳只管渲染和文案。写请求由壳传入，这里不发请求。
import { useState } from "react";

import {
  credentialRemoval,
  replacementModelGroups,
  rotationModelGroup,
  type CredentialRemoval,
} from "../../application/client/modelChoice";
import type { ModelSlotChoice, ModelSlots } from "../../domain/entities/modelCredential";
import {
  BotCredentialError,
  type BotCredential,
  type RemoveCredentialRequest,
} from "../../infrastructure/client/botCredentialApi";

export function useCredentialDisconnect({
  credential,
  credentials,
  slots,
  remove,
  onRemoved,
}: {
  readonly credential: BotCredential;
  readonly credentials: readonly BotCredential[];
  readonly slots: ModelSlots | null;
  readonly remove: {
    readonly mutateAsync: (input: RemoveCredentialRequest) => Promise<unknown>;
    readonly reset: () => void;
    readonly error: unknown;
  };
  readonly onRemoved: () => void;
}) {
  const [picked, setPicked] = useState<ModelSlotChoice | null>(null);
  // 确认后定住情形：写完读回时槽和列表不是同时到，现算会闪成别的情形，弹层正在收起时也不能变样。失败后回到现算（别处可能刚改了槽）。
  const [confirmed, setConfirmed] = useState<CredentialRemoval | null>(null);
  const current = credentialRemoval(credential.id, credentials, slots);
  const removal = confirmed ?? current;
  const groups = replacementModelGroups(credentials, credential.id);
  // 选中的那家可能刚被别处断开
  const replacement = groups.some((group) => group.credentialId === picked?.credentialId)
    ? picked
    : null;
  const needsReplacement = removal.kind === "in_use";

  // 用 mutateAsync：写完要等列表读回才算完，这份凭证消失时调用方可能已卸载，`mutate` 级回调会被丢弃
  const disconnect = async () => {
    setConfirmed(current);
    try {
      await remove.mutateAsync({
        credentialId: credential.id,
        ...(current.kind === "in_use" && replacement !== null ? { replacement } : {}),
      });
      onRemoved();
    } catch {
      // 失败原因在 `remove.error`
      setConfirmed(null);
    }
  };

  return {
    removal,
    groups,
    replacement,
    needsReplacement,
    canConfirm: !needsReplacement || replacement !== null,
    failure: remove.error instanceof BotCredentialError ? remove.error.failure : null,
    /** 失败文案点名谁：选了替代就是替代那家，验活的是它。 */
    failureProvider:
      credentials.find((item) => item.id === replacement?.credentialId)?.provider ??
      credential.provider,
    pick: (choice: ModelSlotChoice) => {
      setPicked(choice);
      remove.reset();
    },
    disconnect,
  };
}

/**
 * 换 key 被 `model_unavailable` 拒后当场改选模型，验活通过后槽一并换过去（否则旧 key 已失效时既换不了 key 也改不了槽）。`group` 为 null =
 * 不用显示改选。
 */
export function useRotationModelChoice(
  credential: BotCredential | undefined,
  slots: ModelSlots | null,
  saveError: unknown,
) {
  const [modelId, setModelId] = useState<string | null>(null);
  const candidates = credential === undefined ? null : rotationModelGroup(credential, slots);
  const rejected =
    saveError instanceof BotCredentialError && saveError.failure === "model_unavailable";
  const group = modelId !== null || rejected ? candidates : null;
  return {
    group,
    value:
      group === null || modelId === null ? null : { credentialId: group.credentialId, modelId },
    /** 并进换 key 请求的字段。 */
    request: modelId === null ? {} : { replacementModelId: modelId },
    pick: setModelId,
    clear: () => setModelId(null),
  };
}
