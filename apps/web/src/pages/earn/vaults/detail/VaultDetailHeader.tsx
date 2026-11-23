import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Copy } from "lucide-react";

import { Badge } from "@sigla/uikit/ui/badge";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@sigla/uikit/ui/breadcrumb";
import { Button } from "@sigla/uikit/ui/button";
import type { VaultDetail } from "@sigla/vaults";
import { vaultDetailViewOf } from "@sigla/vaults/shell";

import { useLocaleLang } from "@/platform/i18n/localeStore";

function leaderCaption(detail: VaultDetail, leader: string): string {
  return detail.ageDays === null ? leader : `${leader} · ${detail.ageDays}d old`;
}

/** 页头标题：头像 + 名称（PageHeader 的 h1 内，故用 span）。 */
export function VaultDetailTitle({ detail }: { readonly detail: VaultDetail }): React.ReactElement {
  return (
    <span className="flex min-w-0 items-center gap-3" data-testid="vault-detail-header">
      <span
        aria-hidden
        className="bg-primary text-primary-foreground text-caption flex size-6 shrink-0 items-center justify-center rounded-full font-semibold"
      >
        {detail.symbol}
      </span>
      <span className="truncate">{detail.name}</span>
    </span>
  );
}

/** 页头副行：返回 Vaults（子金库带面包屑）+ 类型徽章 + leader。 */
export function VaultDetailToolbar({
  detail,
  onBack,
}: {
  readonly detail: VaultDetail;
  readonly onBack: () => void;
}): React.ReactElement {
  const { t } = useLingui();
  const locale = useLocaleLang();
  const view = vaultDetailViewOf(detail);
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="small"
        leftIcon={<ArrowLeft />}
        onClick={onBack}
      >
        <Trans>Vaults</Trans>
      </Button>
      {detail.relationship === "child" && detail.parentVaultAddress !== null && (
        <Breadcrumb aria-label={t`Vaults`}>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link to="/$locale/earn" params={{ locale }} search={{ tab: "vaults" }}>
                  <Trans>Vaults</Trans>
                </Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link
                  to="/$locale/vaults/$vaultAddress"
                  params={{ locale, vaultAddress: detail.parentVaultAddress }}
                  className="font-mono"
                  data-testid="vault-detail-parent"
                >
                  {view.text.parent}
                </Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{detail.name}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      )}
      {detail.relationship !== "child" && (
        <Badge
          color={detail.kind === "protocol" ? "brand" : "default"}
          className="uppercase"
          data-testid="vault-type-badge"
        >
          {detail.kind === "protocol" ? <Trans>Protocol Vault</Trans> : <Trans>User Vault</Trans>}
        </Badge>
      )}
      <span className="text-muted-foreground text-label font-mono">
        <Trans>Led by</Trans> {leaderCaption(detail, view.text.leader)}
      </span>
    </>
  );
}

/** 页头动作：复制地址 + Withdraw + Deposit。 */
export function VaultDetailActions({
  detail,
  onDeposit,
  onWithdraw,
}: {
  readonly detail: VaultDetail;
  readonly onDeposit: React.MouseEventHandler<HTMLButtonElement>;
  readonly onWithdraw: React.MouseEventHandler<HTMLButtonElement>;
}): React.ReactElement {
  const view = vaultDetailViewOf(detail);
  return (
    <>
      <Button
        type="button"
        variant="secondary"
        leftIcon={<Copy />}
        className="font-mono"
        onClick={() => void navigator.clipboard?.writeText(detail.id)}
      >
        {view.text.id}
      </Button>
      <Button
        type="button"
        variant="secondary"
        data-testid="vault-withdraw-open"
        disabled={!view.canWithdraw}
        onClick={onWithdraw}
      >
        <Trans>Withdraw</Trans>
      </Button>
      <Button
        type="button"
        data-testid="vault-deposit-open"
        disabled={!view.canDeposit}
        onClick={onDeposit}
      >
        <Trans>Deposit</Trans>
      </Button>
    </>
  );
}
