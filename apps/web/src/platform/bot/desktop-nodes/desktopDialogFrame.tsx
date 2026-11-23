// 桌面壳本机弹窗（接入 3 步 / 添加审批手机）共用的框（稿 web-desktop-onboarding / web-desktop-approver-qr）：
// 同宽同内边距，三步切换不跳宽；无右上角关闭钮（关闭走底部按钮）；标题上方可带「Step N of 3」。
import type { ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";

import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

export function DesktopDialogContent({
  testId,
  children,
}: {
  readonly testId: string;
  readonly children: ReactNode;
}) {
  return (
    <DialogContent size="sm" showCloseButton={false} className="gap-4 p-6" data-testid={testId}>
      {children}
    </DialogContent>
  );
}

export function DesktopDialogHeader({
  step,
  title,
  description,
}: {
  /** 接入引导里的第几步（1–3）；不在引导里 = null。 */
  readonly step: 1 | 2 | 3 | null;
  readonly title: string;
  readonly description: string;
}) {
  const { t } = useLingui();
  const stepLabel = { 1: t`Step 1 of 3`, 2: t`Step 2 of 3`, 3: t`Step 3 of 3` } as const;
  return (
    <DialogHeader className="mb-0 gap-1.5">
      {step !== null && (
        <span
          className="text-caption text-muted-foreground font-medium"
          data-testid="desktop-onboarding-step"
        >
          {stepLabel[step]}
        </span>
      )}
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{description}</DialogDescription>
    </DialogHeader>
  );
}

export function DesktopDialogFooter({ children }: { readonly children: ReactNode }) {
  return <div className="flex justify-end gap-2">{children}</div>;
}
