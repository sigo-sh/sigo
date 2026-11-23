import { Text } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { asAddress } from "@sigla/shared-kernel";
import type { UserSessionErrorKind } from "@sigla/users";

import { Callout, Card, CopyableAddress } from "../../../../ui";
import { PROFILE_ERROR_COPY } from "./profileCopy";

/** 本人钱包地址（仅本人页面出现；完整 checksum 可复制）。 */
export function OwnWalletCard({ address }: { readonly address: string }) {
  const { t } = useLingui();
  return (
    <Card pad="row" className="gap-2">
      <Text className="text-label text-text-3">{t`Wallet`}</Text>
      <CopyableAddress address={asAddress(address)} testID="profile-wallet" />
      <Text className="text-caption text-text-3">{t`Only you can see this address here.`}</Text>
    </Card>
  );
}

/** 本机已退出、远端撤销未确认——如实说明残余风险，不复述成完全退出。 */
export function RemoteRevocationNotice() {
  const { t } = useLingui();
  return (
    <Callout tone="warning" testID="profile-signout-remote-unconfirmed" alert>
      {t`Signed out on this device. Sigla couldn’t confirm the server session was revoked, so it may stay valid until it’s revoked or expires.`}
    </Callout>
  );
}

export function ErrorCallout({ error }: { readonly error: UserSessionErrorKind | null }) {
  const { i18n } = useLingui();
  if (error === null) return null;
  return (
    <Callout tone="short" testID="profile-error" alert>
      {i18n._(PROFILE_ERROR_COPY[error])}
    </Callout>
  );
}
