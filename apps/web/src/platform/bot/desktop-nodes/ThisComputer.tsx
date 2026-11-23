// 「这台电脑」的本机接入（SIGLA-2248 / 2264，规格 §2 接入 / §10.2）：只在桌面壳里出现。
// 没接入 → 列表里一行说明 + 「Connect」（打开接入引导，见 DesktopOnboarding）；接入后这台电脑作为普通行排在列表第一（带
// 「This computer」标签），点进去是本机版详情。审批手机的二维码在本机详情里发起，接入引导第 3 步复用同一份内容。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { Laptop } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";

import { AddApprovalPhoneDialog, type ApproverPairing } from "./ApprovalPhones";
import { useThisComputer } from "./useThisComputer";

type PairingDialog = {
  readonly pairing: ApproverPairing;
  readonly baseline: readonly string[];
  readonly onboarding: boolean;
};

/** 「添加审批手机」的本机流程：执行器现出码 → 手机扫码 + 本机加固确认窗收尾；渲染层只看列表多没多出一部。 */
export function useApproverPairing() {
  const { host, status } = useThisComputer();
  const [dialog, setDialog] = useState<PairingDialog | null>(null);
  const start = async (onboarding: boolean) => {
    if (host === null || status === null) return;
    const baseline = status.approvers.map((approver) => approver.approverId);
    const result = await host.startApproverPairing();
    setDialog({
      pairing: result.ok
        ? { kind: "code", code: result.code, expiresAt: result.expiresAt }
        : { kind: "failed" },
      baseline,
      onboarding,
    });
  };
  return { status, dialog, start, close: () => setDialog(null) };
}

/** 本机审批手机弹窗（详情里的「Add phone…」；接入引导第 3 步嵌在引导对话框里，见 DesktopOnboarding）。 */
export function ApproverPairingDialog({
  dialog,
  approvers,
  approverConfirming,
  onRefresh,
  onClose,
}: {
  readonly dialog: PairingDialog | null;
  readonly approvers: readonly { readonly approverId: string; readonly deviceName: string }[];
  readonly approverConfirming: string | null;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
}) {
  return (
    <AddApprovalPhoneDialog
      open={dialog !== null}
      pairing={dialog?.pairing ?? null}
      baseline={dialog?.baseline ?? []}
      approvers={approvers}
      approverConfirming={approverConfirming}
      onboarding={dialog?.onboarding ?? false}
      onRefresh={onRefresh}
      onClose={onClose}
    />
  );
}

/** 列表里的「这台电脑 · Connect」行（本机还没接入时）；Connect 打开接入引导第 1 步。 */
export function ConnectThisComputer({ onConnect }: { readonly onConnect: () => void }) {
  const { t } = useLingui();
  const { host, status } = useThisComputer();
  if (host === null || status === null) return null;
  const removed = status.name !== null;
  return (
    <div
      className="flex items-center gap-3 px-3 py-2.5"
      data-testid="bot-settings-this-computer-connect-row"
    >
      <span
        aria-hidden="true"
        className="bg-fill-2 rounded-control text-muted-foreground flex size-8 shrink-0 items-center justify-center"
      >
        <Laptop className="size-4" strokeWidth={1.5} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body text-foreground font-medium">{t`This computer`}</span>
        <span className="text-label text-muted-foreground">
          {removed
            ? t`This computer was removed. Connect it again to let your bots use it.`
            : t`Let your bots read pages in Chrome on this Mac. You confirm every action here first.`}
        </span>
      </span>
      <Button
        type="button"
        size="small"
        data-testid="bot-settings-this-computer-connect"
        onClick={onConnect}
      >
        {t`Connect`}
      </Button>
    </div>
  );
}
