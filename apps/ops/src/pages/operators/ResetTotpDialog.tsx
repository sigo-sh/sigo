/**
 * 重置他人 TOTP 的确认弹窗（SIG-258 review P1-6；ADR-0369 §6）：`access_admin` 在 Operators 页面对非自己的一行
 * 触发，调 `POST /api/ops/v1/auth/totp/reset`。服务端删凭据 + 未用恢复码 + 该人全部会话，备注进审计。
 * 不走六种目录弹窗（那一组都写目录），但同样必填备注、被拒不关弹窗。
 */
import { useState } from "react";

import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

import { opsErrorCode, type OperatorWire } from "../../platform/opsApi";
import { useRequiredNote } from "../../platform/useRequiredNote";
import { OpsNoteField } from "../../shell/OpsNoteField";
import { DialogAlertBox } from "./OperatorDialogParts";
import type { DialogAlert } from "./operatorsView";
import { useResetTotp } from "./useOperators";

function resetErrorOf(code: string): DialogAlert {
  switch (code) {
    case "OPERATOR_FORBIDDEN":
      return {
        title: "Only access admins can reset an authenticator",
        body: "Your role doesn’t include it. Ask an access admin to do it.",
      };
    case "OPERATOR_SELF_CHANGE":
      return {
        title: "You can’t reset your own authenticator",
        body: "Ask another access admin. If you lost your device, use a recovery code to sign in.",
      };
    case "OPERATOR_NOT_FOUND":
      return {
        title: "Operator not found",
        body: "This row is out of date. Reload the page and try again.",
      };
    default:
      return { title: "Couldn’t reset the authenticator", body: code };
  }
}

export function ResetTotpDialog({
  operator,
  onClose,
  onDone,
}: {
  readonly operator: OperatorWire;
  readonly onClose: () => void;
  readonly onDone: (message: string) => void;
}) {
  const reset = useResetTotp();
  const note = useRequiredNote();
  const [alert, setAlert] = useState<DialogAlert | null>(null);

  const confirm = () => {
    setAlert(null);
    const trimmed = note.take();
    if (trimmed === null) return;
    reset.mutate(
      { operatorId: operator.operatorId, note: trimmed },
      {
        onSuccess: () => onDone(`${operator.displayName}’s authenticator reset`),
        onError: (error) => setAlert(resetErrorOf(opsErrorCode(error))),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent role="alertdialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Reset {operator.displayName}’s authenticator?</DialogTitle>
          <DialogDescription className="text-body-lg">
            Their current authenticator stops working and they’re signed out everywhere. They’ll set
            up a new one at their next sign-in.
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="text-label bg-fill-3 rounded-control flex flex-col gap-0.5 px-3 py-2">
            <span className="text-muted-foreground">Operator</span>
            <span className="text-body break-words">
              {operator.displayName} · {operator.email}
            </span>
          </div>
          <ul className="text-label text-muted-foreground m-0 flex list-inside list-disc flex-col gap-1 p-0">
            <li>Unused recovery codes stop working too.</li>
            <li>Their directory entry, role and operator account stay as they are.</li>
            <li>They can still sign in with their email code and register a new authenticator.</li>
          </ul>
          <OpsNoteField
            id="ops-op-reset-totp-note"
            note={note}
            placeholder="Why? e.g. lost phone, new device"
          />
          {alert !== null && <DialogAlertBox alert={alert} />}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="small" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="small"
            loading={reset.isPending}
            onClick={confirm}
          >
            Reset TOTP
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
