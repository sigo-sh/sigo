// 设备页的撤销区（ADR-0207 §6，SIGLA-1710）：Web 先退出后留下的「待撤销」事项在这里由用户手动完成。
// 签名 = 一次原生确认（Face ID）；进页面、收到通知都不会自动签。分组与「已移除」判定在 `@sigla/users` 的
// `revocationViewOf`：正在撤销的不再给入口，链上确认失效才说已撤销，中继失败如实报错并重新给入口。
import { View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { ComputerDevice, RevocationView } from "@sigla/users";

import { Button, Callout } from "../../../../ui";

export function ComputerRevocation({
  view,
  busy,
  onRevoke,
}: {
  readonly view: RevocationView;
  readonly busy: boolean;
  readonly onRevoke: (devices: readonly ComputerDevice[]) => void;
}) {
  const { t, i18n } = useLingui();
  const removed = view.removed === null ? null : revokedCopy(i18n, view.removed);
  return (
    <>
      {view.toRevoke.length > 0 && (
        <View className="gap-2.5">
          <Callout tone="warning" size="md" title={pendingTitle(i18n, view.toRevoke)}>
            {pendingBody(i18n, view.toRevoke)}
          </Callout>
          <Button
            variant="primary"
            full
            testID="devices-revoke-pending"
            loading={busy}
            onPress={() => onRevoke(view.toRevoke)}
          >{t`Revoke with Face ID`}</Button>
        </View>
      )}
      {view.failed && (
        <Callout tone="short" alert testID="devices-revoke-failed">
          {t`Couldn’t revoke the trading key on Hyperliquid. Try again.`}
        </Callout>
      )}
      {view.revoking.length > 0 && (
        <Callout tone="info" size="md" testID="devices-revoking" title={t`Revoking trading key…`}>
          {t`Logged out. Hyperliquid confirms the revocation within a minute; until then the trading key may still work.`}
        </Callout>
      )}
      {removed !== null && (
        <Callout tone="info" size="md" testID="devices-revoked" title={removed.title}>
          {removed.body}
        </Callout>
      )}
    </>
  );
}

/** 链上确认后的提示：撤一台点名设备，全部登出（多台）走统一说法（稿 `revokedTitle` / `revokedBody`）。 */
function revokedCopy(
  i18n: I18n,
  devices: readonly ComputerDevice[],
): { readonly title: string; readonly body: string } {
  const only = devices.length === 1 ? devices[0] : undefined;
  if (only === undefined)
    return {
      title: i18n._(msg`All computers logged out`),
      body: i18n._(msg`Every computer is logged out and its trading key is revoked.`),
    };
  return {
    title: i18n._(msg`Trading key revoked`),
    body: i18n._(
      msg({
        message: `${ph({ device: only.session.deviceLabel ?? i18n._(msg`This computer`) })} is logged out and can no longer trade.`,
      }),
    ),
  };
}

function pendingTitle(i18n: I18n, pending: readonly ComputerDevice[]): string {
  return pending.length === 1
    ? i18n._(msg`1 trading key to revoke`)
    : i18n._(msg({ message: `${ph({ count: pending.length })} trading keys to revoke` }));
}

function pendingBody(i18n: I18n, pending: readonly ComputerDevice[]): string {
  const first = pending[0]?.session.deviceLabel ?? i18n._(msg`A computer`);
  return pending.length === 1
    ? i18n._(
        msg({
          message: `${ph({ device: first })} is logged out, but its trading key still works on Hyperliquid until you revoke it.`,
        }),
      )
    : i18n._(
        msg`These computers are logged out, but their trading keys still work on Hyperliquid until you revoke them.`,
      );
}
