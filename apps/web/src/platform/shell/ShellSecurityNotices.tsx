import { useEffect, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { Lock, ShieldAlert } from "lucide-react";

import { useRequestEnableTrading } from "@sigla/account";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";

import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

type SecurityNotice = "agent_key_reset" | "restart_required";

/**
 * 壳的安全提示（ADR-0277 §10 防换钥，桌面，稿 web-desktop-security-notice）：main 发现 Sigla 的 Safe Storage key
 * （macOS Keychain 条目）被删 / 被换，当前 key 解不开 agent 私钥，或启动检查没能完成。模态 alertdialog，用户点了才确认
 * （确认后下次启动不再提示）。web 壳 = 不渲染。
 *
 * - `agent_key_reset`：启动前已停用旧 agent key；「Enable trading」= 确认并直接打开开启交易（重新授权 agent）说明窗。
 * - `restart_required`：本次运行已锁住，「Restart Sigla」重启后复位。
 * - 「Later」（与 Esc）= 只确认。
 */
export function ShellSecurityNotices() {
  const securityNotices = shellAdapter().securityNotices;
  const { t } = useLingui();
  const requestEnableTrading = useRequestEnableTrading();
  // 同一条重复送达（订阅补投 / 运行期推送）只是原地再设一次。
  const [notice, setNotice] = useState<SecurityNotice | null>(null);

  useEffect(() => securityNotices?.onNotice(setNotice), [securityNotices]);

  if (securityNotices === null) return null;

  const later = () => {
    securityNotices.acknowledge();
    setNotice(null);
  };
  const primary = () => {
    if (notice === "restart_required") {
      securityNotices.restart();
      return;
    }
    later();
    requestEnableTrading();
  };
  const reset = notice !== "restart_required";

  return (
    <AlertDialog open={notice !== null} onOpenChange={(open) => !open && later()}>
      <AlertDialogContent className="gap-4 p-6" data-testid="shell-security-notice">
        <div className="flex items-start gap-3.5">
          <span
            aria-hidden="true"
            className="bg-warning/15 text-warning flex size-10 shrink-0 items-center justify-center rounded-full"
          >
            <ShieldAlert className="size-5" strokeWidth={1.75} />
          </span>
          <div className="flex min-w-0 flex-col gap-1.5">
            <AlertDialogTitle>
              {reset ? t`Trading key reset` : t`Trading key locked`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {reset
                ? t`The system key that protects your trading key on this computer was changed or removed, so the old trading key was turned off. To keep trading, enable trading again.`
                : t`Sigla couldn't verify the system key that protects your trading key on this computer. Restart Sigla to reset it, then enable trading again.`}
            </AlertDialogDescription>
          </div>
        </div>
        <div className="bg-fill rounded-container flex items-start gap-2.5 p-3">
          <Lock
            aria-hidden="true"
            className="text-foreground mt-px size-4 shrink-0"
            strokeWidth={1.75}
          />
          <span className="text-body flex flex-col gap-0.5">
            <span className="text-foreground font-medium">
              {t`Sigla will never ask you to enter your Keychain password.`}
            </span>
            <span className="text-muted-foreground">
              {t`If a password prompt mentions Sigla, click Deny.`}
            </span>
          </span>
        </div>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={later}
            data-testid="shell-security-notice-later"
          >
            {t`Later`}
          </Button>
          <Button type="button" onClick={primary} data-testid="shell-security-notice-primary">
            {reset ? t`Enable trading` : t`Restart Sigla`}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
