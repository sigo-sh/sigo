import { chatKeyFailure, type KeyFailure, type ModelSlot } from "@sigla/agent-tooling";

import type { ModelCredential, ModelSlots } from "../../entities/modelCredential";

// 一把 key 失效的影响范围按模型槽判定（ADR-0241 §2）：只有被槽引用的凭证才算失效，影响到的只有那个槽和走它的 Routine。
// 服务端 `/me` 算好下发，两壳的修复卡、暂停原因、bot 行都读这一份。零运行时依赖。

export interface KeyFailuresInput {
  readonly credentials: readonly Pick<
    ModelCredential,
    "id" | "provider" | "region" | "status" | "statusChangedAt" | "endpoint"
  >[];
  readonly slots: ModelSlots | null;
  readonly routines: readonly {
    readonly botId: string;
    readonly modelSlot: ModelSlot;
    readonly enabled: boolean;
  }[];
}

/** 哪些模型槽引用这份凭证；都不引用 = null。 */
export function slotsUsing(
  credentialId: string,
  slots: ModelSlots | null,
): { readonly chat: boolean; readonly check: boolean } | null {
  if (slots === null) return null;
  const chat = slots.chat.credentialId === credentialId;
  const check = slots.check.credentialId === credentialId;
  return chat || check ? { chat, check } : null;
}

export function keyFailuresOf({ credentials, slots, routines }: KeyFailuresInput): KeyFailure[] {
  const failures = credentials.flatMap((credential): KeyFailure[] => {
    if (credential.status === "ok") return [];
    const using = slotsUsing(credential.id, slots);
    if (using === null) return [];
    const { chat, check } = using;
    const paused = routines.filter(
      (routine) => routine.enabled && (routine.modelSlot === "chat" ? chat : check),
    );
    return [
      {
        credentialId: credential.id,
        provider: credential.provider,
        endpointName: credential.endpoint?.name ?? null,
        region: credential.region,
        reason: credential.status,
        since: credential.statusChangedAt,
        chat,
        check,
        pausedRoutines: paused.length,
        pausedBotIds: [...new Set(paused.map((routine) => routine.botId))],
      },
    ];
  });
  return failures.sort((a, b) => Number(b.chat) - Number(a.chat));
}

/** 这个 bot 受影响的失效（列表行显示暂停原因）：对话槽失效每个 bot 都停，否则只点名有 Routine 被暂停的 bot。 */
export function botKeyFailure(
  failures: readonly KeyFailure[] | null,
  botId: string,
): KeyFailure | null {
  if (failures === null) return null;
  return (
    chatKeyFailure(failures) ??
    failures.find((failure) => failure.pausedBotIds.includes(botId)) ??
    null
  );
}
