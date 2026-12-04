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

// Sign-in: `redirect` holds the original path supplied by the guard so sign-in returns there (or navigates immediately if already signed in). Desktop signs in via Settings, redirected by the shell guard to Account & Devices.
const loginSearchSchema = z.object({
  redirect: returnPathSchema.optional().catch(undefined),
});

export const Route = createFileRoute("/login")({
  validateSearch: loginSearchSchema,
  beforeLoad: async ({ context, search }) => {
    enforceShell(context);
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
