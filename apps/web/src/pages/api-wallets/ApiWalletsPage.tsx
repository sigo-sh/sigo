/**
 * ApiWalletsPage —— `/$locale/api-wallets`：账户在 Hyperliquid 上的全部 API wallet（SIGLA-1394）。
 *
 * 只看与撤销，不生成 / 授权（2026-11-03 裁决）：别处授权的 agent 会占满 HL 的名额，让开启交易 / 扫码登录失败，用户得在
 * Sigla 里看得见、清得掉。电脑不持 master：撤销送手机一条待签请求，手机原生确认面签完由本机提交 HL。
 * Sigla 自己的电脑去设备页登出（连会话一起结束），Bot 的 agent 去 Bot 设置停用。
 */
import { useState, type JSX } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { ApiWallet } from "@sigla/account";
import { apiWalletRevocation } from "@sigla/account/shell";
import { shortenAddress } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@sigla/uikit/ui/alert-dialog";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Empty, EmptyDescription, EmptyTitle } from "@sigla/uikit/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSeparator,
  ItemTitle,
} from "@sigla/uikit/ui/item";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { SettingsTemplate } from "@/layout/templates/SettingsTemplate";
import { useDeviceSessionRecord } from "@/platform/auth/paired-phone/usePhoneSignPending";

import { useApiWallets } from "./useApiWallets";

export function ApiWalletsPage(): JSX.Element {
  return (
    <SettingsTemplate title={<Trans>API wallets</Trans>} data-testid="api-wallets-page">
      <p className="text-muted-foreground text-body-lg">
        <Trans>
          Every key that can trade for this account on Hyperliquid. Hyperliquid limits how many
          named keys an account can have, so remove the ones you no longer use. Removing needs your
          phone.
        </Trans>
      </p>
      <ApiWalletsForSession />
    </SettingsTemplate>
  );
}

function ApiWalletsForSession(): JSX.Element {
  const record = useDeviceSessionRecord();
  if (record === null)
    return (
      <Empty>
        <EmptyTitle>
          <Trans>Log in to see your API wallets</Trans>
        </EmptyTitle>
        <EmptyDescription>
          <Trans>Scan the code with the Sigla App to log in on this computer.</Trans>
        </EmptyDescription>
      </Empty>
    );
  return <ApiWalletList sessionId={record.sessionId} />;
}

function ApiWalletList({ sessionId }: { readonly sessionId: string }): JSX.Element {
  const { list, remove } = useApiWallets(sessionId);
  const [confirming, setConfirming] = useState<ApiWallet | null>(null);

  if (list.isPending)
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  if (list.isError)
    return (
      <Alert variant="destructive" data-testid="api-wallets-error">
        <AlertTitle>
          <Trans>Couldn’t load your API wallets</Trans>
        </AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="small" onClick={() => void list.refetch()}>
            <Trans>Try again</Trans>
          </Button>
        </AlertDescription>
      </Alert>
    );
  const wallets = list.data;
  if (wallets.length === 0)
    return (
      <Empty data-testid="api-wallets-empty">
        <EmptyTitle>
          <Trans>No API wallets</Trans>
        </EmptyTitle>
        <EmptyDescription>
          <Trans>Nothing can trade for this account yet.</Trans>
        </EmptyDescription>
      </Empty>
    );
  return (
    <>
      {remove.isError && (
        <Alert variant="destructive" data-testid="api-wallets-remove-error">
          <AlertTitle>
            <Trans>Couldn’t remove the API wallet</Trans>
          </AlertTitle>
          <AlertDescription>{remove.error.message}</AlertDescription>
        </Alert>
      )}
      <ItemGroup className="rounded-container border">
        {wallets.map((wallet, index) => (
          <ApiWalletRow
            key={wallet.address}
            wallet={wallet}
            separated={index > 0}
            busy={remove.isPending}
            onRemove={() => setConfirming(wallet)}
          />
        ))}
      </ItemGroup>
      <RemoveDialog
        wallet={confirming}
        onClose={() => setConfirming(null)}
        onConfirm={(wallet) => {
          setConfirming(null);
          remove.mutate(wallet);
        }}
      />
    </>
  );
}

