import { Alert } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";

import { sameUserFlowScope, userFlowScopeOf } from "@sigla/users/shell";

import { notify } from "../feedback/feedback";
import { mobileUserSession } from "../users/mobileUserSession";
import { mobileFavorites } from "./mobileFavorites";

export function useFavoriteSignOut(signOut: () => Promise<void>) {
  const { t } = useLingui();
  const mutation = useMutation({
    mutationFn: async ({
      scope,
      identity,
    }: {
      scope: ReturnType<typeof userFlowScopeOf>;
      identity: ReturnType<typeof mobileFavorites.snapshot>["identity"];
    }) => {
      if (!sameUserFlowScope(scope, userFlowScopeOf(mobileUserSession.snapshot()))) return;
      if (identity) await mobileFavorites.clear(identity);
      await signOut();
    },
    onError: (_error, variables) => {
      if (sameUserFlowScope(variables.scope, userFlowScopeOf(mobileUserSession.snapshot())))
        notify(t`Could not clear local favorites. You are still signed in. Try again.`, "error");
    },
  });
  return () => {
    if (mutation.isPending) return;
    const snapshot = mobileFavorites.snapshot();
    if (!snapshot.ready) {
      notify(t`Favorites are still loading. Try signing out again once loading finishes.`, "info");
      return;
    }
    const scope = userFlowScopeOf(mobileUserSession.snapshot());
    const proceed = () => mutation.mutate({ scope, identity: snapshot.identity });
    if (snapshot.pendingCount === 0 && !snapshot.storageFailed) proceed();
    else
      Alert.alert(
        t`Discard unsynced favorites?`,
        t`Signing out removes this user’s favorites and pending changes from this device. Cloud favorites stay saved. Changes already submitted may still complete.`,
        [
          { text: t`Cancel`, style: "cancel" },
          { text: t`Discard and sign out`, style: "destructive", onPress: proceed },
        ],
      );
  };
}
