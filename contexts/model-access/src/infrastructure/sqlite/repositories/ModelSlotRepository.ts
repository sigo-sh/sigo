import type { ModelSlot } from "@sigla/agent-tooling";
import { isoTime } from "@sigla/do-sqlite";

import type { ModelSlotChoice, ModelSlots } from "../../../domain/entities/modelCredential";
import type { RepositoryContext } from "./context";

type SlotRow = { slot: ModelSlot; credential_id: string; model_id: string };

/** `model_slots`（SIGLA-1986）：两行恒同时存在或同时不存在，`credential_id` 由外键守着不会指向已删凭证。 */
export class ModelSlotRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** null = 还没接模型。 */
  get(): ModelSlots | null {
    const rows = this.ctx.storage.sql
      .exec<SlotRow>("SELECT slot, credential_id, model_id FROM model_slots")
      .toArray();
    const chat = choiceOf(rows, "chat");
    const check = choiceOf(rows, "check");
    return chat === null || check === null ? null : { chat, check };
  }

  set(slots: ModelSlots): void {
    const at = isoTime(this.ctx.now());
    this.ctx.storage.transactionSync(() => {
      for (const slot of ["chat", "check"] as const) {
        this.ctx.storage.sql.exec(
          `INSERT INTO model_slots (slot, credential_id, model_id, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (slot) DO UPDATE SET
             credential_id = excluded.credential_id, model_id = excluded.model_id, updated_at = excluded.updated_at`,
          slot,
          slots[slot].credentialId,
          slots[slot].modelId,
          at,
        );
      }
    });
  }

  clear(): void {
    this.ctx.storage.sql.exec("DELETE FROM model_slots");
  }
}

function choiceOf(rows: readonly SlotRow[], slot: ModelSlot): ModelSlotChoice | null {
  const row = rows.find((item) => item.slot === slot);
  return row ? { credentialId: row.credential_id, modelId: row.model_id } : null;
}
