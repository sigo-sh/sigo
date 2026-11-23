// 私信的消息请求条（ADR-0252 §3 / §4，SIGLA-2137 + 2138）：收件人看到发送者的交易信誉（账户年龄 / 30D 成交量 /
// 账户价值档位 / 垃圾信号）与「接受 / 删除」，回复也算接受；发送者用掉那一条后，输入栏换成说明。
// 交易数据取自公开用户卡 + 交易员页读模型（HL 权威），金额只给档位。安全条归 SIGLA-2146，照稿还原归 SIGLA-2150。
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type { AccountValueTier, DmRequestAction, DmRequestSpamSignal } from "@sigla/social";

import { compactUsd } from "../../platform/format/compactUsd";
import type { DmRequestReputation } from "../../platform/social/useDmRequestReputation";
import { Button, FieldError } from "../../ui";

export function DmIncomingRequestBanner({
  peerName,
  reputation,
  spamSignal,
  sharedGroup,
  onRespond,
  onBlockAndReport,
}: {
  readonly peerName: string;
  readonly reputation: DmRequestReputation;
  /** 「可能是垃圾」的依据；null = 正常请求。 */
  readonly spamSignal: DmRequestSpamSignal | null;
  /** 双方同在某一个群（ADR-0282 §7，SIGLA-2304）：显示固定安全提示。 */
  readonly sharedGroup?: boolean;
  /** 接受 / 删除；返回是否成功。 */
  readonly onRespond: (action: DmRequestAction) => Promise<boolean>;
  /** Block and report（SIGLA-2148 定稿）：举报请求消息 + 屏蔽发送者 + 删请求。 */
  readonly onBlockAndReport?: () => void;
}) {
  const { t, i18n } = useLingui();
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
    <View
      testID="dm-request-banner"
      className="mx-gutter mb-2 gap-3 rounded-card bg-fill px-4 py-3"
    >
      <View className="gap-1">
        <Text className="text-body font-semibold text-foreground">
          {i18n._(msg({ message: `${ph({ name: peerName })} wants to message you` }))}
        </Text>
        <Text className="text-caption text-muted-foreground">
          {t`You don’t follow them. They won’t see that you’ve read this until you accept. Replying also accepts.`}
        </Text>
      </View>
      <RequestReputation reputation={reputation} />
      {spamSignal !== null && <SpamSignal signal={spamSignal} />}
      {sharedGroup === true && (
        <Text testID="dm-request-shared-group" className="text-caption text-muted-foreground">
          <Trans>
            Sigla staff and group admins never DM you asking for assets or seed phrases.
          </Trans>
        </Text>
      )}
      {failed && <FieldError size="sm">{t`Something went wrong. Try again.`}</FieldError>}
      <View className="flex-row gap-2">
        <Button
          testID="dm-request-delete"
          variant="secondary"
          size="regular"
          className="flex-1"
          loading={pending === "delete"}
          disabled={pending !== null}
          onPress={() => void respond("delete")}
        >
          {t`Delete`}
        </Button>
        <Button
          testID="dm-request-accept"
          size="regular"
          className="flex-1"
          loading={pending === "accept"}
          disabled={pending !== null}
          onPress={() => void respond("accept")}
        >
          {t`Accept`}
        </Button>
      </View>
      {onBlockAndReport !== undefined && (
        <Button
          testID="dm-request-block-and-report"
          variant="link"
          size="small"
          className="self-center"
          onPress={onBlockAndReport}
        >
          {t`Block and report`}
        </Button>
      )}
    </View>
  );
}

/** 发送者的交易信誉：账户年龄 + 30D 成交量 + 账户价值档位（金额只给档位）。 */
function RequestReputation({ reputation }: { reputation: DmRequestReputation }) {
  const { t, i18n } = useLingui();
  const joined =
    reputation.joinedAt === null
      ? null
      : i18n.date(new Date(reputation.joinedAt), { year: "numeric", month: "short" });
  return (
    <View testID="dm-request-reputation" className="gap-1 rounded-sm bg-fill-2 px-3 py-2">
      <ReputationRow testID="dm-request-joined" label={t`Account`} value={joined ?? t`Unknown`} />
      <ReputationRow
        testID="dm-request-volume"
        label={t`30D volume`}
        value={
          reputation.statsPrivate
            ? t`Private`
            : reputation.volume30d === undefined
              ? "--"
              : compactUsd(reputation.volume30d)
        }
      />
      <ReputationRow
        testID="dm-request-tier"
        label={t`Account value`}
        value={
          reputation.statsPrivate ? (
            t`Private`
          ) : (
            <AccountValueTierLabel tier={reputation.accountValueTier} />
          )
        }
      />
    </View>
  );
}

function ReputationRow({
  testID,
  label,
  value,
}: {
  readonly testID: string;
  readonly label: string;
  readonly value: ReactNode;
}) {
  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text className="text-caption text-muted-foreground">{label}</Text>
      <Text testID={testID} className="text-caption text-foreground tabular-nums">
        {value}
      </Text>
    </View>
  );
}

/**
 * 账户价值档位文案（金额只给档位）。`t` 宏只在**调用点**展开，不能把它当参数传进普通函数再调——
 * 那样绕过了宏，运行期拿裸模板串查 catalog 会渲染成空串（SIGLA-2138 verify 抓到）。
 */
function AccountValueTierLabel({ tier }: { readonly tier: AccountValueTier | null }) {
  const { t } = useLingui();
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
    default:
      return <>{"--"}</>;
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
    <Text testID="dm-request-spam" className="text-caption text-warning">
      <Trans>Possible spam</Trans> · {reason}
    </Text>
  );
}

export function DmOutgoingRequestNote({ peerName }: { readonly peerName: string }) {
  const { i18n } = useLingui();
  return (
    <View testID="dm-request-locked" className="mx-gutter mb-3 rounded-card bg-fill px-4 py-3">
      <Text className="text-center text-caption text-muted-foreground">
        {i18n._(
          msg({
            message: `You can send more messages once ${ph({ name: peerName })} accepts your request.`,
          }),
        )}
      </Text>
    </View>
  );
}
