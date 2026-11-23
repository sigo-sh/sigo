// 扫到码之后的一次登录（ADR-0208 §1 §4，设计稿 mobile-scan-sheet-confirm）：例外页（未登录 / 无名额）之外
// 不出任何 JS 页——进来即扫码 + 弹金库原生确认窗，完成后退回扫码前所在页 + toast，取消同样退回（配对作废）。
// 登录账户 = 此刻的活跃账户；扫错账户 = 取消 → 页头切账户 → 重扫。
import { useEffect, useRef, type ReactNode } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { activeSavedAccount } from "@sigla/account/shell";
import { useUserSession, useUserSessionActions } from "@sigla/users";

import { useSavedAccounts } from "../../../../platform/auth/useActiveSavedAccount";
import { notify } from "../../../../platform/feedback/feedback";
import { useMobileLocaleStore } from "../../../../platform/i18n/localeStore";
import {
  userSessionMetadataOf,
  type UserSessionMetadata,
} from "../../../../platform/users/userSessionAccess";
import { Button, Header, IconHero, Screen, Spinner, type IconName } from "../../../../ui";
import { useAccountDisplayName } from "../useAccountDisplayName";
import type { PairingGate } from "./pairingLogin";
import type { PairingProblem } from "./pairingProblem";
import { ProblemCard } from "./ProblemCard";
import { usePairingLogin } from "./usePhonePairing";

interface PairingRunProps {
  readonly pairingId: string;
  /** 扫码页的暗底（进行中 / 失败卡铺在上面）；例外页走常规主题整屏。 */
  readonly backdrop: (content: ReactNode) => ReactNode;
  /** 码不可用（过期 / 已用）：回扫码页就地说明。 */
  readonly onProblem: (problem: PairingProblem) => void;
}

export function PairingRun({ pairingId, backdrop, onProblem }: PairingRunProps) {
  const snapshot = useUserSession();
  const metadata = userSessionMetadataOf(snapshot);
  const accounts = useSavedAccounts();
  const active = activeSavedAccount(accounts);
  const displayName = useAccountDisplayName();

  if (metadata === null)
    // 冷启经 universal link 进来时会话还在恢复：等它定下再判「未登录」。
    return snapshot.status === "idle" || snapshot.status === "restoring" ? (
      backdrop(<Checking />)
    ) : (
      <PairingGatePage gate="no-session" />
    );
  return (
    // 会话换了（切账户 / 重新登录）⇒ 旧编排作废，按新会话重来。
    <PairingApprove
      key={`${metadata.walletAddress}:${metadata.revision}`}
      pairingId={pairingId}
      metadata={metadata}
      accountName={active === undefined ? null : displayName(active)}
      backdrop={backdrop}
      onProblem={onProblem}
    />
  );
}

function PairingApprove({
  pairingId,
  metadata,
  accountName,
  backdrop,
  onProblem,
}: PairingRunProps & {
  readonly metadata: UserSessionMetadata;
  readonly accountName: string | null;
}) {
  const { t, i18n } = useLingui();
  const leave = useLeaveScan();
  const locale = useMobileLocaleStore((state) => state.locale);
  const login = usePairingLogin({
    pairingId,
    metadata,
    accountName,
    signRequestsChannel: t`Computer requests`,
    locale,
  });

  const run = () =>
    login.mutate(undefined, {
      onSuccess: (outcome) => {
        if (outcome.kind === "done") {
          notify(
            i18n._(msg({ message: `Logged in on ${ph({ computer: outcome.computer })}` })),
            "success",
          );
          leave();
        } else if (outcome.kind === "cancelled") leave();
        else if (outcome.kind === "problem") onProblem(outcome.problem);
      },
    });

  // 进来即开始（扫到码 / universal link 落地都是这一跳）：同步外部流程，一次挂载只发一次。
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    run();
  });

  const outcome = login.data;
  if (outcome?.kind === "gate") return <PairingGatePage gate={outcome.gate} />;
  if (login.isError)
    return backdrop(
      <ProblemCard
        testID="scan-problem-failed"
        icon="alert-circle-outline"
        title={t`Couldn’t log in the computer`}
        text={t`Nothing was signed in your name on that computer. Try again.`}
        action={{ label: t`Try again`, testID: "pairing-retry", onPress: run }}
      />,
    );
  return backdrop(<Checking />);
}

function Checking() {
  const { t } = useLingui();
  return (
    <View testID="pairing-checking" className="flex-1 items-center justify-center gap-3">
      <Spinner />
      <Text className="text-label text-muted-foreground">{t`Checking the code…`}</Text>
    </View>
  );
}

/** 退回扫码前所在页；冷启经 universal link 直达时没有上一页，落首页。 */
function useLeaveScan() {
  const router = useRouter();
  return () => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };
}

/** 例外页（稿 state 调节项 no-session / no-room）：不出原生窗，说明怎么办后重扫。 */
function PairingGatePage({ gate }: { readonly gate: PairingGate }) {
  const { t } = useLingui();
  const router = useRouter();
  const snapshot = useUserSession();
  const { login } = useUserSessionActions();
  const copy: Record<
    PairingGate,
    { icon: IconName; title: string; text: string; cta: string; onPress: () => void }
  > = {
    "no-session": {
      icon: "person-circle-outline",
      title: t`Log in on this phone first`,
      text: t`Sigla on this phone isn’t logged in yet. It takes one Face ID, then scan the code again.`,
      cta: t`Log in`,
      onPress: () => {
        void login();
      },
    },
    "no-room": {
      icon: "alert-circle-outline",
      title: t`No room for another computer`,
      text: t`Hyperliquid limits how many trading keys this account can hold, and they’re all in use by other apps. Revoke one under Access on your account page, then scan again.`,
      cta: t`Open account`,
      // 占满名额的是别处的 agent（Sigla 电脑会被顶替，不会落到这页）：只有账户页 Access 能撤（SIGLA-1394 / SIGLA-2075）。
      onPress: () => router.replace("/account-detail"),
    },
  };
  const { icon, title, text, cta, onPress } = copy[gate];
  return (
    <Screen surface="plain" testID={`pairing-gate-${gate}`}>
      {/* 稿：例外页只有返回、无标题 */}
      <Header border={false} />
      <View className="flex-1 justify-center px-8">
        <IconHero tone="neutral" icon={icon} title={title}>
          {text}
        </IconHero>
      </View>
      <View className="px-gutter pb-8">
        <Button
          variant="primary"
          size="large"
          full
          testID={`pairing-gate-${gate}-cta`}
          loading={gate === "no-session" && snapshot.status === "authorizing"}
          onPress={onPress}
        >
          {cta}
        </Button>
      </View>
    </Screen>
  );
}
