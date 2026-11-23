// 私信页的破坏性操作确认（SIGLA-2148 定稿）：Clear history / Block 共用同一形态。
import type { ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";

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

export function DmConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  testId,
  pending = false,
  onOpenChange,
  onConfirm,
}: {
  readonly open: boolean;
  readonly title: ReactNode;
  readonly description: ReactNode;
  readonly confirmLabel: ReactNode;
  readonly testId: string;
  readonly pending?: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: () => void;
}) {
  const { t } = useLingui();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent size="sm" draggable={false}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="small" disabled={pending}>
            {t`Cancel`}
          </AlertDialogCancel>
          <AlertDialogAction
            size="small"
            variant="destructive"
            disabled={pending}
            data-testid={`${testId}-confirm`}
            onClick={(event) => {
              event.preventDefault();
              onConfirm();
            }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
