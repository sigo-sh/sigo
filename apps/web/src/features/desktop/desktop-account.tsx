import { Alert, AlertDescription, Button } from "../../ui/index.ts";
import { officialService } from "../account/service-choice.ts";
import { PROVIDERS } from "../account/sign-in-page.tsx";
import type { DesktopAccountState } from "./desktop-workbench.ts";
import { useDesktopBridge } from "./use-desktop-bridge.ts";

// Desktop sign-in entry; copy matches step 2 of the DeskCoreMissing board. The account session stays in the main process; this component only displays status and triggers sign-in.

export function linkText(state: Extract<DesktopAccountState, { kind: "signed_in" }>) {
  switch (state.link) {
    case "linked":
      return "This computer now appears on all your devices.";
    case "quota_reached":
      return `Your account has reached its computer limit (${state.quota ?? "?"} / ${state.quota ?? "?"}). This computer was not linked. Phones and browsers don't use up a slot.`;
    case "environment_taken":
      return "This computer is already linked to another account.";
    case "failed":
      return "This computer is not linked to your account yet: could not reach the account service.";
  }
}

/** Signed-out or signing-in account section: provider buttons or browser sign-in status. */
export function DesktopSignIn({
  state,
}: {
  state: Extract<DesktopAccountState, { kind: "signed_out" | "signing_in" }>;
}) {
  const desktop = useDesktopBridge();
  if (state.kind === "signing_in")
    return (
      <section aria-label="Account" className="flex items-center gap-3 text-body">
        <span>Finish signing in in your browser…</span>
        <Button type="button" size="small" onClick={() => void desktop?.cancelSignIn()}>
          Cancel
        </Button>
      </section>
    );

  // When linked via `sigo login` while desktop is signed out, note that phones can still connect.
  const { linked } = state;
  return (
    <section aria-label="Account" className="flex flex-col gap-2 text-body">
      <span className="font-semibold">
        {linked ? "Linked to account; desktop signed out" : "Sign in to use it on your phone too"}
      </span>
      <span className="text-fg-muted">
        {linked
          ? `This computer is linked to an account on ${officialService?.host === linked.server ? "the official server" : linked.server}, so your phone can still connect. Sign in to the same account here to view My computers and add a phone.`
          : "After signing in, this computer appears on all your devices. No open ports or VPN setup needed."}
      </span>
      {state.failed && (
        <Alert variant="destructive">
          <AlertDescription>
            {state.failed === "sign_in_failed"
              ? "Sign-in did not complete. Please try again."
              : "Could not reach the account service. Check your network and try again."}
          </AlertDescription>
        </Alert>
      )}
      <div className="flex gap-2">
        {state.providers.map((provider) => {
          const { label, icon, variant } = PROVIDERS[provider];
          return (
            <Button
              key={provider}
              type="button"
              variant={variant}
              leftIcon={icon}
              onClick={() => void desktop?.signIn(provider)}
            >
              {label}
            </Button>
          );
        })}
      </div>
    </section>
  );
}
