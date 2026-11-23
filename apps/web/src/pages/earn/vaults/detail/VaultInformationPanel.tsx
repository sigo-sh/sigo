import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { Copy, Info } from "lucide-react";

import { maskBalance } from "@sigla/trade-settings";
import { Button } from "@sigla/uikit/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@sigla/uikit/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";
import { Tooltip } from "@sigla/uikit/ui/tooltip";
import type { VaultDetail, VaultDetailRange } from "@sigla/vaults";
import { vaultDetailViewOf, vaultRangePerformanceOf } from "@sigla/vaults/shell";

import { useMaskBalances } from "@/account";
import { useLocaleLang } from "@/platform/i18n/localeStore";

import { DetailRow } from "./VaultDetailWidgets";

export function VaultInformationPanel({
  detail,
  range,
}: {
  readonly detail: VaultDetail;
  readonly range: VaultDetailRange;
}): React.ReactElement {
  const { t } = useLingui();
  const locale = useLocaleLang();
  const hidden = useMaskBalances();
  const view = vaultDetailViewOf(detail);
  const { vault: performance, personal } = vaultRangePerformanceOf(detail, range);
  return (
    <Card className="min-w-0">
      <Tabs defaultValue="about">
        <CardHeader>
          <CardTitle className="sr-only">
            <Trans>Vault information</Trans>
          </CardTitle>
          <TabsList variant="trade" aria-label={t`Vault information`}>
            <TabsTrigger value="about">
              <Trans>About</Trans>
            </TabsTrigger>
            <TabsTrigger value="vault">
              <Trans>Vault Performance</Trans>
            </TabsTrigger>
            <TabsTrigger value="personal">
              <Trans>Your Performance</Trans>
            </TabsTrigger>
          </TabsList>
        </CardHeader>
        <CardContent>
          <TabsContent value="about" className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <span className="text-muted-foreground text-body">
                <Trans>Leader</Trans>
              </span>
              <Button
                type="button"
                variant="ghost"
                aria-label={t`Copy leader address`}
                rightIcon={<Copy />}
                className="h-auto justify-start whitespace-normal"
                onClick={() => {
                  void navigator.clipboard?.writeText(detail.leader).catch((error: unknown) => {
                    console.warn("Failed to copy Vault leader address", error);
                  });
                }}
              >
                <span className="min-w-0 font-mono break-all">{detail.leader}</span>
              </Button>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-muted-foreground text-body">
                <Trans>Description</Trans>
              </span>
              <p className="text-muted-foreground text-body leading-5 break-words whitespace-pre-wrap">
                {detail.description || <Trans>No description provided.</Trans>}
              </p>
              {detail.componentVaultAddresses.length > 0 && (
                <>
                  <p className="text-body leading-5">
                    <Trans>This vault uses the following vaults as component strategies:</Trans>
                  </p>
                  <ul className="flex min-w-0 flex-col gap-1">
                    {detail.componentVaultAddresses.map((address) => (
                      <li key={address} className="min-w-0">
                        <Link
                          to="/$locale/vaults/$vaultAddress"
                          params={{ locale, vaultAddress: address }}
                          className="text-primary text-body font-mono wrap-anywhere hover:underline"
                        >
                          {address}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </TabsContent>
          <TabsContent value="vault">
            <DetailRow
              label={<Trans>PNL</Trans>}
              value={performance.rangePnl?.text ?? "--"}
              tone={performance.rangePnl?.tone ?? "neutral"}
            />
            <DetailRow
              testId="vault-max-drawdown"
              label={<Trans>Max Drawdown</Trans>}
              value={performance.maxDrawdown ?? "--"}
            />
            <DetailRow label={<Trans>Volume</Trans>} value={performance.volume ?? "--"} />
            <DetailRow
              label={
                <span className="flex items-center gap-1">
                  <Trans>Profit Share</Trans>
                  <Tooltip content={<Trans>Share of profits paid to the vault leader.</Trans>}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="regular"
                      iconOnly
                      aria-label={t`Profit Share`}
                    >
                      <Info />
                    </Button>
                  </Tooltip>
                </span>
              }
              value={view.text.leaderCommission}
            />
          </TabsContent>
          <TabsContent value="personal">
            <DetailRow
              testId="vault-personal-alltime-pnl"
              label={<Trans>All-time PNL</Trans>}
              value={personal ? maskBalance(personal.allTimePnl.text, hidden) : "N/A"}
              tone={!hidden && personal ? personal.allTimePnl.tone : "neutral"}
            />
            <DetailRow
              testId="vault-personal-unrealized-pnl"
              label={<Trans>Unrealized PNL</Trans>}
              value={personal ? maskBalance(personal.unrealizedPnl.text, hidden) : "N/A"}
              tone={!hidden && personal ? personal.unrealizedPnl.tone : "neutral"}
            />
            <DetailRow
              testId="vault-personal-max-drawdown"
              label={<Trans>Max Drawdown</Trans>}
              value={
                personal?.maxDrawdown === null || !personal
                  ? "N/A"
                  : maskBalance(personal.maxDrawdown, hidden)
              }
            />
          </TabsContent>
        </CardContent>
      </Tabs>
    </Card>
  );
}
