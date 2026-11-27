import { getRouteApi } from "@tanstack/react-router";

import { environmentKey } from "../../environment-api.ts";
import { MissingService } from "../account/account-states.tsx";
import { selectedService } from "../account/service-choice.ts";
import { resolveWorkbench, WorkbenchContext } from "./workbench-context.ts";
import { WorkbenchPage } from "./workbench-page.tsx";

const route = getRouteApi("/computers/$environmentId");

/**
 * 环境工作台路由的页面：从路由参数、router context 和根路由校验过的 `service` 求出这台电脑，交给工作台。
 * 换到另一台电脑时按电脑换 key 重新挂载（环境状态各自独立）；同一台电脑内换空间、终端只改 search，
 * 中继连接、侧栏折叠状态和焦点都保留。
 */
export function ComputerWorkbench() {
  const context = route.useRouteContext();
  const { environmentId } = route.useParams();
  const search = route.useSearch();
  const workbench =
    context.shell === "desktop"
      ? context.localEnvironmentId
        ? resolveWorkbench({
            shell: "desktop",
            localEnvironmentId: context.localEnvironmentId,
            environmentId,
          })
        : undefined
      : resolveWorkbench({ shell: "browser", service: selectedService(search), environmentId });
  // 桌面缺本机环境 id 时守卫已转到错误态，这里不会走到。
  if (!workbench) return context.shell === "desktop" ? null : <MissingService />;
  return (
    <WorkbenchContext value={workbench}>
      <WorkbenchPage key={environmentKey(workbench.client.target)} search={search} />
    </WorkbenchContext>
  );
}
