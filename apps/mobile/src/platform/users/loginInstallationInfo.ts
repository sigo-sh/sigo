import { Platform } from "react-native";
import Constants from "expo-constants";

import type { LoginInstallation } from "@sigla/users";

import { appInstallationId } from "../installation/appInstallation";

export async function loginInstallationInfo(): Promise<LoginInstallation> {
  return {
    installationId: await appInstallationId(),
    platform: Platform.OS === "ios" ? "ios" : "android",
    name:
      Constants.deviceName
        ?.replace(/[\p{Cc}\p{Cf}]/gu, "")
        .trim()
        .slice(0, 80) || (Platform.OS === "ios" ? "iOS device" : "Android device"),
    system: `${Platform.OS} ${Platform.Version}`,
  };
}
