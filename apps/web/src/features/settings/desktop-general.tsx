import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { Alert, AlertDescription, Skeleton, Switch } from "../../ui/index.ts";
import { DesktopCoreCard } from "../desktop/desktop-core.tsx";
import { desktopLoginItemSchema, type DesktopWorkbench } from "../desktop/desktop-workbench.ts";
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import { DesktopCompanion } from "./desktop-companion.tsx";

// "General" settings page (desktop and local browser). No dedicated board (DeskAppearance nav includes "General"):
// reuses Settings section headings and the switch row styling from "Require approval for new devices".

const loginItemKey = ["desktop-login-item"] as const;

async function readLoginItem(desktop: DesktopWorkbench | undefined) {
  const state = desktopLoginItemSchema.safeParse(await desktop?.loginItem.state());
  if (!state.success) throw new Error("Invalid login item state.");
  return state.data;
}

/** Launch-at-login toggle; refetches when sign-in or sign-out causes the main process to update it automatically. */
function useLoginItem() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  useEffect(
    () =>
      desktop?.onLoginItemChange(() => {
        void queryClient.invalidateQueries({ queryKey: loginItemKey });
      }),
    [desktop, queryClient],
  );
  return useQuery({
    queryKey: loginItemKey,
    queryFn: () => readLoginItem(desktop),
    enabled: Boolean(desktop),
    retry: false,
  });
}

function useSetLoginItem() {
  const desktop = useDesktopBridge();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (openAtLogin: boolean) => {
      const state = desktopLoginItemSchema.safeParse(await desktop?.loginItem.set(openAtLogin));
      if (!state.success) throw new Error("Invalid login item state.");
      return state.data;
    },
    onSuccess: (state) => queryClient.setQueryData(loginItemKey, state),
    onSettled: () => queryClient.invalidateQueries({ queryKey: loginItemKey }),
  });
}

/**
 * "General" page: launch Sigo in the background at login (desktop only) and local core (core card moved here from workbench).
 * Local browser has no Host: no launch-at-login toggle, and Companion status lives here (on desktop it is under "Account & devices").
 */
export function DesktopGeneral() {
  const desktop = useDesktopBridge();
  return (
    <>
      {desktop ? <LoginItemSection /> : <DesktopCompanion />}
      <DesktopCoreCard />
    </>
  );
}

function LoginItemSection() {
  const loginItem = useLoginItem();
  const setLoginItem = useSetLoginItem();
  return (
    <section aria-labelledby="startup-heading" className="flex flex-col gap-2.5">
      <h2 id="startup-heading" className="m-0 text-body font-semibold">
        Startup
      </h2>
      {loginItem.isPending && <Skeleton className="h-15.5 w-full" />}
      {loginItem.isError && (
        <Alert variant="destructive">
          <AlertDescription>Could not read launch-at-login setting.</AlertDescription>
        </Alert>
      )}
      {loginItem.data && (
        <div className="flex items-center gap-3.5 rounded-card border border-line px-4 py-3.5">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body-lg font-medium text-fg">
              Start Sigo in the background at login
            </span>
            <span className="text-body-sm text-fg-muted">
              Starts without opening a window so this computer stays online for your phone. Enabled
              by default after signing in.
            </span>
          </span>
          <Switch
            aria-label="Start Sigo in the background at login"
            checked={loginItem.data.openAtLogin}
            disabled={setLoginItem.isPending}
            onCheckedChange={(checked) => setLoginItem.mutate(checked)}
          />
        </div>
      )}
      {setLoginItem.isError && (
        <Alert variant="destructive">
          <AlertDescription>Failed to update setting. Please try again.</AlertDescription>
        </Alert>
      )}
    </section>
  );
}
