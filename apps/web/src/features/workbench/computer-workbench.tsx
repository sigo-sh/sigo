import { getRouteApi } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { DesktopMissingService, MissingService } from "../account/account-states.tsx";
import { selectedService } from "../account/service-choice.ts";
import { registerLocalWindow } from "../environment/local-projection-streams.ts";
import { SettingsDialog } from "../settings/settings-dialog.tsx";
import { useWindowHistory } from "./use-window-history.ts";
import { WindowSceneContext, WindowSceneHandoff } from "./window-scene.ts";
import { WorkbenchContext, workbenchForRoute } from "./workbench-context.ts";
import { WorkbenchOverlaysProvider } from "./workbench-overlays.tsx";
import { WorkbenchPage } from "./workbench-page.tsx";

const route = getRouteApi("/computers/$environmentId");

/** 电脑主区可以交替挂载，窗口意图和已发布场景的身份贯穿整个工作台路由。 */
export function ComputerWorkbench() {
  const context = route.useRouteContext();
  const { environmentId } = route.useParams();
  const search = route.useSearch();
  const localBrowser = !!context.local && !context.host;
  useEffect(() => (localBrowser ? registerLocalWindow() : undefined), [localBrowser]);
  const [scene] = useState(() => new WindowSceneHandoff());
  const initial = useWindowHistory(scene);
  const workbench = workbenchForRoute(context, selectedService(search), environmentId);
  if (!workbench) return context.host ? <DesktopMissingService /> : <MissingService />;
  return (
    <WindowSceneContext value={scene}>
      <WorkbenchContext value={workbench}>
        <WorkbenchOverlaysProvider>
          <WorkbenchPage initial={initial} search={search} />
          <SettingsDialog />
        </WorkbenchOverlaysProvider>
      </WorkbenchContext>
    </WindowSceneContext>
  );
}
