import type { AccountProvider } from "@sigo/accounts/contract";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Alert, AlertDescription, Button, Skeleton } from "../../ui/index.ts";
import { probeService, signInHref } from "./account-api.ts";
import { Brand, LaptopIcon, LockIcon } from "./account-chrome.tsx";
import { readAccountNotice, saveReturnPath, type AccountNotice } from "./account-session.ts";
import { MissingService } from "./account-states.tsx";
import { AppleMark, GitHubMark, GoogleMark } from "./brand-icons.tsx";
import { leaveApp } from "./page-location.ts";
import { selectedService } from "./service-choice.ts";
import { ServiceFooter, serviceProblemMessage } from "./service-switch.tsx";

// Sign-in page (WebPair board, route `/login`). After sign-in, returns to `returnPath` (original path from the guard) or falls back to "My computers".

export const PROVIDERS = {
  github: { label: "Continue with GitHub", icon: <GitHubMark />, variant: "primary" },
  google: { label: "Continue with Google", icon: <GoogleMark />, variant: "outline" },
  // Offered on Web when the service has Apple configured.
  apple: { label: "Continue with Apple", icon: <AppleMark />, variant: "outline" },
} as const satisfies Record<
  AccountProvider,
  { label: string; icon: ReactNode; variant: "primary" | "outline" }
>;

function SignInPage({
  service,
  notice,
  returnPath,
}: {
  service: URL;
  notice: AccountNotice | undefined;
  returnPath: string | undefined;
}) {
  const metadata = useQuery({
    queryKey: ["service-metadata", service.origin],
    queryFn: ({ signal }) => probeService(service, signal),
    retry: false,
  });
  const probe = metadata.data;
  return (
    <div className="flex min-h-dvh flex-col">
      <header data-layout="plain">
        <Brand />
      </header>
      <main data-layout="sign-in" className="flex w-full flex-1 flex-col gap-7">
        <div className="flex flex-col gap-2 text-center">
          <h1 className="m-0 text-headline font-semibold">Sign in to Sigo</h1>
          <p className="m-0 text-body-lg">
            After signing in, you can see every computer on your account and open a terminal to keep
            working.
          </p>
        </div>
        {notice === "account-deleted" && (
          <Alert role="status">
            <AlertDescription>
              Account deleted. Trusted devices on your computers can still access them; you can
              revoke them on each computer.
            </AlertDescription>
          </Alert>
        )}
        {notice === "sign-in-failed" && (
          <Alert variant="destructive">
            <AlertDescription>Sign-in did not complete. Please try again.</AlertDescription>
          </Alert>
        )}
        {probe && !probe.ok && (
          <Alert variant="destructive">
            <AlertDescription>{serviceProblemMessage(probe, service)}</AlertDescription>
          </Alert>
        )}
        <div className="flex flex-col gap-2">
          {metadata.isPending && <Skeleton className="h-10 w-full" />}
          {probe?.ok &&
            probe.metadata.providers.map((provider) => {
              const { label, icon, variant } = PROVIDERS[provider];
              return (
                <Button
                  key={provider}
                  type="button"
                  variant={variant}
                  size="large"
                  leftIcon={icon}
                  onClick={() => {
                    // OAuth leaves this origin and returns to Web home; save returnPath so guards restore it.
                    saveReturnPath(service, returnPath);
                    leaveApp(signInHref(service, provider));
                  }}
                >
                  {label}
                </Button>
              );
            })}
        </div>
        <ul className="m-0 flex list-none flex-col gap-2.5 border-t border-line pt-4 pl-0 text-body-sm text-fg-muted">
          <li className="flex gap-2.5">
            <LockIcon />
            Terminal content is end-to-end encrypted; the Relay and we cannot see it.
          </li>
          <li className="flex gap-2.5">
            <LaptopIcon className="mt-0.5 flex-none" />
            No computer yet? Install Sigo on a computer and sign in with the same account.
          </li>
        </ul>
      </main>
      <ServiceFooter service={service} />
    </div>
  );
}

const route = getRouteApi("/login");

/** Page for `/login`: notices arrive via history state and the original path arrives via the `redirect` search param. */
export function LoginPage() {
  const search = route.useSearch();
  const service = selectedService(search);
  const notice = useLocation({
    select: (location) => readAccountNotice(location.state.accountNotice),
  });
  if (!service) return <MissingService />;
  return <SignInPage service={service} notice={notice} returnPath={search.redirect} />;
}
