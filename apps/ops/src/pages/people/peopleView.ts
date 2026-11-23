/**
 * 用户与群页的展示派生（照 `web-ops-users` / `web-ops-groups` / `web-ops-group` 稿，SIGLA-2345）：
 * 生命周期 / 标识 / 处置文案。只做格式化，判定都在服务端；时间、名字、群审计的共用格式化在 `platform/`。
 */
import type {
  DispositionWire,
  OpsGroupLabel,
  OpsGroupLifecycle,
  OpsGroupOrigin,
} from "../../platform/opsApi";
import { spanOf } from "../../platform/opsTime";

// ── 处置记录 ───────────────────────────────────────────────────────────────────────────────────────

const DISPOSITION_LABEL: Record<DispositionWire["kind"], string> = {
  message_remove: "Message removed",
  message_hold: "Message held",
  member_timeout: "Timed out",
  member_kick: "Removed from group",
  member_ban: "Banned from group",
  social_suspend: "Social access suspended",
};

export function dispositionTitleOf(disposition: DispositionWire): string {
  const base = DISPOSITION_LABEL[disposition.kind];
  if (disposition.kind === "member_timeout" && disposition.expiresAt !== null)
    return `${base} · ${spanOf(disposition.createdAt, disposition.expiresAt)}`;
  if (disposition.kind === "social_suspend")
    return disposition.expiresAt === null
      ? `${base} · no end date`
      : `${base} · ${spanOf(disposition.createdAt, disposition.expiresAt)}`;
  return base;
}

export type Tone = "muted" | "warn" | "bad" | "ok";

/** 处置状态：被撤销 / 申诉中 / 生效中 / 已结束 / 已完成。 */
export function dispositionStatusOf(
  disposition: DispositionWire & { appealStatus: string | null },
  nowMs: number,
): { readonly label: string; readonly tone: Tone } {
  if (disposition.revokedAt !== null)
    return disposition.falsePositive
      ? { label: "Overturned", tone: "muted" }
      : { label: "Lifted", tone: "muted" };
  if (disposition.appealStatus === "open") return { label: "Appealed", tone: "warn" };
  const lasting = disposition.kind === "member_timeout" || disposition.kind === "social_suspend";
  if (lasting && (disposition.expiresAt === null || Date.parse(disposition.expiresAt) > nowMs))
    return { label: "Active", tone: "bad" };
  if (lasting) return { label: "Ended", tone: "muted" };
  if (disposition.kind === "member_ban") return { label: "Active", tone: "bad" };
  return { label: "Done", tone: "muted" };
}

// ── 群 ──────────────────────────────────────────────────────────────────────────────────────────────

export function labelsOf(group: {
  readonly official: boolean;
  readonly scam: boolean;
  readonly impersonation: boolean;
}): OpsGroupLabel[] {
  return (["official", "scam", "impersonation"] as const).filter((label) => group[label]);
}

export function originLabelOf(origin: OpsGroupOrigin, officialGroup: boolean): string {
  if (officialGroup) return "Created by Sigla · official";
  if (origin === "asset") return "Asset auto group";
  if (origin === "outcome") return "Outcome auto group";
  return "Self-built";
}

export function visibilityLabelOf(visibility: "public" | "private"): string {
  return visibility === "public" ? "Public" : "Private";
}

export type GroupStatus = OpsGroupLifecycle | "taken_down";

export const STATUS_LABEL: Record<GroupStatus, string> = {
  virtual: "Virtual",
  active: "Active",
  archived: "Archived",
  deleted: "Deleted",
  taken_down: "Taken down",
};

export function statusOf(lifecycle: OpsGroupLifecycle, takenDown: boolean): GroupStatus {
  return takenDown && lifecycle === "archived" ? "taken_down" : lifecycle;
}

export function statusTone(status: GroupStatus): Tone {
  if (status === "active") return "ok";
  if (status === "taken_down") return "bad";
  return "muted";
}
