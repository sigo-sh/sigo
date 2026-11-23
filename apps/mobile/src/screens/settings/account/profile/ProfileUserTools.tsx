import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";

import { importGuestFavorites } from "../../../../platform/favorites/mobileFavorites";
import { useUserFavorites } from "../../../../platform/favorites/useUserFavorites";
import { notify } from "../../../../platform/feedback/feedback";
import { Button, Callout } from "../../../../ui";

export function ProfileUserTools() {
  const { t } = useLingui();
  const router = useRouter();
  const favorites = useUserFavorites();
  const importing = useMutation({
    mutationFn: importGuestFavorites,
    onError: () => notify(t`Could not save favorites on this device. Try again.`, "error"),
  });
  return (
    <View className="gap-2">
      {favorites.pendingCount > 0 && (
        <Callout tone="info">{t`Favorite changes are waiting to sync. They stay on this device until your session and connection are available.`}</Callout>
      )}
      {favorites.storageFailed && (
        <Callout
          tone="warning"
          alert
        >{t`Could not save favorites on this device. Keep the app open and try syncing again.`}</Callout>
      )}
      <Button
        testID="profile-import-favorites"
        variant="secondary"
        full
        loading={importing.isPending}
        disabled={!favorites.ready || favorites.identity === null}
        onPress={() => importing.mutate()}
      >{t`Import this device’s local favorites`}</Button>
      <Button
        testID="profile-login-devices"
        variant="secondary"
        full
        onPress={() => router.push("/profile/devices")}
      >{t`Devices`}</Button>
    </View>
  );
}
