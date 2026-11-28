import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

import {
  accountSessionQuery,
  returnPathFor,
  returnPathSchema,
} from "../features/account/account-session.ts";
import { AccountLoadError } from "../features/account/account-states.tsx";
import { selectedService } from "../features/account/service-choice.ts";
import { LoginPage } from "../features/account/sign-in-page.tsx";
import { enforceShell } from "../features/environment/shell-guard.ts";

// 登录：`redirect` 是守卫带来的原地址，登录完成后回到那里；已登录时直接去。桌面在设置里登录，由壳守卫转到「账号与设备」。
const loginSearchSchema = z.object({
  redirect: returnPathSchema.optional().catch(undefined),
});

export const Route = createFileRoute("/login")({
  validateSearch: loginSearchSchema,
  beforeLoad: async ({ context, search }) => {
    enforceShell(Boolean(context.host), { page: "login" });
    const service = selectedService(search);
    if (!service) return;
    if (await context.queryClient.ensureQueryData(accountSessionQuery(service))) {
      const back = returnPathFor(service, search.redirect);
      throw back
        ? redirect({ href: back, replace: true })
        : redirect({ to: "/", search: {}, replace: true });
    }
  },
  errorComponent: AccountLoadError,
  component: LoginPage,
});
