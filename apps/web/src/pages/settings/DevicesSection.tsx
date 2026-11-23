/**
 * DevicesSection —— `/$locale/settings/devices`：本账户的手机与电脑（ADR-0207 §6，设计稿 web-devices）。
 *
 * 一台电脑 = 一个设备会话 + 一把设备 agent。电脑不能提现 / 转账，也不能自己把别的电脑登出：登出别的电脑要撤销
 * 它的 agent（master 签名），故整批送手机一条待签请求；登出本机走账户菜单同一条退出（自动给手机发撤销）。
 * 已登出 / 已过期但 agent 仍在链上的标「待撤销」。用词统一「Log in / Log out」。
 */
import { useState, type JSX, type ReactNode } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Plural, Trans } from "@lingui/react/macro";
import { AlertTriangle, AppWindow, Clock, Laptop, Smartphone } from "lucide-react";

import { SettingsSection } from "@sigla/uikit";
import { cn } from "@sigla/uikit/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Empty, EmptyDescription, EmptyTitle } from "@sigla/uikit/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "@sigla/uikit/ui/item";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import type { ComputerDevice, DeviceSession } from "@sigla/users";

import { computerName } from "@/account/components/paired-phone/computerName";
import { usePairedLogoutFeedback } from "@/account/components/paired-phone/usePairedLogoutFeedback";
import {
  RENEWAL_WINDOW_MS,
  useRenewPairedSession,
} from "@/account/components/paired-phone/useRenewPairedSession";
import { useHyperliquidAuth } from "@/platform/auth";
import { useDeviceSessionRecord } from "@/platform/auth/paired-phone/usePhoneSignPending";
import { useFavoriteLogoutGuard } from "@/platform/favorites/useFavoriteLogoutGuard";

import { useDeviceList } from "./useDeviceList";

/** Devices 分组正文：说明 + 设备管理（原独立 `/devices` 页，SIGLA-1919 并入 Settings）。 */
export function DevicesSection(): JSX.Element {
  return (
    <div className="gap-section-gap flex flex-col" data-testid="devices-page">
      <p className="text-muted-foreground text-body-lg">
        <Trans>
          Each computer has its own login and its own trading key. None of them can withdraw or
          transfer — only your phone can.
        </Trans>
      </p>
      <DevicesForSession />
    </div>
  );
}

function LoggedOut(): JSX.Element {
  return (
    <Empty>
      <EmptyTitle>
        <Trans>Log in to see your devices</Trans>
      </EmptyTitle>
      <EmptyDescription>
        <Trans>Scan the code with the Sigla App to log in on this computer.</Trans>
      </EmptyDescription>
    </Empty>
  );
}

