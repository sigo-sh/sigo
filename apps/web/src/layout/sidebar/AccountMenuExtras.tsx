import { Trans } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Droplets, Users } from "lucide-react";

import { FlatButton } from "@sigla/uikit/ui/flat";

import { isTestnet } from "@/platform/shell/env";

const ROW_CLASS = "h-8 w-full justify-start gap-2 rounded-control px-2 py-0";

/**
 * 注入 AccountPopover 的额外菜单行（ADR-0214 §2）：Referrals / testnet Faucet（主题 / 语言 / Devices 已归 Settings，SIGLA-1919）。
 * Settings 与登出由 AccountPopover 自带。路由归壳，故在这里装配。
 */
export function AccountMenuExtras() {
  const { locale } = useParams({ from: "/$locale" });
  return (
    <>
      <FlatButton asChild variant="ghost" size="small" className={ROW_CLASS}>
        <Link to="/$locale/referrals" params={{ locale }} data-testid="account-menu-referrals">
          <Users className="size-3.5" />
          <Trans>Referrals</Trans>
        </Link>
      </FlatButton>
      {isTestnet && (
        <FlatButton asChild variant="ghost" size="small" className={ROW_CLASS}>
          <a
            href="https://app.hyperliquid-testnet.xyz/drip"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="account-menu-faucet"
          >
            <Droplets className="size-3.5" />
            <Trans>Testnet faucet</Trans>
            <span className="text-muted-foreground text-label ml-auto">{"↗"}</span>
          </a>
        </FlatButton>
      )}
    </>
  );
}
