// 单账户页的 Access（设置重构 v2，SIGLA-2075，稿 `mobile-account`）：链上能替这个账户下单的全部 key，一张列表逐个可撤。
// Owner 行（This iPhone）= master，只展示、不能撤，本机交易 agent 并进这一行；Bot / 已登录电脑 / 其他 API wallet 点行 → 确认 → 撤。
// 撤销走哪条路由 `@sigla/account` 的 `revokeAccessKey` 定（按归属分派），本屏只管展示、确认与反馈。
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useAccountContext,
  type AccessKey,
  type AccessRevocation,
  type ApiWallet,
} from "@sigla/account";
import { classifyWalletError } from "@sigla/account/shell";
import { useUserSession } from "@sigla/users";

import { notify } from "../../../../platform/feedback/feedback";
import { userSessionMetadataOf } from "../../../../platform/users/userSessionAccess";
import {
  LoadingPanel,
  SettingsGroup,
  SettingsRow,
  StatePanel,
  useConfirmDestructive,
} from "../../../../ui";
import { useAccountAccess } from "./useAccountAccess";

function localAgentOf(state: ReturnType<typeof useAccountContext>["state"]): string | null {
  return state.kind === "Ready" || state.kind === "NeedsApproval" ? state.agentAddress : null;
}

const shortDate = (i18n: I18n, at: number): string =>
  i18n.date(new Date(at), { year: "numeric", month: "short", day: "numeric" });

function keyLabel(i18n: I18n, wallet: ApiWallet): string {
  switch (wallet.owner.kind) {
    case "siglaBot":
      return i18n._(msg`Sigla Bot`);
    case "siglaComputer":
      return wallet.owner.session?.label ?? i18n._(msg`Sigla computer`);
    case "siglaPhone":
      return i18n._(msg`Another phone`);
    case "siglaBrowserWallet":
      return i18n._(msg`Sigla with a browser wallet`);
    case "thisDevice":
    case "external":
      return wallet.name === "" ? i18n._(msg`Unnamed`) : wallet.name;
  }
}

function keySub(i18n: I18n, item: AccessKey): string {
  const { wallet } = item;
  const expired =
    wallet.expired && wallet.validUntil !== null
      ? i18n._(msg({ message: `Expired ${ph({ date: shortDate(i18n, wallet.validUntil) })}` }))
      : null;
  const base = (() => {
    switch (wallet.owner.kind) {
      case "siglaBot":
        return i18n._(msg`Trading key · can’t withdraw`);
      case "siglaComputer":
        return wallet.owner.session?.client === "desktop"
          ? i18n._(msg`Sigla Desktop · trading key`)
          : wallet.owner.session?.client === "web"
            ? i18n._(msg`Sigla on the web · trading key`)
            : i18n._(msg`Sigla computer · trading key`);
      case "siglaPhone":
        return i18n._(msg`Sigla on another phone · trading key`);
      case "siglaBrowserWallet":
        return i18n._(msg`Sigla on the web · trading key`);
      case "thisDevice":
      case "external":
        if (item.revocation === "none") return i18n._(msg`API wallet · can’t be revoked here`);
        if (wallet.validUntil === null) return i18n._(msg`API wallet · no expiry date`);
        return wallet.expired
          ? i18n._(msg`API wallet`)
          : i18n._(
              msg({
                message: `API wallet · expires ${ph({ date: shortDate(i18n, wallet.validUntil) })}`,
              }),
            );
    }
  })();
  return expired === null ? base : `${base} · ${expired}`;
}

function keyValue(i18n: I18n, wallet: ApiWallet, settling: boolean): string | undefined {
  if (settling) return i18n._(msg`Revoking…`);
  if (wallet.expired) return i18n._(msg`Expired`);
  if (wallet.owner.kind === "siglaBot" && wallet.validUntil !== null)
    return i18n._(msg({ message: `Until ${ph({ date: shortDate(i18n, wallet.validUntil) })}` }));
  return undefined;
}

function confirmCopy(
  i18n: I18n,
  revocation: AccessRevocation,
  wallet: ApiWallet,
): { readonly message: string; readonly confirmLabel: string } {
  const confirmLabel = i18n._(msg`Revoke`);
  switch (revocation) {
    case "botDelegation":
      return {
        confirmLabel,
        message: i18n._(
          msg`Your bots stop trading right away. Then confirm to remove their key on Hyperliquid.`,
        ),
      };
    case "logOutComputer":
      return {
        confirmLabel,
        message: i18n._(
          msg({
            message: `${ph({ device: keyLabel(i18n, wallet) })} is logged out and can no longer trade. You’ll confirm with Face ID.`,
          }),
        ),
      };
    case "revoke":
    case "none":
      return {
        confirmLabel,
        message: i18n._(
          msg`Anything using this key stops trading. Removing it on Hyperliquid needs your wallet: you’ll confirm with Face ID.`,
        ),
      };
  }
}

/** 账户页的 Access 组。只给活跃账户用（撤销是该账户 master 亲签的动作）。 */
export function AccessGroup({ wallet }: { readonly wallet: string }) {
  const { t, i18n } = useLingui();
  const confirmDestructive = useConfirmDestructive();
  const { state } = useAccountContext();
  const metadata = userSessionMetadataOf(useUserSession());
  const { list, revoke, isSettling, botRevocable } = useAccountAccess({
    wallet,
    localAgentAddress: localAgentOf(state),
    metadata,
  });
  const access = list.data;

  const onRevoke = (item: AccessKey) =>
    confirmDestructive({
      ...confirmCopy(i18n, item.revocation, item.wallet),
      onConfirm: () =>
        revoke.mutate(item, {
          onSuccess: () => notify(t`Key revoked.`, "success"),
          onError: (error) => {
            if (classifyWalletError(error) === "userRejected") return;
            notify(
              item.revocation === "revoke" ? error.message : t`Couldn’t revoke the key. Try again.`,
              "error",
            );
          },
        }),
    });

  const revocable = (item: AccessKey): boolean =>
    item.revocation !== "none" &&
    !isSettling(item.wallet) &&
    (item.revocation !== "botDelegation" || botRevocable);

  return (
    <SettingsGroup
      caption={t`Access`}
      footer={t`Everything that can place orders for this account. Trading keys can’t withdraw or transfer funds. Tap one to revoke it.`}
    >
      <SettingsRow
        testID="access-owner"
        label={t`This iPhone`}
        sub={t`Full control, including withdrawals`}
        value={t`Owner`}
      />
      {list.isPending && <LoadingPanel label={t`Loading keys…`} />}
      {list.isError && (
        <StatePanel
          testID="access-error"
          message={t`Could not load keys.`}
          onRetry={() => {
            void list.refetch();
          }}
          retryLabel={t`Try again`}
        />
      )}
      {access?.keys.map((item) => {
        const settling = isSettling(item.wallet);
        const canRevoke = revocable(item);
        const value = keyValue(i18n, item.wallet, settling);
        return (
          <SettingsRow
            key={item.wallet.address}
            testID={`access-key-${item.wallet.address}`}
            label={keyLabel(i18n, item.wallet)}
            sub={keySub(i18n, item)}
            {...(value === undefined ? {} : { value })}
            chevron={canRevoke}
            accessibilityRole={canRevoke ? "button" : "text"}
            accessibilityState={{ disabled: revoke.isPending }}
            {...(canRevoke
              ? {
                  onPress: () => {
                    if (!revoke.isPending) onRevoke(item);
                  },
                }
              : {})}
          />
        );
      })}
    </SettingsGroup>
  );
}