function DevicesForSession(): JSX.Element {
  const record = useDeviceSessionRecord();
  return record === null ? (
    <LoggedOut />
  ) : (
    <DeviceManager sessionId={record.sessionId} expiresAt={record.expiresAt} />
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

function RenewBanner({ expiresAt }: { readonly expiresAt: number }): JSX.Element | null {
  const { canRenew, renew } = useRenewPairedSession();
  // 进页时读一次钟：到期窗口按天粒度，不为它单开定时器。
  const [now] = useState(Date.now);
  const left = expiresAt - now;
  if (left > RENEWAL_WINDOW_MS) return null;
  const days = Math.max(1, Math.ceil(left / DAY_MS));
  return (
    <div
      role="status"
      data-testid="devices-renew"
      className="bg-fill-2 rounded-container flex items-center gap-2.5 px-3.5 py-3"
    >
      <Clock className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
      <span className="flex flex-1 flex-col gap-0.5">
        <span className="font-medium">
          <Plural
            value={days}
            one="This computer’s login ends in # day"
            other="This computer’s login ends in # days"
          />
        </span>
        <span className="text-muted-foreground">
          <Trans>Extend it on your phone — no new QR code needed.</Trans>
        </span>
      </span>
      {canRenew && (
        <Button variant="primary" size="small" data-testid="devices-extend" onClick={() => renew()}>
          <Trans>Extend on phone</Trans>
        </Button>
      )}
    </div>
  );
}

function DeviceManager({
  sessionId,
  expiresAt,
}: {
  readonly sessionId: string;
  readonly expiresAt: number;
}): JSX.Element {
  const { i18n } = useLingui();
  const auth = useHyperliquidAuth();
  const logoutFeedback = usePairedLogoutFeedback();
  const logOutThis = useFavoriteLogoutGuard(() => auth.logout().catch(logoutFeedback));
  const { list, logout } = useDeviceList(sessionId);
  const computers = list.data?.computers ?? [];
  const phones = list.data?.phones ?? [];
  const pending = computers.filter((device) => device.state === "revokePending");
  const active = computers.filter((device) => device.state === "active");
  const others = computers.filter((device) => !device.session.current && device.agentOnChain);

  if (list.isPending)
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  if (list.isError)
    return (
      <Alert variant="destructive">
        <AlertTitle>
          <Trans>Couldn’t load your devices</Trans>
        </AlertTitle>
        <AlertDescription>
          <Button variant="outline" size="small" onClick={() => void list.refetch()}>
            <Trans>Try again</Trans>
          </Button>
        </AlertDescription>
      </Alert>
    );

  const pendingComputer = pending.length === 1 ? pending[0] : undefined;
  return (
    <>
      <RenewBanner expiresAt={expiresAt} />
      {pending.length > 0 && (
        <Alert data-testid="devices-pending" className="bg-warning/12 rounded-container border-0">
          <AlertTriangle className="text-warning" />
          <AlertTitle className="text-warning">
            {pending.length === 1
              ? i18n._(msg`1 trading key still active`)
              : i18n._(
                  msg({ message: `${ph({ count: pending.length })} trading keys still active` }),
                )}
          </AlertTitle>
          <AlertDescription className="text-foreground">
            {pendingComputer ? (
              i18n._(
                msg({
                  message: `${ph({ computer: pendingComputer.session.deviceLabel ?? i18n._(msg`Computer`) })} ${ph({ activity: activityOf(i18n, pendingComputer) })}. We sent the revoke request to your phone — approve it there to remove the key on Hyperliquid.`,
                }),
              )
            ) : (
              <Trans>
                Logged-out computers can still trade until their keys are revoked. We sent the
                revoke requests to your phone — approve them there to remove the keys on
                Hyperliquid.
              </Trans>
            )}
          </AlertDescription>
        </Alert>
      )}
      {logout.isError && (
        <Alert variant="destructive">
          <AlertDescription>
            <Trans>The request didn’t go through on your phone. Try again.</Trans>
          </AlertDescription>
        </Alert>
      )}

      <SettingsSection title={<Trans>Your phone</Trans>}>
        <ItemGroup className="rounded-container border">
          {phones.length === 0 ? (
            <PhoneItem label={i18n._(msg`Sigla App`)} />
          ) : (
            phones.map((phone, index) => (
              <PhoneEntry key={phone.sessionId} phone={phone} separated={index > 0} />
            ))
          )}
        </ItemGroup>
      </SettingsSection>

      <SettingsSection
        title={<Trans>Logged-in computers</Trans>}
        description={
          pending.length === 0
            ? i18n._(msg({ message: `${ph({ count: active.length })} logged in` }))
            : i18n._(
                msg({
                  message: `${ph({ count: active.length })} logged in · ${ph({ pending: pending.length })} to revoke`,
                }),
              )
        }
      >
        <ItemGroup className="rounded-container border">
          {computers.map((device, index) => (
            <ComputerEntry
              key={device.session.sessionId}
              device={device}
              separated={index > 0}
              busy={logout.isPending}
              onLogOutThis={() => void logOutThis()}
              onLogOutOther={() => logout.mutate([device])}
            />
          ))}
        </ItemGroup>
        <div className="flex items-center gap-3">
          <p className="text-muted-foreground text-label flex-1 leading-4">
            <Trans>
              Logging out another computer needs your phone: it revokes that computer’s trading key
              on Hyperliquid. Logging out this one sends the revoke request to your phone
              automatically.
            </Trans>
          </p>
          {others.length > 0 && (
            <Button
              variant="outline"
              size="small"
              className={cn(ACTION_BUTTON, "text-short")}
              data-testid="devices-logout-others"
              loading={logout.isPending}
              onClick={() => logout.mutate(others)}
            >
              <Trans>Log out all other computers…</Trans>
            </Button>
          )}
        </div>
      </SettingsSection>
    </>
  );
}

function PhoneEntry({
  phone,
  separated,
}: {
  readonly phone: DeviceSession;
  readonly separated: boolean;
}): JSX.Element {
  const { i18n } = useLingui();
  return (
    <>
      {separated && <ItemSeparator className="bg-hair" />}
      <PhoneItem
        label={
          phone.deviceLabel === null
            ? i18n._(msg`Sigla App`)
            : `${phone.deviceLabel} · ${i18n._(msg`Sigla App`)}`
        }
      />
    </>
  );
}

/** 稿的设备行：14px 内距、12px 间距；图标块 36px、fill-2 底；小标签 11/16。 */
const ITEM_ROW = "gap-3 p-3.5";
const ITEM_ICON =
  "bg-fill-2 size-9 rounded-control border-0 [&_svg:not([class*='size-'])]:size-4.5";
const TAG = "rounded-control px-1.5 py-0 text-caption leading-4";

function PhoneItem({ label }: { readonly label: string }): JSX.Element {
  return (
    <Item size="sm" className={ITEM_ROW}>
      <ItemMedia variant="icon" className={ITEM_ICON}>
        <Smartphone />
      </ItemMedia>
      <ItemContent className="gap-0">
        <ItemTitle>{label}</ItemTitle>
        <ItemDescription className="text-label leading-4">
          <Trans>Holds your wallet · approves new devices, withdrawals and transfers</Trans>
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <Badge className={TAG}>
          <Trans>Wallet</Trans>
        </Badge>
      </ItemActions>
    </Item>
  );
}

const dayText = (i18n: I18n, value: string | number) =>
  i18n.date(new Date(value), { month: "short", day: "numeric" });

/** 「active now / last active … / logged out …」：设备行与待撤销提示共用。 */
function activityOf(i18n: I18n, device: ComputerDevice): string {
  const { session } = device;
  if (device.state === "revokePending")
    return session.endedAt === null
      ? i18n._(msg({ message: `login expired ${ph({ date: dayText(i18n, session.expiresAt) })}` }))
      : i18n._(msg({ message: `logged out ${ph({ date: dayText(i18n, session.endedAt) })}` }));
  if (device.activeNow) return i18n._(msg`active now`);
  return i18n._(
    msg({
      message: `last active ${ph({ date: dayText(i18n, session.lastSeenAt ?? session.createdAt) })}`,
    }),
  );
}

/** 稿的操作钮：30px 高、描边、12-500 字。 */
const ACTION_BUTTON = "h-7.5 px-3 text-label font-medium";

function ComputerEntry({
  device,
  separated,
  busy,
  onLogOutThis,
  onLogOutOther,
}: {
  readonly device: ComputerDevice;
  readonly separated: boolean;
  readonly busy: boolean;
  readonly onLogOutThis: () => void;
  readonly onLogOutOther: () => void;
}): JSX.Element {
  const { i18n } = useLingui();
  const { session } = device;
  const name = computerName(i18n, { label: session.deviceLabel, client: session.client });
  const activity = activityOf(i18n, device);
  const expiry =
    device.state === "revokePending"
      ? i18n._(msg`Logged out · trading key still active`)
      : device.agentExpiresAt !== null
        ? i18n._(
            msg({
              message: `Trading key expires ${ph({ date: dayText(i18n, device.agentExpiresAt) })}`,
            }),
          )
        : device.agentOnChain
          ? i18n._(msg`Trading enabled`)
          : i18n._(msg`Trading not enabled`);
  let action: ReactNode = null;
  if (session.current)
    action = (
      <Button
        variant="outline"
        size="small"
        className={ACTION_BUTTON}
        data-testid="devices-logout-this"
        onClick={onLogOutThis}
      >
        <Trans>Log out</Trans>
      </Button>
    );
  else if (device.agentOnChain)
    action = (
      <Button
        variant="outline"
        size="small"
        className={cn(ACTION_BUTTON, "text-short")}
        disabled={busy}
        onClick={onLogOutOther}
      >
        {device.state === "revokePending" ? <Trans>Revoke…</Trans> : <Trans>Log out…</Trans>}
      </Button>
    );
  else
    action = (
      <span className="text-muted-foreground text-label">
        <Trans>Log out from your phone</Trans>
      </span>
    );
  return (
    <>
      {separated && <ItemSeparator className="bg-hair" />}
      <Item size="sm" className={ITEM_ROW} data-testid={`computer-${session.sessionId}`}>
        <ItemMedia variant="icon" className={ITEM_ICON}>
          {session.client === "desktop" ? <Laptop /> : <AppWindow />}
        </ItemMedia>
        <ItemContent className="min-w-0 gap-0.5">
          <ItemTitle>
            {name}
            {session.current && (
              <Badge color="green" className={TAG}>
                <Trans>This device</Trans>
              </Badge>
            )}
            {device.state === "revokePending" && (
              <Badge color="orange" className={TAG}>
                <Trans>Revoke on phone</Trans>
              </Badge>
            )}
          </ItemTitle>
          <ItemDescription className="text-label leading-4">
            {session.ipGeo === null ? activity : `${session.ipGeo} · ${activity}`}
          </ItemDescription>
          <span className="text-text-3 text-label leading-4">{expiry}</span>
        </ItemContent>
        <ItemActions>{action}</ItemActions>
      </Item>
    </>
  );
}
