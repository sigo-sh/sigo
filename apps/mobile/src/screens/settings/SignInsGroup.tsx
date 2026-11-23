import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useUserSession } from "@sigla/users";

import {
  userSessionMetadataOf,
  type UserSessionMetadata,
} from "../../platform/users/userSessionAccess";
import { useUserProfileEntryAvailable } from "../../platform/users/useUserProfileEntryAvailable";
import { SettingsGroup, SettingsRow } from "../../ui";
import { useComputerDevices } from "./account/useComputerDevices";

/**
 * Security 页 Sign-ins 组的「Signed-in computers」行（SIGLA-2071，承 SIGLA-1744 Devices 入口）：值 = 已登录电脑数。
 * 显隐沿用旧 Devices 行（设备页要求 profile 能力 + 用户会话）；无会话只给入口，设备页会引导登录。
 */
export function SignInsGroup() {
  const { t } = useLingui();
  const available = useUserProfileEntryAvailable();
  const userSession = useUserSession();
  if (!available) return null;
  const metadata = userSessionMetadataOf(userSession);
  return (
    <SettingsGroup
      caption={t`Sign-ins`}
      footer={t`Computers signed in to Sigla with this phone. Their trading keys are listed per account under Access.`}
    >
      {metadata === null ? <Row /> : <RowWithCount metadata={metadata} />}
    </SettingsGroup>
  );
}

function RowWithCount({ metadata }: { readonly metadata: UserSessionMetadata }) {
  const { list } = useComputerDevices(metadata);
  const signedIn = list.data?.filter((device) => device.state === "active").length;
  return <Row {...(signedIn === undefined ? {} : { value: String(signedIn) })} />;
}

function Row({ value }: { readonly value?: string }) {
  const { t } = useLingui();
  const router = useRouter();
  return (
    <SettingsRow
      label={t`Signed-in computers`}
      {...(value === undefined ? {} : { value })}
      chevron
      testID="devices-row"
      onPress={() => router.push("/profile/devices")}
    />
  );
}
