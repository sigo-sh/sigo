import { getRouteApi, useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useState, useSyncExternalStore } from "react";

import { DesktopMissingService, MissingService } from "../account/account-states.tsx";
import { selectedService } from "../account/service-choice.ts";
import { SettingsDialog } from "../settings/settings-dialog.tsx";
import { terminalLink } from "../terminals/terminal-links.ts";
import { WindowSceneContext, WindowSceneHandoff } from "./window-scene.ts";
import { WorkbenchContext, workbenchForRoute } from "./workbench-context.ts";
import { spaceLink } from "./workbench-links.ts";
import { WorkbenchPage } from "./workbench-page.tsx";

const route = getRouteApi("/computers/$environmentId");

/** 电脑主区可以交替挂载，窗口意图和已发布场景的身份贯穿整个工作台路由。 */
export function ComputerWorkbench() {
  const context = route.useRouteContext();
  const { environmentId } = route.useParams();
  const search = route.useSearch();
  const router = useRouter();
  const [scene] = useState(() => new WindowSceneHandoff());
  const state = useSyncExternalStore(scene.subscribe, scene.snapshot);
  useLayoutEffect(() => {
    const stop = router.history.subscribe(({ location, action }) => {
      const state = scene.snapshot();
      const target = state.displayed;
      if (action.type === "PUSH" && target) {
        const { environmentId, coreId } = target.reference;
        const link = target.pane
          ? spaceLink(environmentId, coreId, target.pane.spaceId)
          : terminalLink(target.reference);
        if (router.buildLocation(link).href === location.href) return;
      }
      scene.cancel();
    });
    return () => {
      stop();
      scene.cancel();
    };
  }, [router, scene]);
  const displayed = state.displayed;
  const workbench = workbenchForRoute(
    context,
    selectedService(search),
    displayed?.reference.environmentId ?? environmentId,
  );
  if (!workbench) return context.host ? <DesktopMissingService /> : <MissingService />;
  return (
    <WindowSceneContext value={scene}>
      <WorkbenchContext value={workbench}>
        <WorkbenchPage
          search={
            displayed
              ? { core: displayed.reference.coreId, space: displayed.pane?.spaceId }
              : search
          }
        />
        <SettingsDialog />
      </WorkbenchContext>
    </WindowSceneContext>
  );
}
