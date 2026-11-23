// 资金写确认卡在 web / 桌面上的批准位（ADR-0306 §7、0338-funds-write-approval-phone-only-on-all-shells，SIG-186）：资金写只认手机批准，
// 这里不出批准键，只说「在手机上确认」；拒绝键照旧（拒绝不限端）。服务端对非手机端的批准回 403 `PHONE_REQUIRED`。
import { useLingui } from "@lingui/react/macro";
import { Smartphone } from "lucide-react";

export function ConfirmOnPhoneNotice({ testId }: { readonly testId: string }) {
  const { t } = useLingui();
  return (
    <span
      className="text-muted-foreground text-label flex items-center gap-1.5 leading-4"
      data-testid={testId}
    >
      <Smartphone className="size-3.5 shrink-0" aria-hidden="true" />
      {t`Confirm on your phone`}
    </span>
  );
}
