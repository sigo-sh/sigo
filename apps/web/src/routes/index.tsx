import { isRelayId } from "@sigo/relay/contract";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import {
  accountEnvironmentsQuery,
  requireAccount,
  withAccountSession,
} from "../features/account/account-session.ts";
import { selectedService } from "../features/account/service-choice.ts";
import { ComputersHome, ComputersHomeError } from "../features/computers/computers-home.tsx";
import { isLegacyHome } from "../features/computers/legacy-home.ts";

// 「我的电脑」：浏览器未登录时去登录页。expand 阶段兼容旧的 `?remote=` 环境页和桌面工作台（见 legacy-home.ts）。
const homeSearchSchema = z.object({
  remote: z.string().refine(isRelayId).optional().catch(undefined),
});

export const Route = createFileRoute("/")({
  validateSearch: homeSearchSchema,
  beforeLoad: async ({ context, location, search }) => {
    if (isLegacyHome(context.shell, search)) return;
    const service = selectedService(search);
    await requireAccount({ queryClient: context.queryClient, service, location });
  },
  loaderDeps: ({ search }) => ({ search }),
  loader: async ({ context: { shell, queryClient }, deps: { search }, location }) => {
    const service = selectedService(search);
    if (isLegacyHome(shell, search) || !service) return;
    await withAccountSession({ queryClient, service, location }, () =>
      queryClient.ensureQueryData(accountEnvironmentsQuery(service)),
    );
  },
  errorComponent: ComputersHomeError,
  component: ComputersHome,
});
