/**
 * LinkStakingDialog —— Portfolio 顶栏「Link Staking」弹窗（SIGLA-1014，ADR-0164）。
 *
 * 结构照 HL 官方「Link Trading and Staking Accounts」：左框 = 当前钱包（只读，标签随角色对调），
 * 右框 = 对端地址；警示逐字照搬官方。官方之上 Sigla 加两道：自身地址挡回、签名前显式确认
 * （勾选，绑定到当前角色 + 对端地址）。状态 / 守卫 / 两步签名全在 `@sigla/staking` 的
 * `useStakingLink`；本组件只渲染并把结果落到 toast。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
import type { ReactNode } from "react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowDownUp } from "lucide-react";

import { useUnconfirmedWrite } from "@sigla/account";
import { classifyWalletError } from "@sigla/account/shell";
import { ACTIVE_MARKET_DATA_DEMAND, checksumAddress, shortenAddress } from "@sigla/shared-kernel";
import {
  useStakingLink,
  type StakingLinkPeerIssue,
  type StakingLinkRole,
  type StakingLinkState,
} from "@sigla/staking";
import { formatWriteError } from "@sigla/trading-kernel/headless";
import { useIsCompactViewport } from "@sigla/uikit/hooks/use-is-compact-viewport";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@sigla/uikit/ui/drawer";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupInput } from "@sigla/uikit/ui/input-group";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { submitToast } from "@sigla/uikit/ui/submit-toast";

import { UnconfirmedWriteNotice } from "@/platform/wallet/UnconfirmedWriteNotice";

function RoleLabel({ role }: { readonly role: StakingLinkRole }) {
  return role === "trading" ? <Trans>Trading Account</Trans> : <Trans>Staking Account</Trans>;
}

function LinkStatusBadge({ state }: { readonly state: StakingLinkState }) {
  switch (state.kind) {
    case "unlinked":
      return (
        <Badge data-testid="link-staking-status" data-status="unlinked">
          <Trans>Not linked</Trans>
        </Badge>
      );
    case "requested":
      return (
        <Badge data-testid="link-staking-status" data-status="requested" color="orange">
          <Trans>Awaiting staking account confirmation</Trans>
        </Badge>
      );
    case "linked":
      return (
        <Badge data-testid="link-staking-status" data-status="linked" color="green">
          <Trans>Linked</Trans>
        </Badge>
      );
  }
}

function peerIssueMessage(issue: StakingLinkPeerIssue | undefined): ReactNode {
  switch (issue) {
    case undefined:
    case "required":
      return null;
    case "invalidAddress":
      return <Trans>Enter a valid address</Trans>;
    case "selfAddress":
      return <Trans>You cannot link an account to itself</Trans>;
  }
}

function LinkedAccounts({
  state,
}: {
  readonly state: Extract<StakingLinkState, { kind: "linked" }>;
}) {
  return (
    <dl className="text-body flex flex-col gap-2" data-testid="link-staking-linked">
      {(["trading", "staking"] as const).map((role) => (
        <div key={role} className="flex flex-col gap-0.5">
          <dt className="text-muted-foreground text-label flex items-center gap-2">
            <RoleLabel role={role} />
            {state.role === role ? (
              <Badge size="sm">
                <Trans>You</Trans>
              </Badge>
            ) : null}
          </dt>
          <dd className="font-mono break-all">
            {checksumAddress(role === "trading" ? state.tradingUser : state.stakingUser)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function LinkStakingDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const isCompact = useIsCompactViewport();
  const link = useStakingLink({ demand: ACTIVE_MARKET_DATA_DEMAND });
  // 弹窗由 PortfolioHeader 条件挂载，关闭即卸载，锁随之复位。
  const unconfirmedWrite = useUnconfirmedWrite();
  const state = link.state.data;
  const showForm = state !== undefined && state.kind !== "linked";
  const issueMessage = peerIssueMessage(link.peerIssue);
  const requestedMessage = t`Staking link requested. Connect to your staking account address and enter your trading account address to complete the linking.`;

  const submit = async (): Promise<void> => {
    await submitToast({
      loading: t`Submitting…`,
      run: link.submit,
      resolve: (step) => ({
        tone: "success",
        message: step === "requested" ? requestedMessage : t`Staking account linked`,
      }),
      // 结果未确认：HL 可能已受理（链接是永久且不可撤销的），不得一键重发。
      // 用户拒签对齐官方：静默，不弹错误 toast（SIGLA-1371）。
      resolveError: (error) =>
        classifyWalletError(error) === "userRejected"
          ? null
          : unconfirmedWrite.resolveError(
              error,
              formatWriteError(error, i18n, msg`Failed to link the staking account`),
            ),
    });
  };

  const Header = isCompact ? DrawerHeader : DialogHeader;
  const Title = isCompact ? DrawerTitle : DialogTitle;
  const Description = isCompact ? DrawerDescription : DialogDescription;
  const Footer = isCompact ? DrawerFooter : DialogFooter;

  const body = (
    <>
      <Header
        className={
          isCompact
            ? "px-0 pt-0 group-data-[vaul-drawer-direction=bottom]/drawer-content:text-left"
            : undefined
        }
      >
        <Title>
          <Trans>Link Trading and Staking Accounts</Trans>
        </Title>
        <Description>
          <Trans>Apply staked HYPE trading discounts to your trading account.</Trans>
        </Description>
      </Header>

      <div className="text-label flex items-center justify-between gap-3">
        <span className="text-muted-foreground">
          <Trans>Status</Trans>
        </span>
        {state === undefined ? (
          link.state.isError ? (
            <span className="text-destructive">
              <Trans>Link status is unavailable</Trans>
            </span>
          ) : (
            <Skeleton className="h-5 w-24" />
          )
        ) : (
          <LinkStatusBadge state={state} />
        )}
      </div>

      {state?.kind === "linked" ? <LinkedAccounts state={state} /> : null}

      {showForm ? (
        <FieldGroup className="gap-3">
          {state.kind === "requested" ? (
            <Alert data-testid="link-staking-requested">
              <AlertDescription>{requestedMessage}</AlertDescription>
            </Alert>
          ) : null}
          <Field>
            <FieldLabel htmlFor="link-staking-self">
              <RoleLabel role={link.role} />
            </FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="link-staking-self"
                data-testid="link-staking-self"
                className="font-mono"
                value={link.self === undefined ? "" : shortenAddress(checksumAddress(link.self))}
                readOnly
              />
            </InputGroup>
          </Field>
          <Button
            type="button"
            variant="ghost"
            size="small"
            className="self-center"
            leftIcon={<ArrowDownUp className="size-3.5" />}
            disabled={link.isPending}
            onClick={link.switchRole}
          >
            <Trans>Switch roles</Trans>
          </Button>
          <Field data-invalid={issueMessage !== null}>
            <FieldLabel htmlFor="link-staking-peer">
              <RoleLabel role={link.peerRole} />
            </FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="link-staking-peer"
                data-testid="link-staking-peer"
                className="font-mono"
                placeholder="0x..."
                autoComplete="off"
                spellCheck={false}
                aria-invalid={issueMessage !== null}
                value={link.peer}
                disabled={link.isPending}
                onChange={(event) => link.setPeer(event.target.value)}
              />
            </InputGroup>
            {issueMessage === null ? null : <FieldError>{issueMessage}</FieldError>}
            <FieldDescription>
              <Trans>
                You must enter the staking account address first. Then, connect to your staking
                account address and enter your trading account address to complete the linking.
              </Trans>
            </FieldDescription>
            <FieldDescription>
              <Trans>The staking account must already hold HYPE in its staking balance.</Trans>
            </FieldDescription>
          </Field>
        </FieldGroup>
      ) : null}

      <Alert variant="destructive" data-testid="link-staking-warning">
        <AlertDescription>
          <Trans>
            This link is permanent. The staking account will have control over assets in the trading
            account. Do not link to a staking account you do not trust or control.
          </Trans>
        </AlertDescription>
      </Alert>

      {showForm ? (
        <>
          <Field orientation="horizontal">
            <Checkbox
              id="link-staking-acknowledge"
              data-testid="link-staking-acknowledge"
              checked={link.acknowledged}
              disabled={link.isPending}
              onCheckedChange={(checked) => link.setAcknowledged(checked === true)}
            />
            <FieldLabel htmlFor="link-staking-acknowledge" className="font-normal text-wrap">
              <Trans>
                I understand this link is permanent and cannot be undone, and I trust and control
                the other account.
              </Trans>
            </FieldLabel>
          </Field>
          {unconfirmedWrite.unconfirmed && <UnconfirmedWriteNotice />}
          <Footer>
            <Button
              type="button"
              data-testid="link-staking-submit"
              className="w-full"
              loading={link.isPending}
              disabled={!link.canSubmit || unconfirmedWrite.unconfirmed}
              onClick={() => void submit()}
            >
              <Trans>Confirm</Trans>
            </Button>
          </Footer>
        </>
      ) : null}
    </>
  );

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!link.isPending) onOpenChange(nextOpen);
  };

  if (isCompact) {
    return (
      <Drawer open={open} onOpenChange={handleOpenChange} dismissible={!link.isPending}>
        <DrawerContent
          className="gap-3 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+16px)]"
          data-testid="link-staking-dialog"
        >
          {body}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="link-staking-dialog">{body}</DialogContent>
    </Dialog>
  );
}
