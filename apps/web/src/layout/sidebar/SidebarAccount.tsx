import type { ComponentProps } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Loader2, LogIn } from "lucide-react";

import { shortenAddress } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { FlatButton } from "@sigla/uikit/ui/flat";

import { AccountPopover } from "@/account";
import { LangSwitch } from "@/layout/components/LangSwitch";
import { useHyperliquidAuth } from "@/platform/auth";
import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { isTestnet } from "@/platform/shell/env";
import { useOpenDeposit, useOpenWithdraw } from "@/platform/shell/fundingDialogStore";
import { ThemePreferenceToggle } from "@/platform/theme/ThemePreferenceToggle";

import { AccountMenuExtras } from "./AccountMenuExtras";
import { ProfileMenuRow } from "./ProfileMenuRow";
import { RailTip } from "./SidebarItems";

/** 供 AccountPopover 的 Settings 行用的链接（客户端跳转、locale-aware）。模块级定义保证组件标识稳定。 */
function SettingsLink({
  children,
  ...props
}: {
  children: React.ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Link to="/$locale/settings" params={{ locale }} {...props}>
      {children}
    </Link>
  );
}

/**
 * 图标栏账户触发器。PopoverTrigger asChild 会把 onClick / aria / data-state 注到子元素上，
 * 所以本组件把收到的 props 原样落到 Button（Tooltip 包在 Button 外面，不拦 props）。
 */
function RailAccountTrigger({
  label,
  meta,
  initials,
  ...props
}: ComponentProps<typeof Button> & {
  readonly label: string;
  readonly meta: string;
  readonly initials: string;
}) {
  const { t } = useLingui();
  return (
    <RailTip label={label} meta={meta}>
      <Button
        type="button"
        variant="ghost"
        aria-label={t`Account menu`}
        data-testid="account-popover-trigger"
        className="rounded-control size-10 p-0"
        {...props}
      >
        <span className="bg-fill-2 text-caption flex size-[30px] items-center justify-center rounded-full font-semibold">
          {initials}
        </span>
      </Button>
    </RailTip>
  );
}

const NETWORK_LABEL = isTestnet ? "Testnet" : "Mainnet";

function initialsOf(address: string): string {
  return address.slice(2, 4).toUpperCase();
}

/** 侧栏底部账户区：按会话态在「未登录卡 / 账户条 + 账户菜单」间切换。 */
export function SidebarAccount({ rail }: { readonly rail: boolean }) {
  const { t } = useLingui();
  const auth = useHyperliquidAuth();
  const openLogin = useOpenLoginDialog();
  const openDeposit = useOpenDeposit();
  const openWithdraw = useOpenWithdraw();
  const state = auth.state;

  if (state.kind === "Initializing") {
    return (
      <div
        data-testid="sidebar-account-loading"
        aria-busy
        className="flex h-10 items-center justify-center"
      >
        <Loader2 className="text-muted-foreground size-4 animate-spin" />
      </div>
    );
  }

  if (state.kind === "SignedOut") {
    if (rail) {
      return (
        <RailTip label={t`Log in`}>
          <Button
            type="button"
            size="regular"
            iconOnly
            aria-label={t`Log in`}
            data-testid="account-popover-connect"
            className="rounded-control size-10"
            onClick={() => openLogin()}
          >
            <LogIn className="size-4" />
          </Button>
        </RailTip>
      );
    }
    return (
      <div className="flex flex-col gap-2" data-testid="sidebar-logged-out">
        <div className="bg-card rounded-container flex flex-col gap-2 p-3">
          <span className="text-body-lg leading-5 font-medium">
            <Trans>Log in to trade and use Bots</Trans>
          </span>
          <span className="text-muted-foreground text-label leading-4">
            <Trans>Scan with the Sigla App on your phone.</Trans>
          </span>
          <FlatButton
            size="small"
            data-testid="account-popover-connect"
            className="w-full"
            onClick={() => openLogin()}
          >
            <Trans>Log in</Trans>
          </FlatButton>
        </div>
        <div className="flex h-9 items-center gap-2 pr-1 pl-2">
          <ThemePreferenceToggle />
          <span className="flex-1" />
          <LangSwitch />
        </div>
      </div>
    );
  }

  const address = "masterAddress" in state ? state.masterAddress : undefined;
  const short = shortenAddress(address);
  const trigger = rail ? (
    <RailAccountTrigger
      label={short || t`Account`}
      meta={NETWORK_LABEL}
      initials={address ? initialsOf(address) : "··"}
    />
  ) : (
    <Button
      type="button"
      variant="ghost"
      aria-label={t`Account menu`}
      data-testid="account-popover-trigger"
      className={cn(
        "data-[state=open]:bg-fill rounded-control h-12 w-full justify-start gap-2.5 px-2",
      )}
    >
      <span className="bg-fill-2 text-caption flex size-[30px] shrink-0 items-center justify-center rounded-full font-semibold">
        {address ? initialsOf(address) : "··"}
      </span>
      <span className="flex min-w-0 flex-1 flex-col text-left">
        <span className="text-body-lg truncate leading-[18px] tabular-nums">{short}</span>
        <span className="text-muted-foreground text-label leading-4 font-normal">
          {NETWORK_LABEL}
        </span>
      </span>
    </Button>
  );

  return (
    <AccountPopover
      onOpenDeposit={openDeposit}
      onOpenWithdraw={openWithdraw}
      SettingsLink={SettingsLink}
      slots={{
        trigger,
        side: "top",
        align: "start",
        leadingMenu: <ProfileMenuRow />,
        extraMenu: <AccountMenuExtras />,
      }}
    />
  );
}
