/**
 * 运营台导航表（SIGLA-2344，ADR-0283 §5）：入口、最低角色与路径。侧栏裁剪与直链守卫共用；只是体验，权限以服务端为准。
 */
import type { OperatorRole } from "./opsApi";
import { roleAtLeast } from "./opsRoles";
import { opsPaths, type OpsRoute } from "./opsRouter";

export type OpsNavKey = Extract<
  OpsRoute["page"],
  | "reports"
  | "appeals"
  | "users"
  | "groups"
  | "bindings"
  | "templates"
  | "lists"
  | "operators"
  | "audit"
>;

interface NavItem {
  readonly key: OpsNavKey;
  readonly label: string;
  readonly min: OperatorRole;
  readonly href: string;
}

export const OPS_NAV_SECTIONS: readonly {
  readonly label: string | null;
  readonly items: readonly NavItem[];
}[] = [
  {
    label: null,
    items: [
      { key: "reports", label: "Reports", min: "reviewer", href: opsPaths.reports },
      { key: "appeals", label: "Appeals", min: "reviewer", href: opsPaths.appeals },
    ],
  },
  {
    label: null,
    items: [
      { key: "users", label: "Users", min: "reviewer", href: opsPaths.users },
      { key: "groups", label: "Groups", min: "lead", href: opsPaths.groups },
    ],
  },
  {
    label: "Auto groups",
    items: [
      { key: "bindings", label: "Bindings", min: "lead", href: opsPaths.bindings },
      { key: "templates", label: "Templates", min: "lead", href: opsPaths.templates },
    ],
  },
  {
    label: null,
    items: [
      { key: "lists", label: "Platform lists", min: "lead", href: opsPaths.lists },
      { key: "operators", label: "Operators", min: "access_admin", href: opsPaths.operators },
      { key: "audit", label: "Audit", min: "reviewer", href: opsPaths.audit },
    ],
  },
];

/** 某角色能不能进某页（侧栏裁剪与直链守卫共用）。 */
export function opsPageAllowed(role: OperatorRole, page: OpsNavKey): boolean {
  const item = OPS_NAV_SECTIONS.flatMap((section) => section.items).find(
    (entry) => entry.key === page,
  );
  return item === undefined || roleAtLeast(role, item.min);
}
