import { skipToken, useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { Check, Lock } from "lucide-react";
import type { ReactNode } from "react";

import { Alert, AlertDescription, Button, Skeleton } from "../../ui/index.ts";
import { accountSessionQuery } from "../account/account-session.ts";
import { SigoMark } from "../account/brand-icons.tsx";
import { officialService } from "../account/service-choice.ts";
import { LocalAccountLink } from "../environment/local-account-link.tsx";
import { useCompleteOnboarding, useLocalCore } from "../environment/use-local-environment.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import { linkText, DesktopSignIn } from "./desktop-account.tsx";
import { DesktopCoreCard } from "./desktop-core.tsx";
import { useDesktopAccount } from "./use-desktop.ts";

// DeskCoreMissing board: Desktop first-run onboarding. Step 1 handles the local core (connected status and
// "Change", or instructions to start one if not found). Step 2 handles sign-in; choosing "Not now" or
// clicking "Open workbench" after signing in marks onboarding complete so future launches open the workbench
// directly (core switching moves to settings). The completion flag lives in the local environment
// (`/api/onboarding`): whichever of Desktop or local browser completes it first suppresses it for both.
// The local browser has no Host: step 2 navigates to the login page for the selected Service, then links
// this computer to the Account here (shared component with Account and devices).

function StepMark({ done, index }: { done: boolean; index: number }) {
  return done ? (
    <span className="grid size-6 flex-none place-items-center rounded-capsule bg-status-done-dim text-status-done">
      <Check aria-hidden="true" className="size-3" strokeWidth={2.2} />
    </span>
  ) : (
    <span className="grid size-6 flex-none place-items-center rounded-capsule bg-fill-primary text-body-sm font-semibold text-fg-on-primary">
      {index}
    </span>
  );
}

function Step({
  done,
  index,
  last,
  label,
  children,
}: {
  done: boolean;
  index: number;
  last?: boolean;
  label: string;
  children: ReactNode;
}) {
  return (
    <li aria-label={label} className="flex gap-3.5">
      <span className="flex flex-col items-center">
        <StepMark done={done} index={index} />
        {!last && <span aria-hidden="true" className="my-1.5 w-px flex-1 bg-line-hair" />}
      </span>
      <div className={`flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5 ${last ? "" : "pb-7"}`}>
        {children}
      </div>
    </li>
  );
}

/** Step 1: shows the "Connected to local herdr-core" card, or instructions to start core and scan again. */
function CoreStep() {
  const core = useLocalCore();
  const reachable = core.data?.current.state === "reachable";
  return (
    <Step done={reachable} index={1} label="Local core">
      {core.isPending && <Skeleton className="h-15.5 w-full" />}
      {reachable && <DesktopCoreCard />}
      {(core.isError || (core.data && !reachable)) && (
        <section aria-label="Local core" className="flex flex-col gap-2 text-body">
          <h2 className="m-0 text-body-lg font-semibold">No local herdr-core found yet</h2>
          <p className="m-0 text-fg-muted">
            Sigo views terminals through herdr-core. Run <code>hc server start</code> in a terminal,
            then click "Scan again". You can also open the workbench now—it connects automatically
            once core starts.
          </p>
          <span>
            <Button
              type="button"
              size="small"
              variant="secondary"
              disabled={core.isFetching}
              onClick={() => void core.refetch()}
            >
              Scan again
            </Button>
          </span>
        </section>
      )}
    </Step>
  );
}

/** Local browser: current Account session; undefined when no Service is selected. */
function useBrowserAccount(service: URL | undefined) {
  const options = service && accountSessionQuery(service);
  return useQuery({
    queryKey: options?.queryKey ?? ["account", "none"],
    queryFn: options?.queryFn ?? skipToken,
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

/** Step 2 (local browser): navigate to sign in to the selected Service, or link this computer when signed in. */
function BrowserAccountStep({ service }: { service: URL | undefined }) {
  const session = useBrowserAccount(service);
  const navigate = useNavigate();
  const location = useLocation();
  const account = session.data;
  return (
    <Step done={Boolean(account)} index={2} last label="Sign in">
      {service && session.isPending && <Skeleton className="h-20 w-full" />}
      {service && account && (
        <section aria-label="Account" className="flex flex-col gap-2 text-body">
          <span className="text-body-lg font-semibold">Signed in as {account.user.email}</span>
          <LocalAccountLink service={service} />
        </section>
      )}
      {service && account === null && (
        <section aria-label="Account" className="flex flex-col items-start gap-2 text-body">
          <span className="text-fg-muted">
            Sign in and link this computer to your account so your phone and other browsers can open
            it through the Relay.
          </span>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void navigate({ to: "/login", search: { redirect: location.href } })}
          >
            Sign in
          </Button>
        </section>
      )}
      {(!service || session.isError) && (
        <p className="m-0 text-fg-muted">
          Account service is temporarily unavailable. You can use Sigo on this computer only for
          now.
        </p>
      )}
      <span className="flex items-start gap-2 text-body-sm text-fg-subtle">
        <Lock aria-hidden="true" className="mt-0.5 size-3.5 flex-none" />
        Terminal content is end-to-end encrypted; the Relay only forwards ciphertext.
      </span>
    </Step>
  );
}

/** Step 2 (desktop): sign in to use on your phone too, or show linked account status. */
function AccountStep() {
  const account = useDesktopAccount();
  const state = account.data;
  const signedIn = state?.kind === "signed_in";
  return (
    <Step done={signedIn} index={2} last label="Sign in">
      {account.isPending && <Skeleton className="h-20 w-full" />}
      {(state?.kind === "signed_out" || state?.kind === "signing_in") && (
        <DesktopSignIn state={state} />
      )}
      {state?.kind === "signed_in" && (
        <section aria-label="Account" className="flex flex-col gap-1 text-body">
          <span className="text-body-lg font-semibold">Signed in as {state.account.email}</span>
          <span className="text-fg-muted">{linkText(state)}</span>
        </section>
      )}
      {(account.isError || state?.kind === "unavailable") && (
        <p className="m-0 text-fg-muted">
          Account service is temporarily unavailable. You can use Sigo on this computer only for
          now.
        </p>
      )}
      <span className="flex items-start gap-2 text-body-sm text-fg-subtle">
        <Lock aria-hidden="true" className="mt-0.5 size-3.5 flex-none" />
        Terminal content is end-to-end encrypted; the Relay only forwards ciphertext.
      </span>
    </Step>
  );
}

export function DesktopWelcome() {
  const { host, service } = useWorkbench();
  const account = useDesktopAccount().data;
  const browserAccount = useBrowserAccount(host ? undefined : service).data;
  const complete = useCompleteOnboarding();
  const signedIn = account?.kind === "signed_in" ? account : undefined;
  const browserSignedIn = Boolean(browserAccount);
  return (
    <div className="min-h-dvh text-body">
      {/* Top 44px drag region when frameless (macOS desktop only). */}
      <div className="window-drag" aria-hidden="true" />
      <main
        data-layout="welcome"
        aria-labelledby="welcome-heading"
        className="mx-auto flex max-w-132 flex-col gap-8 px-6 pt-23 pb-8"
      >
        <div className="flex flex-col gap-2.5 [&_svg]:size-9">
          <SigoMark />
          <h1 id="welcome-heading" className="m-0 mt-2 text-headline font-semibold">
            Welcome to Sigo
          </h1>
          <p className="m-0 text-body-lg text-fg-muted">
            View terminals on this computer, and pick up from your phone when you leave.
          </p>
        </div>
        <ol aria-label="Get started" className="m-0 flex list-none flex-col p-0">
          <CoreStep />
          {host ? <AccountStep /> : <BrowserAccountStep service={service} />}
        </ol>
        {complete.isError && (
          <Alert variant="destructive">
            <AlertDescription>Could not save. Please try again.</AlertDescription>
          </Alert>
        )}
        <div className="flex items-center justify-between gap-4 border-t border-line-hair pt-4 text-body-sm">
          {signedIn || browserSignedIn ? (
            <Button
              type="button"
              variant="primary"
              disabled={complete.isPending}
              onClick={() => complete.mutate()}
            >
              Open workbench
            </Button>
          ) : (
            <Button
              type="button"
              variant="link"
              size="small"
              className="px-0 text-fg-muted"
              disabled={complete.isPending}
              onClick={() => complete.mutate()}
            >
              Not now, use on this computer only
            </Button>
          )}
          {signedIn && (
            <span className="text-fg-subtle">
              Server · {officialService?.host === signedIn.server ? "Official" : signedIn.server}
            </span>
          )}
        </div>
      </main>
    </div>
  );
}
