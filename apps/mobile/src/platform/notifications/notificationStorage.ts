import { getItemAsync, setItemAsync, WHEN_UNLOCKED_THIS_DEVICE_ONLY } from "expo-secure-store";

import { appInstallationId } from "../installation/appInstallation";
import { NotificationInstallation } from "./installation";

const KEY = "sigla.notifications.v1";
const options = { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export const notificationInstallation = new NotificationInstallation({
  read: () => getItemAsync(KEY, options),
  write: (value) => setItemAsync(KEY, value, options),
  installationId: appInstallationId,
});
