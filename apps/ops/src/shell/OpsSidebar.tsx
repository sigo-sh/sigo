/**
 * 运营台侧栏（照 `web-ops-sidebar` 稿，SIGLA-2344；ADR-0283 §5）：入口按角色裁剪，看不到的直接隐藏（不做禁用态）。
 * reviewer：Reports / Appeals / Users / Audit；lead 再加 Groups / Auto groups（Bindings · Templates）/ Platform lists；
 * access_admin 再加 Operators。底部标网络。角色裁剪只是体验，权限以服务端用例为准。
 */
import { cn } from "@sigla/uikit";

import type { OperatorRole } from "../platform/opsApi";
import { OPS_NAV_SECTIONS, type OpsNavKey } from "../platform/opsNav";
import { roleAtLeast } from "../platform/opsRoles";
import { OpsIcon, type OpsIconName } from "./OpsIcon";
import { OpsLink } from "./OpsLink";

export function OpsSidebar({
  role,
  active,
  network,
  host,
  counts,
}: {
  readonly role: OperatorRole;
  readonly active: OpsNavKey | null;
  /** 网络 = `auth/me` 的部署事实；主机名只用于底部展示。 */
  readonly network: "mainnet" | "testnet";
  readonly host: string;
  /** 入口旁的计数（Open 举报 / 申诉）；没有 = 不显示。 */
  readonly counts: Partial<Record<OpsNavKey, number>>;
}) {
  const sections = OPS_NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.items.filter((item) => roleAtLeast(role, item.min)),
  })).filter((section) => section.items.length > 0);
  return (
    <aside className="flex h-screen w-56 shrink-0 flex-col p-2" aria-label="Ops navigation">
      <div className="mb-2 flex h-10 items-center gap-2 px-2.5">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <rect
            x="3"
            y="14"
            width="18"
            height="4"
            rx="2"
            className="fill-info"
            transform="skewX(-14)"
          />
          <rect
            x="5"
            y="8"
            width="14"
            height="4"
            rx="2"
            className="fill-info"
            opacity="0.7"
            transform="skewX(-14)"
          />
          <rect
            x="7"
            y="2"
            width="10"
            height="4"
            rx="2"
            className="fill-info"
            opacity="0.45"
            transform="skewX(-14)"
          />
        </svg>
        <span className="text-body font-semibold">Sigla Ops</span>
      </div>
      <nav aria-label="Ops" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        {sections.map((section, index) => (
          <div key={section.label ?? `section-${String(index)}`} className="flex flex-col gap-0.5">
            {section.label !== null && (
              <span className="text-caption text-muted-foreground px-2.5 pt-3 pb-1 font-medium">
                {section.label}
              </span>
            )}
            {section.items.map((item) => {
              const on = item.key === active;
              const count = counts[item.key];
              return (
                <OpsLink
                  key={item.key}
                  href={item.href}
                  aria-current={on ? "page" : undefined}
                  className={cn(
                    "text-body min-h-row rounded-control hover:bg-fill relative flex items-center gap-2 px-2.5",
                    on ? "bg-fill text-foreground font-medium" : "text-muted-foreground",
                  )}
                >
                  {on && (
                    <span
                      aria-hidden="true"
                      className="bg-primary absolute top-[9px] bottom-[9px] left-0 w-0.5 rounded-full"
                    />
                  )}
                  <OpsIcon name={item.key satisfies OpsIconName} className="shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {count !== undefined && count > 0 && (
                    <span className="text-caption text-muted-foreground font-mono">{count}</span>
                  )}
                </OpsLink>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="flex items-center gap-1.5 px-2.5 pt-2 pb-1" data-testid="ops-network">
        <span
          aria-hidden="true"
          className={cn(
            "size-1.5 rounded-full",
            network === "mainnet" ? "bg-success" : "bg-warning",
          )}
        />
        <span className="text-caption text-muted-foreground">
          {network === "mainnet" ? "Mainnet" : "Testnet"} · {host}
        </span>
      </div>
    </aside>
  );
}
