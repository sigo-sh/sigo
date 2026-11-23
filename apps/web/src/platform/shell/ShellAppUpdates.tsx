import { useEffect } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { toast } from "@sigla/uikit/ui/sonner";

import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

/** 固定 id：同一版本重复送达（订阅补投 / 每轮检查重报）原地更新那一条，不叠新提示。 */
const APP_UPDATE_TOAST_ID = "shell-app-update";

// 带插值的文案在模块级组好 descriptor、调用时传 values：React Compiler 不支持带插值的 tagged template。
const updateDownloadedText = msg`Version {version} has been downloaded. Restart now, or it will be installed when you quit.`;

/**
 * 壳的自动更新提示（ADR-0210 §7：桌面）。壳后台下好新版本 → 常驻 toast，用户点「Restart」才重启安装；
 * 点「Later」/ 不理会都不强制，壳会在下次退出时安装。web 壳 = 无操作。
 */
export function ShellAppUpdates(): null {
  const appUpdates = shellAdapter().appUpdates;
  const { i18n } = useLingui();

  useEffect(
    () =>
      appUpdates?.onReady((version) => {
        // descriptor 先在外面组好再传：`i18n._({ ...descriptor, values })` 的对象展开会让 lingui extract 崩溃。
        const description = { ...updateDownloadedText, values: { version } };
        toast(i18n._(msg`Update ready`), {
          id: APP_UPDATE_TOAST_ID,
          description: i18n._(description),
          duration: Number.POSITIVE_INFINITY,
          action: { label: i18n._(msg`Restart`), onClick: () => appUpdates.restart() },
          cancel: { label: i18n._(msg`Later`), onClick: () => toast.dismiss(APP_UPDATE_TOAST_ID) },
        });
      }),
    [appUpdates, i18n],
  );

  return null;
}
