/**
 * JoinPage —— `/$locale/join/$code` 邀请深链（SIGLA-1389）。官方登录后自动 `setReferrer`；Sigla 改为
 * 落地页一个明确的 Accept（`setReferrer` 不可改，写动作只由明确用户意图触发）。
 * 未登录 / 未 Enable Trading 时点 Accept = `action.run()` 拉起对应门 UI，门开了不自动补提交，用户再点一次。
 * 已绑定 / 受限由读模型直接判定，不发请求。
 */
import { useState, type JSX } from "react";
import { useLingui } from "@lingui/react/macro";
import { useParams } from "@tanstack/react-router";

import { useMasterAddress } from "@sigla/account";
import { useEnterCodeAction, useReferral } from "@sigla/referrals";
import { normalizeJoinCode, resolveJoinInviteView } from "@sigla/referrals/shell";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress } from "@sigla/shared-kernel";

import { runWithWriteFeedback } from "@/account/components/account-activity/writeFeedback";
import { useNavigate } from "@/platform/routing/useNavigate";

import { JoinInviteCard } from "./JoinInviteCard";

export function JoinPage(): JSX.Element {
  const { t } = useLingui();
  const navigate = useNavigate();
  const { code: rawCode } = useParams({ strict: false });
  const code = normalizeJoinCode(rawCode ?? "");
  const masterAddress = useMasterAddress();
  const address = masterAddress ? asAddress(masterAddress.toLowerCase()) : undefined;
  const referral = useReferral(address, ACTIVE_MARKET_DATA_DEMAND);
  const overview = referral.data;
  const [error, setError] = useState<string | undefined>(undefined);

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

  const accept = async (): Promise<void> => {
    setError(undefined);
    const outcome = await runWithWriteFeedback(action, {
      success: (result) =>
        result.status === "success"
          ? { tone: "success", message: t`Referral code entered` }
          : { tone: "error", message: result.error },
      error: (e) => (e instanceof Error ? e.message : String(e)),
    });
    if (outcome?.ran !== true) return;
    if (outcome.result.status === "success") navigate("/referrals");
    else setError(outcome.result.error);
  };

  return (
    <main data-testid="join-page" className="bg-background flex min-h-0 flex-1 overflow-auto p-4">
      <div className="m-auto w-full">
        <JoinInviteCard
          code={code}
          view={view}
          discountPercent={discountPercent}
          isPending={action.isPending}
          error={error}
          onAccept={() => void accept()}
        />
      </div>
    </main>
  );
}
