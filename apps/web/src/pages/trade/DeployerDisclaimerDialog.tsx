/**
 * DeployerDisclaimerDialog —— HIP-3 / HIP-4 Deployer Disclaimer 共用的阻断式弹窗外壳。
 *
 * 与官方的有意差异：官方点 backdrop 可临时关掉并继续下单；这里按 SIGLA-978 的裁决——不确认就
 * 不能进入可下单状态：无 X、Esc / backdrop 不关，唯一出口是勾选后 Confirm，或「返回」。
 * 标题、正文段落、返回目标由调用方给；勾选声明与按钮结构两边一致，住这里。
 */
import { useState, type JSX, type ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldLabel } from "@sigla/uikit/ui/field";

export function DeployerDisclaimerDialog({
  testId,
  title,
  children,
  backLabel,
  onBack,
  onConfirm,
}: {
  readonly testId: string;
  readonly title: ReactNode;
  /** 正文段落（`<p>`），勾选声明由本组件追加。 */
  readonly children: ReactNode;
  readonly backLabel: ReactNode;
  readonly onBack: () => void;
  readonly onConfirm: () => void;
}): JSX.Element {
  const [accepted, setAccepted] = useState(false);
  const checkboxId = `${testId}-accept`;

  return (
    <Dialog open closeOnRouteChange={false}>
      <DialogContent
        data-testid={testId}
        showCloseButton={false}
        draggable={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle draggable={false}>{title}</DialogTitle>
        </DialogHeader>
        <div className="text-muted-foreground text-label flex flex-col gap-4 leading-5">
          {children}
          <Field orientation="horizontal" className="items-start">
            <Checkbox
              id={checkboxId}
              size="md"
              className="mt-0.5"
              checked={accepted}
              onCheckedChange={(checked) => setAccepted(checked === true)}
            />
            <FieldLabel
              htmlFor={checkboxId}
              className="text-muted-foreground text-label leading-5 font-normal text-wrap"
            >
              <Trans>
                You acknowledge that you have read and understood the above disclaimer and accept
                the risks of interacting with permissionless markets deployed by this deployer.
              </Trans>
            </FieldLabel>
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onBack}>
            {backLabel}
          </Button>
          <Button disabled={!accepted} onClick={onConfirm}>
            <Trans>Confirm</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
