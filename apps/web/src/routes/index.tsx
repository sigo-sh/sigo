import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

import {
  accountEnvironmentsQuery,
  requireAccount,
  withAccountSession,
} from "../features/account/account-session.ts";
import { AccountLoadError } from "../features/account/account-states.tsx";
import { selectedService } from "../features/account/service-choice.ts";
import { ComputersHome } from "../features/computers/computers-home.tsx";

// 「我的电脑」：浏览器未登录时去登录页。桌面没有这一页，直接打开本机的工作台。
// `view` 是过渡字段：桌面的设置入口和验收仍写 `/?view=…`，这里原样带到本机工作台；SIGO-124 改成
// `/settings/$section` 后删除。
const homeSearchSchema = z.object({
  view: z.enum(["general", "appearance", "account"]).optional().catch(undefined),
});

export const Route = createFileRoute("/")({
  validateSearch: homeSearchSchema,
  beforeLoad: async ({ context, location, search }) => {
    if (context.shell === "desktop") {
      if (!context.localEnvironmentId) throw new Error("Missing local environment id.");
      throw redirect({
        to: "/computers/$environmentId",
        params: { environmentId: context.localEnvironmentId },
        search: search.view ? { view: search.view } : {},
        replace: true,
      });
    }
    const service = selectedService(search);
    await requireAccount({ queryClient: context.queryClient, service, location });
  },
  loaderDeps: ({ search }) => ({ service: search.service }),
  loader: async ({ context: { queryClient }, deps, location }) => {
    const service = selectedService(deps);
    if (!service) return;
    await withAccountSession({ queryClient, service, location }, () =>
      queryClient.ensureQueryData(accountEnvironmentsQuery(service)),
    );
  },
  errorComponent: AccountLoadError,
  component: ComputersHome,
});
