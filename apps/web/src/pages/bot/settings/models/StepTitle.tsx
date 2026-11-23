import { useLingui } from "@lingui/react/macro";
import { ArrowLeft } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import { DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";

/** 弹窗头：可选返回键 + 标题（关闭键由 DialogContent 提供）。 */
export function StepTitle({
  title,
  onBack,
}: {
  readonly title: string;
  readonly onBack?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  return (
    <DialogHeader>
      <span className="flex items-center gap-2">
        {onBack !== undefined && (
          <Button
            size="regular"
            iconOnly
            variant="ghost"
            aria-label={t`Back`}
            data-testid="bot-models-back"
            onClick={onBack}
          >
            <ArrowLeft />
          </Button>
        )}
        <DialogTitle>{title}</DialogTitle>
      </span>
    </DialogHeader>
  );
}
