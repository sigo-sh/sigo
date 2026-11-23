/**
 * 运营台外壳（照 `web-ops-sidebar` / `web-ops-identity` / `web-ops-unavailable` 稿，SIGLA-2344）：
 * 身份由 `shell/AuthGate` 先解析（登录 / TOTP 注册 / 无权限），这里只装配左侧栏 + URL 路由。
 * 每页与详情都能直链打开；入口可见性只是体验，权限以服务端用例为准。
 */
import { BindingsPage } from "./pages/auto-groups/BindingsPage";
import { PlatformListsPage } from "./pages/auto-groups/PlatformListsPage";
import { TemplatesPage } from "./pages/auto-groups/TemplatesPage";
import { AuditPage } from "./pages/logs/AuditPage";
import { OperatorsPage } from "./pages/operators/OperatorsPage";
import { GroupDetailPage, VirtualGroupPage } from "./pages/people/GroupDetailPage";
import { GroupsPage } from "./pages/people/GroupsPage";
import { UsersPage } from "./pages/people/UsersPage";
import { AppealDetailPage } from "./pages/reports/AppealDetailPage";
import { AppealsPage } from "./pages/reports/AppealsPage";
import { ReportDetailPage } from "./pages/reports/ReportDetailPage";
import { ReportsPage } from "./pages/reports/ReportsPage";
import { useAppealQueue, useReportQueue } from "./pages/reports/useModeration";
import type { OpsMeWire } from "./platform/opsApi";
import { opsPageAllowed } from "./platform/opsNav";
import { matchOpsRoute, useOpsPath, type OpsRoute } from "./platform/opsRouter";
import { OpsEmpty } from "./shell/OpsEmpty";
import { OpsIcon } from "./shell/OpsIcon";
import { OpsPageFrame } from "./shell/OpsPageFrame";
import { OpsSidebar } from "./shell/OpsSidebar";

/** 侧栏的高亮键：详情页归到所属列表；登录 / 注册页不在侧栏里。 */
function activeKeyOf(route: OpsRoute) {
  if (route.page === "report") return "reports" as const;
  if (route.page === "appeal") return "appeals" as const;
  if (route.page === "user") return "users" as const;
  if (route.page === "group" || route.page === "virtual-group") return "groups" as const;
  if (route.page === "login" || route.page === "enroll" || route.page === "not-found") return null;
  return route.page;
}

export function OpsShell({ operator }: { readonly operator: OpsMeWire }) {
  const route = matchOpsRoute(useOpsPath());
  const openReports = useReportQueue("open");
  const openAppeals = useAppealQueue("open");
  const active = activeKeyOf(route);
  return (
    <div className="bg-background text-foreground flex h-screen tabular-nums">
      <OpsSidebar
        role={operator.role}
        active={active}
        network={operator.network}
        host={window.location.host}
        counts={{
          ...(openReports.data === undefined ? {} : { reports: openReports.data.total }),
          ...(openAppeals.data === undefined ? {} : { appeals: openAppeals.data.total }),
        }}
      />
      {/* Operators 页自己画「只有权限管理员」的无权空态（照稿）；其余页走通用无权页。 */}
      {active !== null && active !== "operators" && !opsPageAllowed(operator.role, active) ? (
        <OpsPageFrame operator={operator} title="No access">
          <OpsEmpty
            icon={<OpsIcon name="lock" size={20} />}
            title="You don’t have access to this page"
            body="Your role doesn’t include it. Ask an access admin if you need it."
          />
        </OpsPageFrame>
      ) : (
        <OpsRoutePage route={route} operator={operator} />
      )}
    </div>
  );
}

function OpsRoutePage({
  route,
  operator,
}: {
  readonly route: OpsRoute;
  readonly operator: OpsMeWire;
}) {
  switch (route.page) {
    case "reports":
      return <ReportsPage self={operator} />;
    case "report":
      return <ReportDetailPage key={route.reportId} reportId={route.reportId} self={operator} />;
    case "appeals":
      return <AppealsPage self={operator} />;
    case "appeal":
      return <AppealDetailPage key={route.appealId} appealId={route.appealId} self={operator} />;
    case "users":
      return <UsersPage self={operator} userId={null} />;
    case "user":
      return <UsersPage self={operator} userId={route.userId} />;
    case "groups":
      return <GroupsPage self={operator} />;
    case "group":
      return <GroupDetailPage key={route.groupId} self={operator} groupId={route.groupId} />;
    case "virtual-group":
      return <VirtualGroupPage key={route.groupKey} self={operator} groupKey={route.groupKey} />;
    case "bindings":
      return <BindingsPage self={operator} />;
    case "templates":
      return <TemplatesPage self={operator} />;
    case "lists":
      return <PlatformListsPage self={operator} />;
    case "operators":
      return <OperatorsPage self={operator} />;
    case "audit":
      return <AuditPage self={operator} />;
    // 登录 / TOTP 注册由 AuthGate 在进壳前处理，这里不会走到。
    case "login":
    case "enroll":
      return null;
    case "not-found":
      return (
        <OpsPageFrame operator={operator} title="Not found">
          <OpsEmpty
            icon={<OpsIcon name="info" size={20} />}
            title="This page doesn’t exist"
            body="Check the link, or pick a page from the sidebar."
          />
        </OpsPageFrame>
      );
  }
}
