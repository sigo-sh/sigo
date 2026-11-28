import { getRouteApi } from "@tanstack/react-router";

import type { RouterContext } from "../../router.tsx";
import { MissingService } from "../account/account-states.tsx";
import { selectedService } from "../account/service-choice.ts";
import { WorkbenchContext, workbenchForRoute } from "../workbench/workbench-context.ts";
import type { SettingsSearch, SettingsSection } from "./settings-links.ts";
import { SettingsShell } from "./settings-shell.tsx";

const settingsRoute = getRouteApi("/settings/$section");
const devicesRoute = getRouteApi("/devices");

/**
 * 设置整页：壳和电脑都从 router context 与 search 求出。电脑取 search 里的 `computer`（进入设置前所在的电脑），
 * 桌面没带时用本机；有电脑时设备那一节经 WorkbenchContext 找到它。
 */
function SettingsPage({
  section,
  context,
  search,
}: {
  section: SettingsSection;
  context: RouterContext;
  search: SettingsSearch & { service?: string | undefined };
}) {
  const desktop = Boolean(context.host);
  const service = desktop ? undefined : selectedService(search);
  if (!context.local && !service) return <MissingService />;
  const environmentId = search.computer ?? context.local?.environmentId;
  const workbench = environmentId ? workbenchForRoute(context, service, environmentId) : undefined;
  const shell = (
    <SettingsShell
      section={section}
      platform={desktop ? "desktop" : "web"}
      search={search}
      environmentId={environmentId}
      {...(service && { service })}
    />
  );
  return workbench ? <WorkbenchContext value={workbench}>{shell}</WorkbenchContext> : shell;
}

/** `/settings/$section` 的页面。 */
export function SettingsRoutePage() {
  const { section, ...context } = settingsRoute.useRouteContext();
  return <SettingsPage section={section} context={context} search={settingsRoute.useSearch()} />;
}

/** `/devices` 的页面：浏览器的「账号与设备」。 */
export function DevicesRoutePage() {
  return (
    <SettingsPage
      section="account"
      context={devicesRoute.useRouteContext()}
      search={devicesRoute.useSearch()}
    />
  );
}
