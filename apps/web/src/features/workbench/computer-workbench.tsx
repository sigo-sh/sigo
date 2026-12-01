import { getRouteApi, useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useState, useSyncExternalStore } from "react";

import { DesktopMissingService, MissingService } from "../account/account-states.tsx";
import { selectedService } from "../account/service-choice.ts";
import { SettingsDialog } from "../settings/settings-dialog.tsx";
import {
  sceneLink,
  sceneLocation,
  WindowSceneContext,
  WindowSceneHandoff,
} from "./window-scene.ts";
import { WorkbenchContext, workbenchForRoute } from "./workbench-context.ts";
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
        const link = sceneLink(target);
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
    displayed ? sceneLocation(displayed).environmentId : environmentId,
  );
  if (!workbench) return context.host ? <DesktopMissingService /> : <MissingService />;
  return (
    <WindowSceneContext value={scene}>
      <WorkbenchContext value={workbench}>
        <WorkbenchPage
          search={
            displayed
              ? {
                  core: sceneLocation(displayed).coreId,
                  space: displayed.kind === "workspace" ? displayed.spaceId : undefined,
                }
              : search
          }
        />
        <SettingsDialog />
      </WorkbenchContext>
    </WindowSceneContext>
  );
}
