// 设置页「Trading」区（SIGLA-1830，ADR-0207 / 0217 §5）：所有者名下全部 bot 共用的 HL `sigla-bot` 委托授权。
// Web / 桌面不签：允许 / 续期 / 停用都由所有者 DO 签发 attested 请求，转成手机待签请求，手机签完自己交回 DO；
// 进度在全局「在手机上确认」弹窗里讲，这张卡只跟 DO 的视图（结局后重拉，链上确认中轮询）。
// 停用在点下那一刻生效（DO 当场销毁 key），手机那一步只是把链上授权收口。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { WalletErrorKind } from "@sigla/account";
import { walletErrorKindOf } from "@sigla/account/shell";
import type { BotOwnerSession } from "@sigla/bot";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import {
  useActivateDelegationOnPhone,
  useDelegations,
  useRevokeDelegationOnPhone,
  type CurrentDelegation,
  type DelegationApiFailure,
  type DelegationPhoneRelay,
} from "@sigla/trade-execution";
import { currentDelegation, DelegationError } from "@sigla/trade-execution/shell";
import { confirm } from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import { PhoneSignRequestExpiredError } from "@sigla/users/shell";

import { phoneSignRequester } from "@/platform/auth/paired-phone/pairedPhoneRuntime";

import { SettingsSection } from "./SettingsSection";

type Failure = "unfunded" | "confirming" | "busy" | "limit" | "unknown";

/** 服务端失败码 → 文案档（穷尽）。签名类失败只在手机上发生、手机自己讲，这里归 unknown。 */
const FAILURES: Readonly<Record<DelegationApiFailure, Failure>> = {
  account_not_funded: "unfunded",
  venue_unavailable: "confirming",
  already_submitted: "confirming",
  request_in_flight: "confirming",
  pending_agent_removal: "busy",
  agent_already_used: "unknown",
  request_expired: "unknown",
  request_not_found: "unknown",
  session_invalid: "unknown",
  access_denied: "unknown",
  phone_required: "unknown",
  payload_mismatch: "unknown",
  nonce_out_of_window: "unknown",
  signer_mismatch: "unknown",
  agent_limit_reached: "limit",
  rejected: "unknown",
  unknown: "unknown",
};

/** 视图上的最近一次提交失败。链上确认中 / 已生效时不挂——那不是当前要处理的拒绝。 */
function persistedSubmitFailure(
  current: CurrentDelegation,
): "agent_limit_reached" | "rejected" | null {
  if (current.phase !== "none") return null;
  const reason = current.delegation?.lastSubmitFailure?.reason ?? null;
  return reason === "agent_limit_reached" || reason === "rejected" ? reason : null;
}

/** 手机上拒绝 / 本机取消 / 过期：弹窗已讲完结局，卡片不再挂错误。 */
function failureOf(error: unknown, walletErrorKind: WalletErrorKind | null): Failure | null {
  if (error === null || error === undefined) return null;
  if (error instanceof PhoneSignRequestExpiredError) return null;
  if (error instanceof DelegationError) return FAILURES[error.failure];
  return walletErrorKind === "userRejected" ? null : "unknown";
}

const relay: DelegationPhoneRelay = (authorization) =>
  phoneSignRequester.requestBotDelegation(authorization);