function ownerLabel(i18n: I18n, wallet: ApiWallet): string | null {
  switch (wallet.owner.kind) {
    case "thisDevice":
      return i18n._(msg`This computer`);
    case "siglaComputer":
      return wallet.owner.session?.label ?? i18n._(msg`Sigla computer`);
    case "siglaPhone":
      return i18n._(msg`Sigla App`);
    case "siglaBrowserWallet":
      return i18n._(msg`Sigla with a browser wallet`);
    case "siglaBot":
      return i18n._(msg`Sigla Bot`);
    case "external":
      return null;
  }
}

function expiryText(i18n: I18n, wallet: ApiWallet): string {
  if (wallet.validUntil === null) return i18n._(msg`No expiry date`);
  const date = i18n.date(new Date(wallet.validUntil), {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
  return wallet.expired
    ? i18n._(msg({ message: `Expired ${ph({ date })} · Hyperliquid removes it soon` }))
    : i18n._(msg({ message: `Valid until ${ph({ date })}` }));
}

const ACTION_BUTTON = "h-7.5 px-3 text-label font-medium";

function ApiWalletRow({
  wallet,
  separated,
  busy,
  onRemove,
}: {
  readonly wallet: ApiWallet;
  readonly separated: boolean;
  readonly busy: boolean;
  readonly onRemove: () => void;
}): JSX.Element {
  const { i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const owner = ownerLabel(i18n, wallet);
  const revocation = apiWalletRevocation(wallet);
  return (
    <>
      {separated && <ItemSeparator className="bg-hair" />}
      <Item size="sm" className="gap-3 p-3.5" data-testid={`api-wallet-${wallet.address}`}>
        <ItemContent className="min-w-0 gap-0.5">
          <ItemTitle>
            {wallet.name === "" ? <Trans>Unnamed</Trans> : wallet.name}
            {owner !== null && (
              <Badge
                color={wallet.owner.kind === "thisDevice" ? "green" : "default"}
                className="rounded-control text-caption px-1.5 py-0 leading-4"
              >
                {owner}
              </Badge>
            )}
          </ItemTitle>
          <ItemDescription className="text-label font-mono leading-4">
            {shortenAddress(wallet.address)}
          </ItemDescription>
          <span
            className={
              wallet.expired
                ? "text-warning text-label leading-4"
                : "text-text-3 text-label leading-4"
            }
          >
            {expiryText(i18n, wallet)}
          </span>
        </ItemContent>
        <ItemActions>
          {revocation === "revoke" && (
            <Button
              variant="outline"
              size="small"
              className={cn(ACTION_BUTTON, "text-short")}
              disabled={busy}
              data-testid="api-wallet-remove"
              onClick={onRemove}
            >
              <Trans>Remove…</Trans>
            </Button>
          )}
          {revocation === "logOutComputer" && (
            <Button variant="outline" size="small" className={ACTION_BUTTON} asChild>
              <Link to="/$locale/settings/$section" params={{ locale, section: "devices" }}>
                <Trans>Manage in Devices</Trans>
              </Link>
            </Button>
          )}
          {revocation === "botSettings" && (
            <Button variant="outline" size="small" className={ACTION_BUTTON} asChild>
              <Link to="/$locale/bot/settings" params={{ locale }}>
                <Trans>Manage in Bot</Trans>
              </Link>
            </Button>
          )}
        </ItemActions>
      </Item>
    </>
  );
}

function RemoveDialog({
  wallet,
  onClose,
  onConfirm,
}: {
  readonly wallet: ApiWallet | null;
  readonly onClose: () => void;
  readonly onConfirm: (wallet: ApiWallet) => void;
}): JSX.Element {
  return (
    <AlertDialog open={wallet !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent data-testid="api-wallet-remove-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Remove API wallet?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2">
              <p>
                {wallet?.name} · <span className="font-mono">{wallet?.address}</span>
              </p>
              {wallet?.owner.kind === "thisDevice" ? (
                <p className="text-warning">
                  <Trans>
                    This is the key this computer trades with. After removing it, trading here stops
                    until you turn it on again from your phone.
                  </Trans>
                </p>
              ) : (
                <p>
                  <Trans>
                    Anything using this key — a script, another app — can no longer trade for this
                    account. You’ll approve it on your phone.
                  </Trans>
                </p>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            data-testid="api-wallet-remove-confirm"
            onClick={() => wallet && onConfirm(wallet)}
          >
            <Trans>Remove</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
