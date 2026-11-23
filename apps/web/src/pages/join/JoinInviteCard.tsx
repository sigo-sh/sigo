/**
 * JoinInviteCard —— `/join/<code>` 落地页的纯展示（SIGLA-1389）。态由内核 `resolveJoinInviteView`
 * 给出，容器只接线；本组件无 hook，按态渲染，便于逐态组件测试。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type { JoinInviteView } from "@sigla/referrals";
import { classifySetReferrerError } from "@sigla/referrals/shell";
import { Button } from "@sigla/uikit/ui/button";

import { formatBenefitPercent } from "../referrals/formatBenefitPercent";

interface JoinInviteCardProps {
  readonly code: string | undefined;
  readonly view: JoinInviteView;
  /** 被推荐人折扣百分数；读模型拿不到时 undefined = 不展示数字。 */
  readonly discountPercent: BigNumber | undefined;
  readonly isPending: boolean;
  /** 最近一次 `setReferrer` 被拒的 HL 原文。 */
  readonly error: string | undefined;
  readonly onAccept: () => void;
}

/** 三条已知 HL 拒绝各一条独立文案，其余原文透传。 */
export function JoinErrorMessage({ error }: { readonly error: string }): JSX.Element {
  const kind = classifySetReferrerError(error);
  switch (kind) {
    case "selfRefer":
      return <Trans>You cannot use your own referral code.</Trans>;
    case "referrerAlreadySet":
      return <Trans>A referral code is already set for this account.</Trans>;
    case "codeNotRegistered":
      return <Trans>This referral code is not registered.</Trans>;
    case "unknown":
      return <>{error}</>;
  }
}

export function JoinInviteCard({
  code,
  view,
  discountPercent,
  isPending,
  error,
  onAccept,
}: JoinInviteCardProps): JSX.Element {
  const canAccept =
    view.kind === "signedOut" ||
    view.kind === "needsEnableTrading" ||
    view.kind === "acceptable" ||
    view.kind === "loading";

  return (
    <div
      className="bg-card rounded-container mx-auto flex w-full max-w-[440px] flex-col gap-4 p-6"
      data-testid="join-invite-card"
      data-view={view.kind}
    >
      <h1 className="text-foreground text-display-sm font-extrabold tracking-[-0.03em]">
        <Trans>You are invited</Trans>
      </h1>

      {view.kind === "invalidCode" ? (
        <p className="text-muted-foreground text-body-lg" data-testid="join-invalid-code">
          <Trans>This referral link is not valid.</Trans>
        </p>
      ) : (
        <>
          <div>
            <div className="text-muted-foreground text-body-lg">
              <Trans>Referral code</Trans>
            </div>
            <div className="text-foreground text-headline font-mono" data-testid="join-code">
              {code}
            </div>
          </div>
          {discountPercent !== undefined && (
            <p className="text-muted-foreground text-body-lg" data-testid="join-discount">
              <Trans>Get a {formatBenefitPercent(discountPercent)}% fee discount.</Trans>
            </p>
          )}
        </>
      )}

      {view.kind === "signedOut" && (
        <p className="text-muted-foreground text-body-lg" data-testid="join-signed-out">
          <Trans>Connect a wallet to accept this invitation.</Trans>
        </p>
      )}
      {view.kind === "needsEnableTrading" && (
        <p className="text-muted-foreground text-body-lg" data-testid="join-needs-enable-trading">
          <Trans>Enable Trading to accept this invitation.</Trans>
        </p>
      )}
      {view.kind === "bound" && (
        <p className="text-muted-foreground text-body-lg" data-testid="join-bound">
          <Trans>You are already using code {view.code}. It cannot be changed.</Trans>
        </p>
      )}
      {view.kind === "volumeLocked" && (
        <p className="text-muted-foreground text-body-lg" data-testid="join-locked">
          <Trans>You cannot enter a code after &gt;$10,000 in volume.</Trans>
        </p>
      )}
      {error !== undefined && (
        <p role="alert" className="text-destructive text-body-lg" data-testid="join-error">
          <JoinErrorMessage error={error} />
        </p>
      )}

      {canAccept && (
        <Button
          type="button"
          data-testid="join-accept"
          disabled={view.kind === "loading"}
          loading={isPending}
          onClick={onAccept}
        >
          <Trans>Accept</Trans>
        </Button>
      )}
    </div>
  );
}
