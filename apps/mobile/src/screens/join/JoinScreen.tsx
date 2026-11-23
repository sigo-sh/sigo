// `sigla://join/<code>` 邀请深链落地屏（SIGLA-1390，同 web SIGLA-1389 `JoinPage`）。官方登录后自动 `setReferrer`；
// Sigla 改为落地页一个明确的 Accept（`setReferrer` 不可改，写动作只由明确用户意图触发）。
// 未登录 / 未 Enable Trading 时点 Accept = `action.run()` 拉起对应门 UI，门开了不自动补提交，用户再点一次。
// 已绑定 / 受限由读模型直接判定，不发请求。态判定全在内核 `resolveJoinInviteView`。
import { useState } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import { useEnterCodeAction, useReferral, type JoinInviteView } from "@sigla/referrals";
import { normalizeJoinCode, resolveJoinInviteView } from "@sigla/referrals/shell";
// 保留调用名：Lingui 占位符注释记的是调用表达式（改名即 .po 漂移）。
import { formatTrimmedPercent as formatReferralPercent } from "@sigla/shared-kernel";

import { useAuthedAddress } from "../../platform/auth/AuthGate";
import { notify } from "../../platform/feedback/feedback";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { Button, Card, FieldError, Header, Screen, StatePanel } from "../../ui";
import { useSetReferrerErrorText } from "../referrals/referralCopy";

/** 可点 Accept 的态：loading 禁用，其余三态点击即「门 UI / 提交」。 */
function canAccept(view: JoinInviteView): boolean {
  return (
    view.kind === "signedOut" ||
    view.kind === "needsEnableTrading" ||
    view.kind === "acceptable" ||
    view.kind === "loading"
  );
}

export function JoinScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const { code: rawCode } = useLocalSearchParams<{ code?: string }>();
  const code = normalizeJoinCode(rawCode ?? "");
  const address = useAuthedAddress();
  const referral = useReferral(address, useScreenDemand());
  const overview = referral.data;
  const [error, setError] = useState<string | undefined>(undefined);
  const errorText = useSetReferrerErrorText();

  // 读模型未到时按 enterable 占位：此时 view 为 loading / signedOut，Accept 提交不了（loading 禁用，signedOut 被门挡）。
  const action = useEnterCodeAction({
    code: code ?? "",
    availability: overview?.enterCode ?? { kind: "enterable" },
  });

  const view = resolveJoinInviteView({
    code,
    signedIn: address !== undefined,
    availability: overview?.enterCode,
    needsEnableTrading:
      action.reason?.kind === "gate" && action.reason.gate === "NeedsEnableTrading",
  });

  // 折扣只在读模型确有 `benefits` 时展示数字（缺席不回落默认值：被推荐人视角下默认值不是该邀请的口径证据）。
  const state = overview?.state;
  const discountPercent =
    state?.stage === "ready" ? state.benefits?.referralDiscountPercent : undefined;

  const accept = async () => {
    setError(undefined);
    try {
      const outcome = await action.run();
      if (!outcome.ran) return;
      if (outcome.result.status === "success") {
        notify(t`Referral code entered`, "success");
        router.replace("/referrals");
      } else {
        setError(errorText(outcome.result.error));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Screen surface="grouped" testID="join-screen">
      {/* 冷启深链时栈里只有本屏：back 无历史可退，回落首页 */}
      <Header title={t`Referrals`} border={false} />
      <View className="flex-1 justify-center px-gutter">
        <Card testID="join-invite-card" pad="xl">
          <View className="gap-3.5" accessibilityLabel={view.kind}>
            <Text className="text-headline font-extrabold text-foreground">{t`You are invited`}</Text>

            {view.kind === "invalidCode" ? (
              <Text
                testID="join-invalid-code"
                className="font-normal text-body text-muted-foreground"
              >
                {t`This referral link is not valid.`}
              </Text>
            ) : (
              <>
                <View>
                  <Text className="font-normal text-label text-muted-foreground">{t`Referral code`}</Text>
                  <Text testID="join-code" className="font-mono text-headline text-foreground">
                    {code}
                  </Text>
                </View>
                {discountPercent !== undefined && (
                  <Text
                    testID="join-discount"
                    className="font-normal text-body text-muted-foreground"
                  >
                    <Trans>Get a {formatReferralPercent(discountPercent)}% fee discount.</Trans>
                  </Text>
                )}
              </>
            )}

            {view.kind === "signedOut" && (
              <Text
                testID="join-signed-out"
                className="font-normal text-body text-muted-foreground"
              >
                {t`Connect a wallet to accept this invitation.`}
              </Text>
            )}
            {view.kind === "needsEnableTrading" && (
              <Text
                testID="join-needs-enable-trading"
                className="font-normal text-body text-muted-foreground"
              >
                {t`Enable Trading to accept this invitation.`}
              </Text>
            )}
            {view.kind === "bound" && (
              <Text testID="join-bound" className="font-normal text-body text-muted-foreground">
                <Trans>You are already using code {view.code}. It cannot be changed.</Trans>
              </Text>
            )}
            {view.kind === "volumeLocked" && (
              <Text testID="join-locked" className="font-normal text-body text-muted-foreground">
                {t`You cannot enter a code after >$10,000 in volume.`}
              </Text>
            )}
            {error !== undefined && canAccept(view) && (
              <FieldError testID="join-error" size="lg">
                {error}
              </FieldError>
            )}

            {referral.isError && (
              <StatePanel
                testID="join-load-error"
                size="sm"
                tone="short"
                message={t`Referral data unavailable`}
                onRetry={() => void referral.refetch()}
              />
            )}

            {canAccept(view) && (
              <Button
                testID="join-accept"
                size="large"
                full
                disabled={view.kind === "loading" || action.isPending}
                onPress={() => void accept()}
              >
                {t`Accept`}
              </Button>
            )}
          </View>
        </Card>
      </View>
    </Screen>
  );
}
