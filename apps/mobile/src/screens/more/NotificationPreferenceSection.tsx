import { useLingui } from "@lingui/react/macro";

import { asAddress, shortenAddress } from "@sigla/shared-kernel";

import { useSavedAccounts } from "../../platform/auth/useActiveSavedAccount";
import type { PushKind } from "../../platform/notifications/installation";
import { useNotificationSettings } from "../../platform/notifications/useNotificationSettings";
import { SettingsGroup, SettingsRow, Toggle } from "../../ui";
import { SessionSignedOutNotice } from "../settings/account/SessionSignedOutNotice";
import { DmPushPreviewRow } from "./DmPushPreviewRow";

export function NotificationPreferenceSection() {
  const { t } = useLingui();
  const settings = useNotificationSettings();
  const { accounts } = useSavedAccounts();
  const { installation, toggle, turnOffAccount } = settings;
  const pending = !installation.loaded || toggle.isPending || turnOffAccount.isPending;
  const row = (
    kind: PushKind,
    label: string,
    description: string,
    testID: string,
    last = false,
  ) => {
    const on = settings.subscribed(kind);
    const sub = settings.statusFailed
      ? t`Notification connection needs attention. Reopen the app when connected.`
      : toggle.isPending && toggle.variables?.kind === kind
        ? t`Updating this device…`
        : !settings.available(kind)
          ? t`Not available in this build or network.`
          : !settings.canSubscribe && !on
            ? t`Sign in to Sigla with this wallet to enable notifications.`
            : description;
    return (
      <SettingsRow
        label={label}
        sub={sub}
        last={last}
        testID={`${testID}-row`}
        control={
          <Toggle
            on={on}
            onChange={(next) => toggle.mutate({ kind, on: next })}
            accessibilityLabel={label}
            testID={`${testID}-toggle`}
            disabled={pending || (!on && (!settings.available(kind) || !settings.canSubscribe))}
          />
        }
      />
    );
  };
  const kindLabels: Record<PushKind, string> = {
    fills: t`Fills`,
    bot: t`Bot`,
    sign: t`Sign requests`,
    dm: t`Messages`,
    dm_request: t`Message requests`,
    group_mention: t`Group mentions`,
    group_reply: t`Group replies`,
    group_digest: t`Group message digests`,
  };
  const kindLabel = (kind: PushKind) => kindLabels[kind];
  return (
    <>
      <SessionSignedOutNotice
        reason={settings.signedOutNotice}
        onSignIn={settings.signIn}
        testID="notification-signed-out-notice"
        className="mb-4"
      />
      <SettingsGroup title={t`This account`}>
        {row(
          "fills",
          t`Fill notifications`,
          t`Silent alerts for this wallet, including trades made outside Sigla.`,
          "fill-notifications",
        )}
        {row(
          "bot",
          t`Bot notifications`,
          t`Alerts from your bots: event type and coin only.`,
          "bot-notifications",
          true,
        )}
      </SettingsGroup>
      <SettingsGroup title={t`Messages`}>
        {row(
          "dm",
          t`Direct messages`,
          t`New messages from people you chat with. Muted chats stay quiet.`,
          "dm-notifications",
        )}
        {row(
          "dm_request",
          t`Message requests`,
          t`Quietly list requests from people you don’t follow. No sound or banner.`,
          "dm-request-notifications",
        )}
        {row(
          "group_mention",
          t`Group mentions`,
          t`When someone @mentions you in a group. Follows each group’s notification setting.`,
          "group-mention-notifications",
        )}
        {row(
          "group_reply",
          t`Group replies`,
          t`When someone replies to your message in a group.`,
          "group-reply-notifications",
        )}
        {row(
          "group_digest",
          t`Private group digests`,
          t`A digest of new messages in private groups set to all messages.`,
          "group-digest-notifications",
        )}
        <DmPushPreviewRow last />
      </SettingsGroup>
      {settings.otherAccounts.length > 0 && (
        <SettingsGroup title={t`Other accounts on this device`}>
          {settings.otherAccounts.map((item, index) => {
            const name =
              accounts.find((saved) => saved.address.toLowerCase() === item.walletAddress)
                ?.nickname ?? shortenAddress(asAddress(item.walletAddress));
            return (
              <SettingsRow
                key={item.walletAddress}
                label={name}
                sub={item.kinds.map(kindLabel).join(" · ")}
                last={index === settings.otherAccounts.length - 1}
                testID={`notification-account-${item.walletAddress}`}
                control={
                  <Toggle
                    on
                    onChange={() => turnOffAccount.mutate(item.walletAddress)}
                    accessibilityLabel={name}
                    testID={`notification-account-toggle-${item.walletAddress}`}
                    disabled={pending}
                  />
                }
              />
            );
          })}
        </SettingsGroup>
      )}
      {installation.revocations.length > 0 && (
        <SettingsGroup title={t`Pending`}>
          <SettingsRow
            label={t`Turning off on the server`}
            sub={t`Off on this device. Server unsubscribe will retry when connected.`}
            testID="notification-revocations-row"
          />
        </SettingsGroup>
      )}
    </>
  );
}
