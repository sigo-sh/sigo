// 私信的消息请求条（ADR-0252 §3 / §4，SIGLA-2137 + 2138）：收件人看到发送者的交易信誉（账户年龄 / 30D 成交量 /
// 账户价值档位 / 垃圾信号）与「接受 / 删除」，回复也算接受；发送者用掉那一条后，输入栏换成说明。
// 交易数据取自公开用户卡 + 交易员页读模型（HL 权威），金额只给档位。安全条归 SIGLA-2146，照稿还原归 SIGLA-2149。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type { AccountValueTier, DmRequestAction, DmRequestSpamSignal } from "@sigla/social";
import { Button } from "@sigla/uikit/ui/button";

import { formatCompactUsd } from "@/platform/format/amountFormat";
import type { DmRequestReputation } from "@/platform/social/useDmRequestReputation";

export function DmIncomingRequestBanner({
  peerName,
  reputation,
  spamSignal,
  sharedGroup,
  onRespond,
  onBlockAndReport,
}: {
  peerName: string;
  reputation: DmRequestReputation;
  /** 「可能是垃圾」的依据；null = 正常请求。 */
  spamSignal: DmRequestSpamSignal | null;
  /** 双方同在某一个群（ADR-0282 §7，SIGLA-2304）：显示固定安全提示。 */
  sharedGroup: boolean;
  /** 接受 / 删除；返回是否成功。 */
  onRespond: (action: DmRequestAction) => Promise<boolean>;
  /** 打开「Block and report」举报弹窗（SIGLA-2148 定稿）。 */
  onBlockAndReport: () => void;
}) {
  const { t } = useLingui();
  const [pending, setPending] = useState<DmRequestAction | null>(null);
  const [failed, setFailed] = useState(false);
  const respond = async (action: DmRequestAction) => {
    setPending(action);
    setFailed(false);
    const ok = await onRespond(action);
    setPending(null);
    setFailed(!ok);
  };
  return (
    <div
      data-testid="dm-request-banner"
      className="bg-fill rounded-container flex flex-col gap-3 px-4 py-3"
    >
      <div className="flex flex-col gap-1">
        <p className="text-body text-foreground font-medium">
          <Trans>{peerName} wants to message you</Trans>
        </p>
        <p className="text-caption text-muted-foreground">
          {t`You don’t follow them. They won’t see that you’ve read this until you accept. Replying also accepts.`}
        </p>
      </div>
      <RequestReputation reputation={reputation} />
      {spamSignal !== null && <SpamSignal signal={spamSignal} />}
      {sharedGroup && (
        <p data-testid="dm-request-shared-group" className="text-caption text-muted-foreground">
          <Trans>
            Sigla staff and group admins never DM you asking for assets or seed phrases.
          </Trans>
        </p>
      )}
      {failed && (
        <p className="text-caption text-destructive">{t`Something went wrong. Try again.`}</p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          size="small"
          variant="outline"
          data-testid="dm-request-delete"
          loading={pending === "delete"}
          disabled={pending !== null}
          onClick={() => void respond("delete")}
        >
          {t`Delete`}
        </Button>
        <Button
          type="button"
          size="small"
          variant="outline"
          data-testid="dm-request-block-report"
          disabled={pending !== null}
          onClick={onBlockAndReport}
        >
          {t`Block and report`}
        </Button>
        <Button
          type="button"
          size="small"
          variant="primary"
          data-testid="dm-request-accept"
          loading={pending === "accept"}
          disabled={pending !== null}
          onClick={() => void respond("accept")}
        >
          {t`Accept`}
        </Button>
      </div>
    </div>
  );
}

/** 发送者的交易信誉：账户年龄 + 30D 成交量 + 账户价值档位（金额只给档位）。 */
function RequestReputation({ reputation }: { reputation: DmRequestReputation }) {
  const { t, i18n } = useLingui();
  const joined = joinedLabel(reputation.joinedAt, (at) =>
    i18n.date(at, { year: "numeric", month: "short" }),
  );
  return (
    <dl
      data-testid="dm-request-reputation"
      className="bg-fill-2 rounded-container grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-3 py-2"
    >
      <dt className="text-caption text-muted-foreground">
        <Trans>Account</Trans>
      </dt>
      <dd
        className="text-caption text-foreground text-right tabular-nums"
        data-testid="dm-request-joined"
      >
        {joined ?? t`Unknown`}
      </dd>
      <dt className="text-caption text-muted-foreground">
        <Trans>30D volume</Trans>
      </dt>
      <dd
        className="text-caption text-foreground text-right tabular-nums"
        data-testid="dm-request-volume"
      >
        {reputation.statsPrivate ? t`Private` : formatCompactUsd(reputation.volume30d)}
      </dd>
      <dt className="text-caption text-muted-foreground">
        <Trans>Account value</Trans>
      </dt>
      <dd
        className="text-caption text-foreground text-right tabular-nums"
        data-testid="dm-request-tier"
      >
        {reputation.statsPrivate ? (
          t`Private`
        ) : (
          <AccountValueTierLabel tier={reputation.accountValueTier} />
        )}
      </dd>
    </dl>
  );
}

function AccountValueTierLabel({ tier }: { tier: AccountValueTier | null }) {
  const { t } = useLingui();
  if (tier === null) return <>{"--"}</>;
  switch (tier) {
    case "under_1k":
      return <>{t`Under $1K`}</>;
    case "1k_10k":
      return <>{t`$1K – $10K`}</>;
    case "10k_100k":
      return <>{t`$10K – $100K`}</>;
    case "100k_1m":
      return <>{t`$100K – $1M`}</>;
    case "over_1m":
      return <>{t`Over $1M`}</>;
  }
}

/** 「可能是垃圾」的依据：被多人举报 / 请求里带链接 / 新账户（ADR-0252 §3）。 */
function SpamSignal({ signal }: { signal: DmRequestSpamSignal }) {
  const { t } = useLingui();
  let reason: string;
  if (signal === "reported") reason = t`Multiple people reported this account.`;
  else if (signal === "link") reason = t`This request contains a link.`;
  else reason = t`This account is new.`;
  return (
    <p data-testid="dm-request-spam" data-signal={signal} className="text-caption text-warning">
      <Trans>Possible spam</Trans> · {reason}
    </p>
  );
}

function joinedLabel(joinedAt: string | null, format: (at: Date) => string): string | null {
  if (joinedAt === null) return null;
  const at = new Date(joinedAt);
  if (!Number.isFinite(at.getTime())) return null;
  return format(at);
}

export function DmOutgoingRequestNote({ peerName }: { peerName: string }) {
  return (
    <p
      data-testid="dm-request-locked"
      className="text-caption text-muted-foreground bg-fill rounded-container px-4 py-3 text-center"
    >
      <Trans>You can send more messages once {peerName} accepts your request.</Trans>
    </p>
  );
}
