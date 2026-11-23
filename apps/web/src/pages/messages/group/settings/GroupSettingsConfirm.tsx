// 群管理面板的二次确认（照 `web-group-settings-confirm` 稿）：禁言（时长 + 原因）/ 移出 / 封禁（原因）/ 转让 /
// 解散（输入群名）/ 退出 / owner 须先转让 / 删频道 / 私密转公开 / 申诉成立与驳回共用一个形态。
import type { ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";

import { useDurationLabel, useReasonLabel, type ReportReason } from "@sigla/social";
import { REPORT_REASONS } from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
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

export function GroupSettingsConfirm({
  open,
  title,
  body,
  confirmLabel,
  variant,
  testId,
  pending = false,
  disabled = false,
  children,
  onOpenChange,
  onConfirm,
}: {
  readonly open: boolean;
  readonly title: ReactNode;
  readonly body: ReactNode;
  readonly confirmLabel: ReactNode;
  readonly variant: "primary" | "destructive";
  readonly testId: string;
  readonly pending?: boolean;
  readonly disabled?: boolean;
  /** 额外字段（时长 / 原因 / 输入群名），排在说明下面。 */
  readonly children?: ReactNode;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: () => void;
}) {
  const { t } = useLingui();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent draggable={false} data-testid={testId}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogCancel size="small" disabled={pending}>
            {t`Cancel`}
          </AlertDialogCancel>
          <AlertDialogAction
            size="small"
            variant={variant}
            disabled={pending || disabled}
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

/** 单选药丸（稿上 Duration 一行 / Reason 两列格）：选中 = primary 描边 + 浅底。 */
function ChoiceButton({
  on,
  label,
  onClick,
  testId,
}: {
  readonly on: boolean;
  readonly label: string;
  readonly onClick: () => void;
  readonly testId: string;
}) {
  return (
    <Button
      type="button"
      role="radio"
      aria-checked={on}
      size="small"
      variant="outline"
      data-testid={testId}
      className={cn(
        "text-label justify-start font-medium",
        on && "border-primary bg-primary/10 hover:bg-primary/10",
      )}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

export function DurationChoices({
  options,
  value,
  capNote,
  onChange,
}: {
  readonly options: readonly number[];
  readonly value: number;
  readonly capNote: string | null;
  readonly onChange: (seconds: number) => void;
}) {
  const { t } = useLingui();
  const label = useDurationLabel();
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-label font-medium">{t`Duration`}</span>
      <div role="radiogroup" aria-label={t`Duration`} className="flex flex-wrap gap-1.5">
        {options.map((seconds) => (
          <ChoiceButton
            key={seconds}
            on={seconds === value}
            label={label(seconds)}
            testId={`group-settings-duration-${seconds}`}
            onClick={() => onChange(seconds)}
          />
        ))}
      </div>
      {capNote !== null && <span className="text-caption text-muted-foreground">{capNote}</span>}
    </div>
  );
}

export function ReasonChoices({
  value,
  onChange,
}: {
  readonly value: ReportReason;
  readonly onChange: (reason: ReportReason) => void;
}) {
  const { t } = useLingui();
  const label = useReasonLabel();
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-label font-medium">{t`Reason`}</span>
      <div role="radiogroup" aria-label={t`Reason`} className="grid grid-cols-2 gap-1.5">
        {REPORT_REASONS.map((reason) => (
          <ChoiceButton
            key={reason}
            on={reason === value}
            label={label(reason)}
            testId={`group-settings-reason-${reason}`}
            onClick={() => onChange(reason)}
          />
        ))}
      </div>
    </div>
  );
}
