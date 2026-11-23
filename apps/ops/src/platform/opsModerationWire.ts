/** 举报 / 申诉接口的附加线格式（SIGLA-2344）：名字字典与最近一次处置。 */
import type { DispositionKindWire } from "./opsApi";

/** 举报 / 申诉里 ID → 可读名字（服务端一并给出；查不到的不在字典里）。 */
export interface OpsNamesWire {
  users: Record<string, { displayName: string | null; username: string | null }>;
  groups: Record<string, { name: string; origin: "asset" | "outcome" | "user" }>;
  operators: Record<string, string>;
}

/** 这条举报最近一次处置（关单后的 Outcome、未结单的群 staff 处理）。 */
export interface ReportOutcomeWire {
  kind: DispositionKindWire;
  source: "operator" | "group_staff" | "system";
  actorId: string;
  expiresAt: string | null;
  createdAt: string;
}
