// 手机批准动作确认（SIGLA-2253，规格 §4.2–§4.4，ADR-0274 §3 / §5）：推送点开落到这里（`desktop-approval?r=<requestId>`）。
// 拉这次确认的结构化动作 → 用本机审批密钥（Secure Enclave / StrongBox）签 `{ requestId, nodeId, actionHash, decision, ts }`
// → 经 DO 交给电脑；电脑验五项后才执行。等待中每 2 s 轮询：电脑上先点了，这里随即落定、按钮消失。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";

import {
  useDesktopApproval,
  useSubmitDesktopApproval,
  type DesktopApprovalRequestView,
} from "@sigla/execution-target";
import { BotDesktopNodesError } from "@sigla/execution-target/shell";

import { approverKeyTag, signDesktopApproval } from "../../platform/desktop-approval/approvalKey";
import { approvalKeyNative } from "../../platform/desktop-approval/approvalKeyNative";
import { Header, LoadingPanel, Screen, StatePanel } from "../../ui";
import { useBotOwnerSession } from "../bot/useBotOwnerSession";
import { DesktopApprovalCard } from "./DesktopApprovalCard";

type Decision = "allow_once" | "deny";

export function DesktopApprovalScreen() {
  const { t } = useLingui();
  const params = useLocalSearchParams<{ r?: string }>();
  const requestId = typeof params.r === "string" && params.r !== "" ? params.r : null;
  const session = useBotOwnerSession();
  const approval = useDesktopApproval(session, requestId);
  const submit = useSubmitDesktopApproval(session);
  const decide = useMutation({
    mutationFn: async ({
      view,
      decision,
    }: {
      view: DesktopApprovalRequestView;
      decision: Decision;
    }) => {
      if (session == null || view.approverId === null)
        throw new BotDesktopNodesError("not_approver");
      const ts = Date.now();
      const signature = await signDesktopApproval(approvalKeyNative, approverKeyTag(session), {
        requestId: view.requestId,
        nodeId: view.nodeId,
        actionHash: view.actionHash,
        decision,
        ts,
      });
      await submit.mutateAsync({
        requestId: view.requestId,
        approverId: view.approverId,
        decision,
        ts,
        signature,
      });
    },
  });

  const view = approval.data;
  return (
    <Screen surface="grouped">
      <Header title={t`Approve on your computer`} />
      {view !== undefined ? (
        <DesktopApprovalCard
          view={view}
          busy={decide.isPending ? (decide.variables?.decision ?? null) : null}
          error={decide.isError ? <SubmitError error={decide.error} /> : null}
          onAllow={() => decide.mutate({ view, decision: "allow_once" })}
          onDeny={() => decide.mutate({ view, decision: "deny" })}
        />
      ) : session === null || requestId === null || approval.isError ? (
        <Unavailable loggedIn={session !== null} />
      ) : (
        <LoadingPanel label={t`Loading the request…`} />
      )}
    </Screen>
  );
}

/** 拉不到批准卡：没登录 / 请求已清掉或属于本机另一个账户。 */
function Unavailable({ loggedIn }: { readonly loggedIn: boolean }) {
  const { t } = useLingui();
  return (
    <View className="px-gutter pt-3">
      <StatePanel
        testID="desktop-approval-unavailable"
        message={
          loggedIn
            ? t`This request is no longer available. It may have expired, or it belongs to another account on this phone.`
            : t`Log in on this phone with the same account to approve actions on your computer.`
        }
      />
    </View>
  );
}

/** 提交失败的说明：已有结论 / 电脑离线 / 不是审批手机 / 签名硬件出错。 */
function SubmitError({ error }: { readonly error: Error }) {
  const { t } = useLingui();
  if (error instanceof BotDesktopNodesError) {
    if (error.failure === "resolved") return <>{t`This request was already answered.`}</>;
    if (error.failure === "offline")
      return <>{t`The computer is offline, so it can’t receive your answer.`}</>;
    if (error.failure === "not_approver")
      return <>{t`This phone isn’t an approval phone for that computer.`}</>;
  }
  return <>{t`Couldn’t send your answer. Try again.`}</>;
}
