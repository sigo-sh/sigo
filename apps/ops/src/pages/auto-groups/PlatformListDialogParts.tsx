/** 平台词表弹窗的公共件（SIGLA-2346）：弹窗骨架（标题 / 说明 / 底注 / 取消 + 确认）。必填备注走 shell `OpsNoteField`。 */
import type { ReactNode } from "react";

import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

export function ListDialog({
  title,
  body,
  size,
  foot,
  confirm,
  destructive,
  disabled,
  pending,
  onCancel,
  onConfirm,
  children,
}: {
  readonly title: string;
  readonly body: string;
  readonly size: "default" | "lg";
  readonly foot: string;
  readonly confirm: string;
  readonly destructive?: boolean;
  readonly disabled: boolean;
  readonly pending: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent role="alertdialog" size={size}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="text-body-lg">{body}</DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-4">
          {children}
          <span className="text-caption text-muted-foreground">{foot}</span>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" size="small" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={destructive === true ? "destructive" : "primary"}
            size="small"
            disabled={disabled}
            loading={pending}
            onClick={onConfirm}
          >
            {confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
