// 策略页 ⋯ 里的改名与删除（2026-11-23 策略稿裁决 #5，稿 `web-strategy` dialog=rename|delete）：版式照同事的 RenameConnectionDialog
//（单字段表单，回车提交，Cancel ghost + Save submit，失败行内 FieldError）与 DisconnectConnectionDialog（AlertDialog，破坏性主按钮，
// 结果走 toast）。删除是软删（服务端），有活跃部署时 ⋯ 里的 Delete 置灰，服务端仍会以 409 兜底。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import { useDeleteStrategy, useRenameStrategy, type StrategyOwnerSession } from "@sigla/strategy";
import {
  isValidStrategyName,
  readStrategyError,
  STRATEGY_NAME_MAX_LENGTH,
} from "@sigla/strategy/shell";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { toast } from "@sigla/uikit/ui/sonner";

export function RenameStrategyDialog({
  session,
  scriptId,
  name,
  open,
  onOpenChange,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
  readonly name: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm" data-testid="strategy-rename-dialog">
        {/* 每次打开重挂表单：上次没保存的草稿不跨开合残留 */}
        {open ? (
          <RenameForm
            session={session}
            scriptId={scriptId}
            name={name}
            onOpenChange={onOpenChange}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function RenameForm({
  session,
  scriptId,
  name,
  onOpenChange,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
  readonly name: string;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const rename = useRenameStrategy(session);
  const [draft, setDraft] = useState(name);
  const valid = isValidStrategyName(draft);

  const submit = () => {
    if (!valid || rename.isPending) return;
    rename.mutate({ scriptId, name: draft.trim() }, { onSuccess: () => onOpenChange(false) });
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{t`Rename strategy`}</DialogTitle>
        <DialogDescription>
          {t`Only the name changes. Versions and deployments stay as they are.`}
        </DialogDescription>
      </DialogHeader>
      <Field data-invalid={!valid || rename.isError}>
        <FieldLabel htmlFor="strategy-rename-name">{t`Name`}</FieldLabel>
        <Input
          id="strategy-rename-name"
          data-testid="strategy-rename-name"
          value={draft}
          maxLength={STRATEGY_NAME_MAX_LENGTH}
          autoComplete="off"
          onChange={(event) => setDraft(event.target.value)}
        />
        {rename.isError ? (
          <FieldError>{t`Couldn’t rename the strategy. Please try again.`}</FieldError>
        ) : null}
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
          {t`Cancel`}
        </Button>
        <Button
          type="submit"
          data-testid="strategy-rename-submit"
          disabled={!valid}
          loading={rename.isPending}
        >
          {t`Save`}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function DeleteStrategyDialog({
  session,
  scriptId,
  name,
  open,
  onOpenChange,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
  readonly name: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const remove = useDeleteStrategy(session);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent size="sm" draggable={false} data-testid="strategy-delete-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{i18n._(msg({ message: `Delete ${ph({ name })}?` }))}</AlertDialogTitle>
          <AlertDialogDescription>
            {t`Its versions, backtests and stopped deployments are deleted. Live trades stay in your Hyperliquid trade history. This can’t be undone.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="small" disabled={remove.isPending}>
            {t`Cancel`}
          </AlertDialogCancel>
          <AlertDialogAction
            size="small"
            variant="destructive"
            disabled={remove.isPending}
            data-testid="strategy-delete-confirm"
            onClick={(event) => {
              event.preventDefault();
              // mutateAsync：删掉后策略页随之卸载，逐次 mutate 回调就不再触发——后续动作挂在 Promise 上
              void remove.mutateAsync(scriptId).then(
                () => {
                  onOpenChange(false);
                  toast.success(i18n._(msg({ message: `Deleted ${ph({ name })}` })));
                  void navigate({ to: "/$locale/strategies", params: { locale } });
                },
                (error: unknown) =>
                  toast.error(
                    readStrategyError(error).code === "STRATEGY_HAS_ACTIVE_DEPLOYMENTS"
                      ? t`Stop its deployments first.`
                      : t`Couldn’t delete the strategy. Please try again.`,
                  ),
              );
            }}
          >
            {t`Delete`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
