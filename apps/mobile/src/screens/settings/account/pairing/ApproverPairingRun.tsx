// 扫码添加审批手机（SIGLA-2252，规格 §4.4 第 2 步 / §10.4）：扫到电脑上的「添加审批手机」码 → 在本机安全硬件里取（没有就生成）
// 审批密钥 → 算 `mac` 经 DO 交给电脑 → 等电脑上有人在加固确认窗里点「添加」→ 结果页。
// 手机这边没有任何「放宽」按钮：钉不钉由电脑上的硬件点击决定（ADR-0275 §5），这里只显示结论。
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";

import {
  useDesktopApproverPairing,
  usePairDesktopApprover,
  type DesktopApproverPairingCode,
  type DesktopApproverPairingState,
} from "@sigla/execution-target";
import { BotDesktopNodesError } from "@sigla/execution-target/shell";

import {
  approverKeyTag,
  approverPairingResponse,
} from "../../../../platform/desktop-approval/approvalKey";
import { approvalKeyNative } from "../../../../platform/desktop-approval/approvalKeyNative";
import { loginInstallationInfo } from "../../../../platform/users/loginInstallationInfo";
import { Button, IconHero, Spinner, type IconName } from "../../../../ui";
import { useBotOwnerSession } from "../../../bot/useBotOwnerSession";
import { ProblemCard } from "./ProblemCard";

/** 结果页的终态（含手机这一侧出的错）。 */
export type ApproverPairingProblem =
  | Exclude<DesktopApproverPairingState, "pending" | "added">
  | "offline"
  | "no_hardware"
  | "no_session"
  | "failed";

class NoSecureHardware extends Error {}

export function ApproverPairingRun({
  code,
  backdrop,
  onRescan,
}: {
  readonly code: DesktopApproverPairingCode;
  readonly backdrop: (content: ReactNode) => ReactNode;
  readonly onRescan: () => void;
}) {
  const session = useBotOwnerSession();
  const pair = usePairDesktopApprover(session);
  const run = useMutation({
    mutationFn: async () => {
      if (session == null) throw new BotDesktopNodesError("session_invalid");
      const tag = approverKeyTag(session);
      const response = await approverPairingResponse(approvalKeyNative, tag, code).catch(
        (error: unknown) => {
          throw new NoSecureHardware(String(error));
        },
      );
      const { name } = await loginInstallationInfo();
      return pair.mutateAsync({
        nodeId: code.nodeId,
        approverPubKey: response.approverPubKey,
        deviceName: name,
        mac: response.mac,
      });
    },
  });
  const status = useDesktopApproverPairing(
    session,
    run.data === undefined ? null : { nodeId: code.nodeId, pairingId: run.data.pairingId },
  );

  // 扫到码即开始（同 PairingRun）：同步外部流程，一次挂载只发一次；二维码已过期就不发。
  const started = useRef(false);
  // 进屏那一刻判一次（扫到时已过期就不发）；之后的过期由电脑判。
  const [expired] = useState(() => code.expiresAt <= Date.now());
  useEffect(() => {
    if (started.current || expired || session == null) return;
    started.current = true;
    run.mutate();
  });

  if (session === undefined) return backdrop(<Waiting confirming={false} />);
  const problem: ApproverPairingProblem | null =
    session === null
      ? "no_session"
      : expired && run.isIdle
        ? "expired"
        : run.isError
          ? problemOf(run.error)
          : terminalPollError(status.error)
            ? problemOf(status.error)
            : status.data !== undefined && status.data !== "pending" && status.data !== "added"
              ? status.data
              : null;
  if (problem !== null) return backdrop(<ApproverProblem problem={problem} onRescan={onRescan} />);
  if (status.data === "added") return backdrop(<Added />);
  return backdrop(<Waiting confirming={run.data !== undefined} />);
}

/** 轮询出错：请求不存在（404）/ 会话失效才收尾；网络抖动等照常继续轮询。 */
function terminalPollError(error: unknown): boolean {
  return (
    error instanceof BotDesktopNodesError &&
    (error.failure === "not_found" || error.failure === "session_invalid")
  );
}

function problemOf(error: unknown): ApproverPairingProblem {
  if (error instanceof NoSecureHardware) return "no_hardware";
  if (error instanceof BotDesktopNodesError) {
    if (error.failure === "offline") return "offline";
    if (error.failure === "session_invalid") return "no_session";
    if (error.failure === "not_found") return "invalid";
  }
  return "failed";
}

function Waiting({ confirming }: { readonly confirming: boolean }) {
  const { t } = useLingui();
  return (
    <View
      testID="approver-pairing-waiting"
      className="flex-1 items-center justify-center gap-3 px-8"
    >
      <Spinner />
      <Text className="text-center text-body font-bold text-foreground">
        {confirming ? t`Confirm on your computer` : t`Checking the code…`}
      </Text>
      {confirming ? (
        <Text className="text-center text-label text-muted-foreground">
          {t`Click Add in the window on your computer to make this phone an approval phone.`}
        </Text>
      ) : null}
    </View>
  );
}

function Added() {
  const { t } = useLingui();
  const router = useRouter();
  return (
    <View testID="approver-pairing-added" className="flex-1 justify-center gap-6 px-8">
      <IconHero tone="long" icon="checkmark-circle-outline" title={t`Approval phone added`}>
        {t`When you’re away from that computer, Bot will ask you here before it does anything on it.`}
      </IconHero>
      <Button
        variant="secondary"
        testID="approver-pairing-done"
        onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      >
        {t`Done`}
      </Button>
    </View>
  );
}

function ApproverProblem({
  problem,
  onRescan,
}: {
  readonly problem: ApproverPairingProblem;
  readonly onRescan: () => void;
}) {
  const { t } = useLingui();
  const copy: Record<ApproverPairingProblem, { icon: IconName; title: string; text: string }> = {
    denied: {
      icon: "close-circle-outline",
      title: t`Not added`,
      text: t`It wasn’t confirmed on the computer. To try again, show a new code there.`,
    },
    expired: {
      icon: "time-outline",
      title: t`This code has expired`,
      text: t`Codes last 2 minutes and work once. Show a new code on the computer and scan it.`,
    },
    invalid: {
      icon: "alert-circle-outline",
      title: t`Couldn’t verify this code`,
      text: t`This code isn’t from one of your computers, or it was changed. Show a new code on the computer.`,
    },
    unavailable: {
      icon: "alert-circle-outline",
      title: t`The computer couldn’t add this phone`,
      text: t`Check that Bot is allowed to use that computer, then show a new code there.`,
    },
    offline: {
      icon: "cloud-offline-outline",
      title: t`The computer is offline`,
      text: t`Make sure Sigla is open on that computer and connected, then scan again.`,
    },
    no_hardware: {
      icon: "lock-closed-outline",
      title: t`This phone can’t approve actions`,
      text: t`Approval phones need a secure chip to keep their key. Approve actions on the computer instead.`,
    },
    no_session: {
      icon: "person-circle-outline",
      title: t`Log in on this phone first`,
      text: t`Log in to Sigla on this phone with the same account, then scan the code again.`,
    },
    failed: {
      icon: "alert-circle-outline",
      title: t`Couldn’t add this phone`,
      text: t`Something went wrong. Try again with a new code.`,
    },
  };
  return (
    <ProblemCard
      testID={`approver-pairing-${problem}`}
      icon={copy[problem].icon}
      title={copy[problem].title}
      text={copy[problem].text}
      action={{ label: t`Scan again`, testID: "approver-pairing-rescan", onPress: onRescan }}
    />
  );
}