export function DelegationSection({
  session,
  demand,
}: {
  readonly session: BotOwnerSession;
  readonly demand: MarketDataDemand;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const delegations = useDelegations(session, demand);
  const activate = useActivateDelegationOnPhone(session, relay);
  const revoke = useRevokeDelegationOnPhone(session, relay);
  const activateErrorKind = walletErrorKindOf(activate.error);
  const revokeErrorKind = walletErrorKindOf(revoke.error);
  if (delegations.data === undefined) return null;

  // 「现在」取这份视图拉到的时刻（纯）：服务端 GET 前已巡检过期，客户端只兜底「拉到之后才过期」
  const current = currentDelegation(delegations.data.delegations, "hl", delegations.dataUpdatedAt);
  const active = current.phase === "active";
  const confirming = current.phase === "confirming";
  const until =
    active && current.delegation !== null
      ? i18n.date(new Date(current.delegation.validUntil), { dateStyle: "medium" })
      : null;
  const status = {
    active:
      until === null
        ? t({ message: "Off", context: "toggle-state" })
        : i18n._(msg({ message: `On until ${ph({ until })}` })),
    confirming: t`Confirming on Hyperliquid…`,
    none: t({ message: "Off", context: "toggle-state" }),
  }[current.phase];
  const canRevoke = active || confirming;
  const finishTurningOff = !canRevoke && current.turningOff;
  const persisted = persistedSubmitFailure(current);
  const activateFailure = confirming ? null : failureOf(activate.error, activateErrorKind);
  const revokeFailure =
    canRevoke || finishTurningOff ? failureOf(revoke.error, revokeErrorKind) : null;
  // 视图里的 HL 拒绝是手机批准之后才发生的，mutation 那时已经成功。优先讲视图上的原因。
  const failure = persisted !== null ? null : (revokeFailure ?? activateFailure);
  const failureText: Record<Failure, string> = {
    unfunded: t`Deposit to this account first, then try again.`,
    confirming: t`Hyperliquid hasn’t confirmed yet. Check back in a moment.`,
    busy: t`Hyperliquid is still finishing a previous change. Try again in a minute.`,
    limit: t`Hyperliquid has no free agent slot for this account. Log out a computer in Devices to free one.`,
    unknown:
      revokeFailure !== null
        ? t`Couldn’t turn off bot trading. Check your connection and try again.`
        : t`Couldn’t send the request to your phone. Check your connection and try again.`,
  };
  const busy = activate.isPending || revoke.isPending;

  const turnOff = async () => {
    const ok = await confirm({
      title: t`Turn off bot trading?`,
      description: t`Your bots stop trading right away. Then approve on your phone to remove their access on Hyperliquid.`,
      confirmText: t`Turn off`,
      cancelText: t`Cancel`,
      confirmProps: { variant: "destructive" },
    });
    if (ok) revoke.mutate();
  };

  return (
    <SettingsSection title={t`Trading`} testId="bot-settings-delegation">
      <div className="flex items-start justify-between gap-4">
        <span className="flex flex-col gap-0.5">
          <span className="text-body-lg font-medium">{t`Bot trading`}</span>
          <span
            className="text-muted-foreground text-label"
            data-testid="bot-settings-delegation-status"
            data-phase={current.phase}
          >
            {status}
          </span>
          {current.expiringSoon && (
            <span className="text-warning text-label">
              {t`Expires soon. Renew to keep your bots trading.`}
            </span>
          )}
        </span>
        <div className="flex shrink-0 gap-2">
          {current.phase === "none" && !finishTurningOff && (
            <Button
              variant="primary"
              size="regular"
              loading={activate.isPending}
              disabled={busy}
              onClick={() => activate.mutate()}
              data-testid="bot-settings-delegation-activate"
            >
              {t`Allow bots to trade`}
            </Button>
          )}
          {active && (
            <Button
              variant="secondary"
              size="regular"
              loading={activate.isPending}
              disabled={busy}
              onClick={() => activate.mutate()}
              data-testid="bot-settings-delegation-renew"
            >
              {t`Renew for 90 days`}
            </Button>
          )}
          {canRevoke && (
            <Button
              variant="destructive"
              size="regular"
              loading={revoke.isPending}
              disabled={busy}
              onClick={() => void turnOff()}
              data-testid="bot-settings-delegation-revoke"
            >
              {t`Turn off`}
            </Button>
          )}
          {finishTurningOff && (
            <Button
              variant="secondary"
              size="regular"
              loading={revoke.isPending}
              disabled={busy}
              onClick={() => revoke.mutate()}
              data-testid="bot-settings-delegation-finish-revoke"
            >
              {t`Finish turning off`}
            </Button>
          )}
        </div>
      </div>
      <p className="text-muted-foreground text-label">
        {t`Lets your bots place and manage orders on Hyperliquid for this account. They can’t withdraw or transfer funds. Lasts up to 90 days. Changes are approved on your phone.`}
      </p>
      {failure !== null && (
        <p
          className="text-destructive text-label"
          role="alert"
          data-testid="bot-settings-delegation-error"
        >
          {failureText[failure]}
        </p>
      )}
      {persisted === "agent_limit_reached" && (
        <p
          className="text-destructive text-label"
          role="alert"
          data-testid="bot-settings-delegation-error"
        >
          {failureText.limit}{" "}
          <Link
            to="/$locale/settings/$section"
            params={{ locale, section: "devices" }}
            data-testid="bot-settings-delegation-devices"
          >
            {t`Devices`}
          </Link>
        </p>
      )}
      {persisted === "rejected" && (
        <p
          className="text-destructive text-label"
          role="alert"
          data-testid="bot-settings-delegation-error"
        >
          {t`Hyperliquid didn’t accept this approval. Try again.`}
        </p>
      )}
    </SettingsSection>
  );
}
