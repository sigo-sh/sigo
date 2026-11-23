/**
 * 运营角色在壳里的唯一出处（review B10）：角色高低比较 + 几条服务端规则的显示镜像。
 * 🔒 只是体验（藏按钮 / 改提示），权限以 `apps/server` 的用例判定为准（ADR-0283 §3）；
 * 服务端改了规则（如 reviewer 撤权上限），这里的镜像跟着改。
 */
import type { OperatorRole } from "./opsApi";

const ROLE_RANK: Record<OperatorRole, number> = { reviewer: 0, lead: 1, access_admin: 2 };

export function roleAtLeast(role: OperatorRole, minimum: OperatorRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

/** 服务端：reviewer 社交撤权最长 30 天，lead 及以上才能不设期限（`/reports/:id/actions`、`/users/:id/social-access`）。 */
export const REVIEWER_SUSPEND_MAX_DAYS = 30;

export function canSuspendIndefinitely(role: OperatorRole): boolean {
  return roleAtLeast(role, "lead");
}

/** 撤权期限的说明句（弹窗 / 侧栏共用，跟随上面的规则镜像）。 */
export function suspendLimitText(role: OperatorRole, self: "you" | "reviewers"): string {
  if (canSuspendIndefinitely(role))
    return "Only leads and access admins can suspend with no end date.";
  return self === "you"
    ? `You can suspend for up to ${String(REVIEWER_SUSPEND_MAX_DAYS)} days.`
    : `Reviewers can suspend for up to ${String(REVIEWER_SUSPEND_MAX_DAYS)} days. Ask a lead for longer.`;
}

export interface DurationOption {
  readonly key: string;
  readonly label: string;
  readonly seconds: number | null;
}

const DAY = 86_400;
const SUSPEND_DURATIONS: readonly DurationOption[] = [
  { key: "1d", label: "1 day", seconds: DAY },
  { key: "7d", label: "7 days", seconds: 7 * DAY },
  {
    key: "30d",
    label: `${String(REVIEWER_SUSPEND_MAX_DAYS)} days`,
    seconds: REVIEWER_SUSPEND_MAX_DAYS * DAY,
  },
  { key: "none", label: "No end date", seconds: null },
];

/** 社交撤权的期限档：reviewer 1 / 7 / 30 天，lead 及以上多一档 No end date（举报处置与用户页共用）。 */
export function suspendDurationsFor(role: OperatorRole): readonly DurationOption[] {
  return SUSPEND_DURATIONS.filter(
    (option) => option.seconds !== null || canSuspendIndefinitely(role),
  );
}
